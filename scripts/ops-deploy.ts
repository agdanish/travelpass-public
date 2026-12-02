/**
 * TravelPass OCI deployment controller: one resumable, approval-gated sequence for DEPLOYMENT_COMMAND_CENTRE steps A–Q.
 *
 *   pnpm ops:deploy [status]                      current state (no lock; safe from any terminal)
 *   pnpm ops:deploy plan                          dry run: every stage, its command, its approval boundary
 *   pnpm ops:deploy preflight                     read-only checks only; nothing is written or started
 *   pnpm ops:deploy init --release-sha <sha> [--sync on|off]   create or re-pin the state (the bootstrap does this)
 *   pnpm ops:deploy run [--until <stage>] [--only <stage>]     run until the next owner decision or failure
 *   pnpm ops:deploy watch                         run, then keep resuming (owner actions re-checked, requests polled)
 *   pnpm ops:deploy retry <stage>                 re-open a failed or rejected stage (approval stages ask again)
 *   pnpm ops:deploy reconcile <stage>             re-derive an interrupted or uncertain stage from live state
 *   pnpm ops:deploy mark <owner-item> done        record an owner-only item (dorahacks-track, video, submission, publish)
 *   pnpm ops:deploy diagnose | report | sync      diagnostics packet, compact report path, push status now
 *   pnpm ops:deploy simulate                      the full sequence on a simulated machine (no command, no network)
 *
 * State: ~/tp-deploy (state.json, controller.lock, report/, logs/). Never prints a secret; never answers an approval.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fromRoot } from "@travelpass/config";
import { approvalCode, interpretAnswer, type Operation, operationDigest, renderApproval } from "./lib/deploy/approval";
import { Ctx, paths } from "./lib/deploy/context";
import { runEngine, type StopReason } from "./lib/deploy/engine";
import { type Host, RealHost } from "./lib/deploy/host";
import { statusText, writeDiagnostics, writeReports } from "./lib/deploy/report";
import { collectSecrets } from "./lib/deploy/sanitize";
import { endpoints, SERVICE_PATTERN, stopServices } from "./lib/deploy/services";
import { SimHost } from "./lib/deploy/sim-host";
import { STAGES, stageById, validateStageTable } from "./lib/deploy/stages";
import { profileHasModel } from "./lib/deploy/stages-live";
import { atomicWrite, LockHeld, newState, StateStore } from "./lib/deploy/state";
import { markProcessed, pollRequests, type RemoteRequest, syncStatus } from "./lib/deploy/sync";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const cmd = argv[0] && !argv[0].startsWith("--") ? argv[0] : "status";

export const EXIT_UPGRADE = 75;

function profileFiles(p: ReturnType<typeof paths>) {
  const files = [
    p.originalEnv,
    p.releaseEnv,
    p.ownerEnv,
    p.source("testnet"),
    p.source("mainnet"),
    join(p.home, "tp-source-1130", "llm.env"),
  ];
  for (const net of ["testnet", "mainnet"] as const)
    for (const d of ["coordinator", "HANGANG-KR", "HARBOUR-HK", "PAYER-SIGNER", "VENDOR-SIGNER"])
      files.push(join(p.profiles(net), d, ".env.local"));
  return files;
}

async function main() {
  const problems = validateStageTable();
  if (problems.length) throw new Error(`stage table invalid: ${problems.join("; ")}`);
  if (cmd === "simulate") return simulate();
  const home = process.env.TP_DEPLOY_HOME ?? homedir();
  const p = paths(home, fromRoot());
  const host = new RealHost(home, join(p.stateDir, "logs"));
  const secrets = collectSecrets(profileFiles(p));
  host.setSecrets(secrets);
  const store = new StateStore(p.stateDir);

  if (cmd === "plan") return printPlan(store);
  if (cmd === "preflight") return preflight(host, p);
  if (cmd === "init") {
    const sha = flag("release-sha");
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) throw new Error("--release-sha <40-hex commit> required");
    const lock = store.lock();
    try {
      const state = store.exists() ? store.load() : newState(sha, "live");
      if (state.releaseSha !== sha) {
        state.events.push({
          at: new Date().toISOString(),
          message: `re-pinned from ${state.releaseSha.slice(0, 12)} to ${sha.slice(0, 12)}`,
        });
        state.releaseSha = sha;
        for (const id of ["release", "install", "preflight"]) if (state.stages[id]) state.stages[id].status = "pending";
      }
      {
        // Services recorded as running but actually down (e.g. stopped by an upgrade or a crash): start them again.
        const down = host.processes(SERVICE_PATTERN).length === 0;
        for (const net of ["testnet", "mainnet"] as const)
          if (
            down &&
            state.stages[`services-${net}`]?.status === "done" &&
            state.stages[`stop-${net}`]?.status !== "done"
          ) {
            state.stages[`services-${net}`].status = "pending";
            state.events.push({
              at: new Date().toISOString(),
              message: `services-${net} recorded done but no service runs; restarting it`,
            });
          }
        // Services restart (new code or after being down): capacity and readiness are measured again (read-only).
        for (const net of ["testnet", "mainnet"] as const)
          if (state.stages[`services-${net}`]?.status === "pending")
            for (const id of [`measure-idle-${net}`, `readiness-${net}`, `llm-${net}`])
              if (state.stages[id] && state.stages[id].status !== "pending") {
                state.stages[id].status = "pending";
                state.stages[id].attempts = 0;
              }
      }
      // Re-open the optional model stage if it failed or was skipped, no payment ran and the profile has no model.
      for (const net of ["testnet", "mainnet"] as const) {
        const llmRec = state.stages[`llm-${net}`];
        const s1 = state.stages[`s1-${net}`];
        const inFlight = Object.values(state.stages).some((r) => r.status === "running" || r.status === "uncertain");
        if (
          llmRec &&
          (llmRec.status === "failed" || llmRec.status === "skipped") &&
          !(s1?.outputs.flowId || (s1?.attempts ?? 0) > 0) &&
          !inFlight &&
          !profileHasModel(join(p.profiles(net), "coordinator", ".env.local"))
        ) {
          llmRec.status = "pending";
          llmRec.attempts = 0;
          llmRec.error = undefined;
          state.events.push({
            at: new Date().toISOString(),
            message: `llm-${net} re-opened: no payment yet and no model configured`,
          });
        }
      }
      const sync = flag("sync");
      if (sync) state.settings.sync = sync === "on";
      store.save(state);
      writeReports(host, p, state, STAGES);
      console.log(
        `state ready: release ${sha.slice(0, 12)}, sync ${state.settings.sync ? "on" : "off"} (${store.file})`,
      );
    } finally {
      lock.release();
    }
    return;
  }
  if (!store.exists()) {
    console.log(
      "No deployment state yet. Start with the one-time bootstrap: bash deploy/oci/bootstrap.sh <release-sha>",
    );
    return;
  }
  if (cmd === "status") {
    console.log(statusText(store.load(), STAGES));
    return;
  }
  if (cmd === "report") {
    const s = store.load();
    writeReports(host, p, s, STAGES);
    console.log(`Report: ${join(p.reportDir, "STATUS.md")} and status.json (sanitized; safe to send as one file)`);
    return;
  }

  let lock: ReturnType<StateStore["lock"]>;
  try {
    lock = store.lock();
  } catch (e) {
    if (e instanceof LockHeld) {
      console.log(e.message);
      console.log(statusText(store.load(), STAGES));
      return;
    }
    throw e;
  }
  const state = store.load();
  if (lock.tookOverFrom)
    state.events.push({
      at: new Date().toISOString(),
      message: `took over a stale lock from pid ${lock.tookOverFrom}`,
    });
  const save = () => store.save(state);
  const sync = async (why: string) => {
    if (!state.settings.sync) return;
    const r = await syncStatus(host, p, secrets, `${why} · ${state.releaseSha.slice(0, 8)}`);
    if (!r.ok) state.events.push({ at: new Date().toISOString(), message: `status sync: ${r.detail}` });
  };
  const onExit = () => lock.release();
  process.on("exit", onExit);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(sig, () => {
      // Safe interruption: the state is already persisted at every transition; an interrupted stage is reconciled on resume.
      host.stopChildren();
      save();
      lock.release();
      console.log(`\ninterrupted (${sig}); the state is saved. Resume with: pnpm ops:deploy watch`);
      process.exit(130);
    });

  try {
    switch (cmd) {
      case "run": {
        const stop = await runEngine({
          host,
          paths: p,
          state,
          save,
          stages: STAGES,
          until: flag("until"),
          only: flag("only"),
          onChange: () => sync("stage update"),
        });
        explain(stop, state);
        return;
      }
      case "watch":
        return await watch(host, p, state, save, sync);
      case "retry":
      case "reconcile": {
        const id = argv[1] ?? "";
        const def = stageById(id);
        const rec = state.stages[id];
        if (!def || !rec) throw new Error(`unknown or never-run stage ${id}`);
        if (cmd === "retry") {
          if (rec.status === "uncertain" || rec.status === "running")
            throw new Error(`${id} is ${rec.status}: reconcile it first (pnpm ops:deploy reconcile ${id})`);
          if (rec.status === "done") throw new Error(`${id} is done; completed stages never repeat`);
          rec.status = "pending";
          rec.approval = undefined;
          rec.attempts = 0;
          rec.error = undefined;
        } else {
          if (!def.reconcile && def.kind !== "auto") throw new Error(`${id} has no reconciliation; tell the agent`);
          rec.status = "uncertain";
        }
        state.events.push({ at: new Date().toISOString(), stage: id, message: `${cmd} requested by the owner` });
        save();
        console.log(`${id}: ${cmd} recorded. Run: pnpm ops:deploy watch`);
        return;
      }
      case "mark": {
        const id = argv[1] ?? "";
        const def = stageById(id);
        if (!def || !(def.kind === "owner" || id === "publish") || argv[2] !== "done")
          throw new Error("usage: pnpm ops:deploy mark <dorahacks-track|video|submission|publish> done");
        const rec = state.stages[id] ?? { ...(await import("./lib/deploy/engine")).recordFor(state, def) };
        rec.status = "done";
        rec.endedAt = new Date().toISOString();
        rec.nextSafeAction = "";
        if (id === "publish" && existsSync(join(p.stateDir, "public-repo-url.txt")))
          rec.outputs.url = readFileSync(join(p.stateDir, "public-repo-url.txt"), "utf8").trim();
        state.stages[id] = rec;
        state.events.push({ at: rec.endedAt, stage: id, message: "marked done by the owner" });
        save();
        writeReports(host, p, state, STAGES);
        await sync(`${id} marked done`);
        console.log(`${id} recorded as done.`);
        return;
      }
      case "diagnose": {
        for (const def of STAGES) {
          const rec = state.stages[def.id];
          if (rec && ["failed", "uncertain", "awaiting-owner", "awaiting-approval"].includes(rec.status))
            writeDiagnostics(host, p, state, def, rec);
        }
        writeReports(host, p, state, STAGES);
        await sync("diagnostics");
        console.log(
          `Diagnostics in ${join(p.reportDir, "diagnostics")}${state.settings.sync ? " (and pushed to ops/oci-status)" : ""}`,
        );
        return;
      }
      case "sync": {
        writeReports(host, p, state, STAGES);
        const r = await syncStatus(host, p, secrets, "manual sync");
        console.log(r.detail);
        return;
      }
      default:
        throw new Error(`unknown command ${cmd}`);
    }
  } finally {
    save();
    lock.release();
  }
}

function explain(stop: StopReason, state: ReturnType<StateStore["load"]>) {
  console.log(`\n${statusText(state, STAGES)}\n`);
  const why: Record<string, string> = {
    complete: "Every automated stage is complete.",
    until: "Stopped where you asked (--until).",
    "awaiting-approval": "PAUSED: an operation needs your approval.",
    "awaiting-owner": "PAUSED: something only you can do.",
    failed: "STOPPED: a stage failed (diagnostics written).",
    uncertain: "STOPPED: a chain or payment state must be reconciled before anything else. Nothing is retried.",
    blocked: "STOPPED: a prerequisite is not complete.",
  };
  console.log(
    `${why[stop.status] ?? `STOPPED (${stop.status})`}\n  stage: ${stop.stage ?? "-"}\n  why:   ${stop.message}\n  next:  ${stop.next}`,
  );
}

async function watch(
  host: RealHost,
  p: ReturnType<typeof paths>,
  state: ReturnType<StateStore["load"]>,
  save: () => void,
  sync: (why: string) => Promise<void>,
) {
  let lastRun = 0;
  for (;;) {
    const stop = await runEngine({ host, paths: p, state, save, stages: STAGES, onChange: () => sync("stage update") });
    lastRun = Date.now();
    explain(stop, state);
    await sync(`paused at ${stop.stage ?? "end"} (${stop.status})`);
    if (stop.status === "uncertain")
      console.log("The controller will not continue until you (or the agent) reconcile this stage.");
    console.log(
      "\nPress Enter to resume now. Otherwise the controller re-checks by itself and polls agent requests every minute. Ctrl-C stops it safely.",
    );
    for (;;) {
      const key = await host.waitLine(60_000);
      if (key !== null) break;
      const handled = state.settings.sync ? await handleRequests(host, p, state, save, sync) : false;
      if (handled === "upgrade") process.exit(EXIT_UPGRADE);
      if (handled) break;
      const recheck =
        stop.status === "awaiting-owner" ||
        (stop.status === "failed" && stop.stage && stageById(stop.stage)?.kind === "auto");
      if (recheck && Date.now() - lastRun > 5 * 60_000) break;
    }
  }
}

/** Accepts only the three request kinds; nothing in a request can name a command. Upgrades need the owner's code. */
async function handleRequests(
  host: RealHost,
  p: ReturnType<typeof paths>,
  state: ReturnType<StateStore["load"]>,
  save: () => void,
  sync: (why: string) => Promise<void>,
): Promise<boolean | "upgrade"> {
  const requests: RemoteRequest[] = await pollRequests(host, p);
  for (const r of requests) {
    markProcessed(p, r.id);
    state.events.push({
      at: new Date().toISOString(),
      message: `agent request ${r.id}: ${r.action}${r.stage ? ` ${r.stage}` : ""}${r.sha ? ` ${r.sha.slice(0, 12)}` : ""}`,
    });
    if (r.action === "diagnose") {
      for (const def of STAGES) {
        const rec = state.stages[def.id];
        if (rec && !["done", "skipped", "pending"].includes(rec.status)) writeDiagnostics(host, p, state, def, rec);
      }
      save();
      await sync(`diagnostics for request ${r.id}`);
      continue;
    }
    if (r.action === "retry" && r.stage) {
      const def = stageById(r.stage);
      const rec = state.stages[r.stage];
      if (def?.readOnly && def.kind === "auto" && rec && ["failed", "awaiting-owner"].includes(rec.status)) {
        rec.status = "pending";
        rec.attempts = 0;
        save();
        return true;
      }
      state.events.push({
        at: new Date().toISOString(),
        message: `request ${r.id} refused: only failed read-only stages can be retried remotely`,
      });
      continue;
    }
    if (r.action === "upgrade" && r.sha) {
      const ok = await proposeUpgrade(host, p, state, r.sha, r.note);
      save();
      if (ok) return "upgrade";
    }
  }
  return false;
}

async function proposeUpgrade(
  host: RealHost,
  p: ReturnType<typeof paths>,
  state: ReturnType<StateStore["load"]>,
  sha: string,
  note?: string,
) {
  const busy = Object.values(state.stages).find((s) => s.status === "running" || s.status === "uncertain");
  if (busy) {
    host.print(`Upgrade to ${sha.slice(0, 12)} refused: stage ${busy.id} is ${busy.status}.`);
    return false;
  }
  const url = (
    await host.run("git", ["-C", p.original, "remote", "get-url", "origin"], { timeoutMs: 10_000 })
  ).out.trim();
  const f = await host.run("git", ["-C", p.release, "fetch", "-q", url, "handover/2026-11-27"], { timeoutMs: 120_000 });
  const contains = await host.run("git", ["-C", p.release, "merge-base", "--is-ancestor", sha, "FETCH_HEAD"]);
  const ff = await host.run("git", ["-C", p.release, "merge-base", "--is-ancestor", "HEAD", sha]);
  if (f.code !== 0 || contains.code !== 0 || ff.code !== 0) {
    host.print(`Upgrade to ${sha.slice(0, 12)} refused: not a fast-forward commit on handover/2026-11-27.`);
    return false;
  }
  const log = (await host.run("git", ["-C", p.release, "log", "--oneline", `HEAD..${sha}`])).out
    .trim()
    .split("\n")
    .slice(0, 12);
  const stat = (await host.run("git", ["-C", p.release, "diff", "--shortstat", `HEAD..${sha}`])).out.trim();
  const op: Operation = {
    stage: "upgrade",
    operation: `Upgrade the controller and release checkout to ${sha.slice(0, 12)} (agent request)`,
    network: "local VM",
    chainId: null,
    walletRole: "none",
    wallet: null,
    target: "~/travelpass-release (fast-forward only)",
    amount: "none",
    maxFeeHsk: null,
    details: [
      ...log,
      stat,
      // Terminal control characters from a request note are never printed to the owner's approval screen.
      ...(note
        ? [
            `agent note: ${[...note].map((c) => ((c.codePointAt(0) ?? 0) < 32 || ((c.codePointAt(0) ?? 0) >= 127 && (c.codePointAt(0) ?? 0) < 160) ? " " : c)).join("")}`,
          ]
        : []),
      "running services are stopped first (only when no flow or approval is open) and restarted on the new code",
    ],
    scope: "this exact commit",
    expected: "the controller restarts on the new commit and resumes",
    bindings: { sha, from: state.releaseSha },
    releaseSha: sha,
  };
  const code = approvalCode(operationDigest(op));
  host.print(renderApproval(op, code, new Date(Date.now() + 15 * 60_000).toISOString()));
  const answer = await host.waitLine(15 * 60_000, "> ");
  if (answer === null || interpretAnswer(answer, code).kind !== "approved") {
    host.print("Upgrade not approved; nothing changed.");
    return false;
  }
  if (host.processes(SERVICE_PATTERN).length) {
    const net =
      state.stages["services-mainnet"]?.status === "done" && state.stages["stop-mainnet"]?.status !== "done"
        ? "mainnet"
        : "testnet";
    const ctx = new Ctx(
      host,
      p,
      state,
      state.stages[`services-${net}`] ?? ({ id: "upgrade" } as never),
      () => undefined,
    );
    const reason = existsSync(p.world(net)) ? await stopServices(ctx, net) : "services of unknown origin";
    if (reason) {
      host.print(`Upgrade refused: ${reason}.`);
      return false;
    }
    const svc = state.stages[`services-${net}`];
    if (svc) svc.status = "pending";
    void endpoints;
  }
  atomicWrite(join(p.stateDir, "upgrade.json"), `${JSON.stringify({ sha, approvedAt: new Date().toISOString() })}\n`);
  state.events.push({ at: new Date().toISOString(), message: `owner approved upgrade to ${sha.slice(0, 12)}` });
  return true;
}

function printPlan(store: StateStore) {
  const state = store.exists() ? store.load() : null;
  console.log("Deployment plan (dry run; nothing is executed). ◆ = owner approval boundary, ◇ = owner-only item\n");
  for (const s of STAGES) {
    const mark = s.kind === "approval" ? "◆" : s.kind === "owner" ? "◇" : " ";
    const status = state?.stages[s.id]?.status ?? "pending";
    console.log(
      `${mark} ${s.id.padEnd(22)} [${s.runbook}] ${status.padEnd(17)} ${s.title}\n     ${s.plan}${s.readOnly ? "  (read-only)" : ""}${s.heavy ? "  (services stopped)" : ""}${s.optional ? "  (non-blocking)" : ""}`,
    );
  }
}

async function preflight(host: Host, p: ReturnType<typeof paths>) {
  const state = newState("0".repeat(40), "live");
  const head = (await host.run("git", ["-C", p.release, "rev-parse", "HEAD"])).out.trim();
  state.releaseSha = head;
  const ids = ["machine", "preflight", "historical-verify"];
  console.log(
    `Read-only preflight of ${p.release} at ${head.slice(0, 12)} (no state is written, nothing is started)\n`,
  );
  for (const id of ids) {
    const def = stageById(id);
    if (!def) continue;
    const rec = {
      id,
      runId: state.runId,
      releaseSha: head,
      inputFingerprint: "",
      status: "pending" as const,
      prerequisites: [],
      exitCode: null,
      attempts: 0,
      evidence: [],
      outputs: {},
      txs: [],
      nextSafeAction: "",
    };
    const ctx = new Ctx(host, p, state, rec, () => undefined);
    const o = await def.run(ctx);
    console.log(
      `${o.status === "done" ? "PASS" : o.status.toUpperCase()}  ${id}: ${"message" in o ? o.message : "note" in o && o.note ? o.note : "ok"}`,
    );
  }
  const dirty = (await host.run("git", ["-C", p.release, "status", "--porcelain"])).out.trim();
  console.log(`${dirty ? "WARN" : "PASS"}  release checkout ${dirty ? "has local changes" : "is clean"}`);
}

async function simulate() {
  const home = mkdtempSync(join(tmpdir(), "tp-deploy-sim-"));
  try {
    const sim = new SimHost(home, { autoApprove: true });
    const p = paths(home, join(home, "travelpass-release"));
    sim.seed(p);
    const store = new StateStore(p.stateDir);
    const state = newState(sim.releaseSha, "simulate");
    let stop = await runEngine({
      host: sim,
      paths: p,
      state,
      save: () => store.save(state),
      stages: STAGES,
      backoffMs: 0,
    });
    if (stop.stage === "publish" && stop.status === "awaiting-owner") {
      // The owner's one manual publication step, simulated: an empty public repository exists.
      atomicWrite(join(p.stateDir, "public-repo-url.txt"), "https://github.com/example-owner/travelpass-public\n");
      stop = await runEngine({
        host: sim,
        paths: p,
        state,
        save: () => store.save(state),
        stages: STAGES,
        backoffMs: 0,
      });
    }
    console.log(statusText(state, STAGES));
    console.log(
      `\nSimulation result: ${stop.status} (${stop.message}). Commands simulated: ${sim.commands.length}. No real command, network call or chain read was made.`,
    );
    if (stop.status !== "complete") process.exitCode = 1;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

void main().catch((e: Error) => {
  console.error(`ops:deploy: ${e.message.split("\n")[0]}`);
  process.exitCode = 1;
});
