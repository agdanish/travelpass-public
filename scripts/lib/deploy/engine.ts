import { join } from "node:path";
import {
  APPROVAL_TTL_MS,
  approvalCode,
  checkApproval,
  interpretAnswer,
  type Operation,
  operationDigest,
  renderApproval,
} from "./approval";
import { Ctx, type Outcome, type Paths, type StageDef } from "./context";
import type { Host } from "./host";
import { writeDiagnostics, writeReports } from "./report";
import { redact } from "./sanitize";
import { SERVICE_PATTERN } from "./services";
import type { DeployState, StageRecord } from "./state";
import { hskToWei, sha256File, weiToHsk } from "./util";

/**
 * The deployment state machine. Runs the stages in order, never repeating a completed one, and stops at the first
 * stage that is not done: an approval request, an owner action, a failure (after bounded automatic retries of
 * transient errors) or an uncertain chain or payment state, which must be reconciled from live state before
 * anything else. Every transition is persisted before the next step.
 */
export type EngineOptions = {
  host: Host;
  paths: Paths;
  state: DeployState;
  save: () => void;
  stages: StageDef[];
  until?: string;
  only?: string;
  /** Called after every stage transition (reports, synchronization). */
  onChange?: () => Promise<void> | void;
  /** Backoff base for transient retries (tests use 0). */
  backoffMs?: number;
};
export type StopReason = {
  stage: string | null;
  status: StageRecord["status"] | "complete" | "until";
  message: string;
  next: string;
};

const MAX_ATTEMPTS = 8;
const OK: StageRecord["status"][] = ["done", "skipped"];

export function recordFor(state: DeployState, def: StageDef): StageRecord {
  let rec = state.stages[def.id];
  if (!rec) {
    rec = {
      id: def.id,
      runId: state.runId,
      releaseSha: state.releaseSha,
      inputFingerprint: "",
      status: "pending",
      prerequisites: [],
      exitCode: null,
      attempts: 0,
      evidence: [],
      outputs: {},
      txs: [],
      nextSafeAction: "",
    };
    state.stages[def.id] = rec;
  }
  return rec;
}

function satisfied(state: DeployState, stages: StageDef[], id: string) {
  const r = state.stages[id];
  const def = stages.find((s) => s.id === id);
  if (!r) return false;
  if (OK.includes(r.status)) return true;
  return !!def?.optional && (r.status === "failed" || r.status === "awaiting-owner");
}

export async function runEngine(o: EngineOptions): Promise<StopReason> {
  const { host, state, stages } = o;
  const changed = async () => {
    o.save();
    writeReports(host, o.paths, state, stages);
    await o.onChange?.();
  };
  for (const def of stages) {
    if (o.only && def.id !== o.only) continue;
    const rec = recordFor(state, def);
    if (OK.includes(rec.status)) {
      if (o.until === def.id)
        return {
          stage: def.id,
          status: "until",
          message: `stopped after ${def.id} (--until)`,
          next: "run again without --until",
        };
      continue;
    }
    const ctx = new Ctx(host, o.paths, state, rec, () => o.save());

    if (def.kind === "owner") {
      if (rec.status !== "awaiting-owner") {
        rec.status = "awaiting-owner";
        rec.nextSafeAction = `${def.plan}; then: pnpm ops:deploy mark ${def.id} done`;
        await changed();
      }
      continue;
    }

    rec.prerequisites = def.requires.map((id) => ({ id, status: state.stages[id]?.status ?? "pending" }));
    const missing = def.requires.filter((id) => !satisfied(state, stages, id));
    if (missing.length) {
      rec.status = "blocked";
      rec.nextSafeAction = `complete ${missing.join(", ")} first`;
      await changed();
      return {
        stage: def.id,
        status: "blocked",
        message: `${def.id} waits for ${missing.join(", ")}`,
        next: rec.nextSafeAction,
      };
    }

    // An interrupted or uncertain stage is reconciled from live state, never blindly re-executed.
    if (rec.status === "running" || rec.status === "uncertain") {
      if (def.kind === "auto" && !def.reconcile) {
        ctx.log("interrupted earlier; this stage is idempotent and runs again");
      } else {
        const r = def.reconcile
          ? await def.reconcile(ctx)
          : ({
              status: "uncertain",
              message: "interrupted during an approved operation",
              next: "tell the agent; nothing is repeated automatically",
            } as Outcome);
        if (r.status === "pending") {
          ctx.log(`reconciled: ${r.note}`);
          rec.status = "pending";
          rec.approval = undefined;
          rec.recovery = r.note;
        } else {
          apply(ctx, def, r, host);
          rec.recovery = `reconciled at ${host.now().toISOString()}`;
          await changed();
          if (!OK.includes(rec.status) && !def.optional) return stopFor(def, rec);
          continue;
        }
      }
    }

    if (rec.status === "failed" && def.kind === "approval" && rec.error?.class !== "transient-network") {
      return {
        stage: def.id,
        status: "failed",
        message: rec.error?.message ?? "failed",
        next: rec.nextSafeAction || `pnpm ops:deploy retry ${def.id}`,
      };
    }
    if (rec.attempts >= MAX_ATTEMPTS) {
      rec.status = "failed";
      rec.nextSafeAction = "attempt budget used up; tell the agent (diagnostics written)";
      await changed();
      return stopFor(def, rec);
    }

    // Resource guard: never start a heavy step next to live services, never start anything near exhaustion.
    const res = host.resources();
    if (def.heavy && host.processes(SERVICE_PATTERN).length) {
      const r: Outcome = {
        status: "failed",
        errorClass: "resource",
        message: "services are running; heavy steps run only with the services stopped",
        next: "the sequence stops services in its stop stages; resume after them",
      };
      apply(ctx, def, r, host);
      await changed();
      return stopFor(def, rec);
    }
    if (res.memAvailableMiB + res.swapFreeMiB < 300) {
      apply(
        ctx,
        def,
        {
          status: "failed",
          errorClass: "memory-exhaustion",
          message: `${res.memAvailableMiB} MiB memory + ${res.swapFreeMiB} MiB swap free`,
          next: "stop other processes; resume",
          transient: false,
        },
        host,
      );
      await changed();
      return stopFor(def, rec);
    }

    let op: Operation | undefined;
    if (def.kind === "approval") {
      const gate = await approve(ctx, def, changed, o);
      if ("stop" in gate) return gate.stop;
      op = gate.op;
      if (!op) {
        await changed();
        if (OK.includes(rec.status) && o.until === def.id)
          return {
            stage: def.id,
            status: "until",
            message: `stopped after ${def.id} (--until)`,
            next: "run again without --until",
          };
        if (OK.includes(rec.status) || def.optional) continue;
        return stopFor(def, rec);
      }
    }

    // Execute, with bounded retries of transient failures (auto stages only; approved operations never repeat).
    const retries = def.kind === "auto" ? (def.retries ?? 0) : 0;
    for (let attempt = 0; ; attempt++) {
      rec.status = "running";
      rec.attempts += 1;
      rec.startedAt = host.now().toISOString();
      rec.releaseSha = state.releaseSha;
      rec.runId = state.runId;
      o.save();
      // An approved operation is published as running BEFORE it starts, so the status branch never hides a payment.
      if (def.kind === "approval" && attempt === 0) await changed();
      ctx.log(`${def.title}`);
      let outcome: Outcome;
      try {
        outcome = await def.run(ctx, op);
      } catch (e) {
        outcome = {
          status: "failed",
          errorClass: "unknown",
          message: (e as Error).message.split("\n")[0] ?? "error",
          next: "diagnostics written; tell the agent",
          transient: false,
        };
        if (def.kind === "approval")
          outcome = {
            status: "uncertain",
            message: `stopped with an error during an approved operation: ${outcome.message}`,
            next: `reconcile before anything else: pnpm ops:deploy reconcile ${def.id}`,
          };
      }
      if (outcome.status === "failed" && outcome.transient && attempt < retries) {
        ctx.log(`transient failure (${outcome.message}); retry ${attempt + 1}/${retries}`);
        await host.sleep((o.backoffMs ?? 30_000) * (attempt + 1));
        continue;
      }
      apply(ctx, def, outcome, host);
      break;
    }
    await changed();
    if (!OK.includes(rec.status)) {
      writeDiagnostics(host, o.paths, state, def, rec);
      if (!def.optional) return stopFor(def, rec);
    }
    if (o.until === def.id)
      return {
        stage: def.id,
        status: "until",
        message: `stopped after ${def.id} (--until)`,
        next: "run again without --until",
      };
  }
  return {
    stage: null,
    status: "complete",
    message: "every automated stage is complete",
    next: "owner items: see pnpm ops:deploy status",
  };
}

function stopFor(def: StageDef, rec: StageRecord): StopReason {
  return {
    stage: def.id,
    status: rec.status,
    message: rec.error?.message ?? rec.recovery ?? def.title,
    next: rec.nextSafeAction,
  };
}

export function apply(ctx: Ctx, def: StageDef, o: Outcome, host: Host) {
  const rec = ctx.rec;
  rec.endedAt = host.now().toISOString();
  if ("outputs" in o && o.outputs) Object.assign(rec.outputs, o.outputs);
  if ("exitCode" in o && o.exitCode !== undefined) rec.exitCode = o.exitCode;
  if ("txs" in o && o.txs) for (const t of o.txs) if (!rec.txs.some((x) => x.hash === t.hash)) rec.txs.push(t);
  rec.error = undefined;
  switch (o.status) {
    case "done":
      settleCap(ctx, def);
      rec.status = "done";
      rec.exitCode = rec.exitCode ?? 0;
      rec.evidence = (o.evidence ?? []).map((path) => ({ path, sha256: sha256File(path) ?? "missing" }));
      rec.nextSafeAction = "";
      if (o.note) ctx.log(o.note);
      break;
    case "skipped":
      rec.status = "skipped";
      rec.nextSafeAction = "";
      ctx.log(`skipped: ${o.note}`);
      break;
    case "failed":
      settleCap(ctx, def);
      rec.status = "failed";
      rec.error = { class: o.errorClass, message: redact(host.redact(o.message)) };
      rec.nextSafeAction = o.next;
      if (o.logTail) rec.outputs.logTail = redact(host.redact(o.logTail)).slice(-4000);
      ctx.log(`FAILED [${o.errorClass}] ${o.message}`);
      break;
    case "awaiting-owner":
      rec.status = "awaiting-owner";
      rec.nextSafeAction = o.next;
      ctx.log(`waiting for you: ${o.message}`);
      break;
    case "uncertain":
      rec.status = "uncertain";
      rec.error = { class: "chain-uncertain", message: o.message };
      rec.nextSafeAction = o.next;
      ctx.log(`UNCERTAIN: ${o.message}`);
      break;
  }
}

/**
 * A deployer outflow is counted against the cap at its approved maximum while it runs, then at its measured balance
 * change once the stage reports `spentHsk` (done, or failed with nothing or less sent). Without a measurement the
 * conservative approved maximum stays counted.
 */
function settleCap(ctx: Ctx, def: StageDef) {
  const rec = ctx.rec;
  if (
    def.spends !== "mainnet-deployer" ||
    typeof rec.outputs.spentHsk !== "string" ||
    typeof rec.outputs.approvedOutflowHsk !== "string" ||
    rec.outputs.settledAgainstCap
  )
    return;
  const st = ctx.state.mainnetBudget;
  const spent = hskToWei(rec.outputs.spentHsk);
  const next = hskToWei(st.committedHsk) - hskToWei(rec.outputs.approvedOutflowHsk) + (spent > 0n ? spent : 0n);
  st.committedHsk = weiToHsk(next > 0n ? next : 0n);
  rec.outputs.settledAgainstCap = true;
  if (spent > hskToWei(rec.outputs.approvedOutflowHsk))
    ctx.log(
      `WARNING: measured spend ${rec.outputs.spentHsk} HSK exceeded the approved ${rec.outputs.approvedOutflowHsk} HSK`,
    );
}

type Gate = { op?: Operation } | { stop: StopReason };

/** Proposes the operation, obtains (or reuses) a bound approval, re-derives the terms, and consumes the approval. */
async function approve(ctx: Ctx, def: StageDef, changed: () => Promise<void>, o: EngineOptions): Promise<Gate> {
  const { host, state } = o;
  const rec = ctx.rec;
  for (let round = 0; round < 3; round++) {
    const proposed = bind(def.propose ? await def.propose(ctx) : undefined, rec);
    if (!proposed || !("operation" in proposed)) {
      if (proposed) apply(ctx, def, proposed as Outcome, host);
      return {};
    }
    const budget = budgetCheck(state, def, proposed);
    if (budget) {
      apply(
        ctx,
        def,
        { status: "failed", errorClass: "budget", message: budget, next: "nothing was sent; tell the agent" },
        host,
      );
      return {};
    }
    const digest = operationDigest(proposed);
    const now = host.now();
    const existing = rec.approval;
    const usable =
      existing &&
      existing.digest === digest &&
      existing.status === "approved" &&
      Date.parse(existing.expiresAt) > now.getTime();
    if (!usable) {
      if (state.consumedApprovals.includes(digest)) {
        // Identical terms were already executed once: never replay them.
        apply(
          ctx,
          def,
          {
            status: "uncertain",
            message: "these exact terms were approved and executed before",
            next: `reconcile: pnpm ops:deploy reconcile ${def.id}`,
          },
          host,
        );
        return {};
      }
      const expiresAt = new Date(now.getTime() + APPROVAL_TTL_MS).toISOString();
      const code = approvalCode(digest);
      rec.approval = {
        digest,
        code,
        status: "requested",
        requestedAt: now.toISOString(),
        expiresAt,
        summary: summarize(proposed),
      };
      rec.status = "awaiting-approval";
      rec.nextSafeAction = `attach to the controller (tmux attach -t tp-deploy) and type the approval code ${code}, or 'reject'`;
      await changed();
      host.print(renderApproval(proposed, code, expiresAt));
      const answer = await host.prompt("> ");
      if (answer === null)
        return {
          stop: { stage: def.id, status: "awaiting-approval", message: proposed.operation, next: rec.nextSafeAction },
        };
      const decision = interpretAnswer(answer, code);
      if (decision.kind === "pending") {
        return {
          stop: { stage: def.id, status: "awaiting-approval", message: "left pending", next: rec.nextSafeAction },
        };
      }
      rec.approval.decidedAt = host.now().toISOString();
      if (decision.kind === "rejected") {
        rec.approval.status = "rejected";
        apply(
          ctx,
          def,
          {
            status: "failed",
            errorClass: "owner-declined",
            message: "rejected by the owner; nothing was executed",
            next: `to ask again later: pnpm ops:deploy retry ${def.id}`,
          },
          host,
        );
        await changed();
        return { stop: stopFor(def, rec) };
      }
      if (Date.parse(rec.approval.expiresAt) <= host.now().getTime()) {
        rec.approval.status = "expired";
        ctx.log("the approval code expired before it was typed; a fresh request follows");
        continue;
      }
      rec.approval.status = "approved";
      o.save();
    }
    // Terms are re-derived from live state right before execution; any material change needs a new approval.
    const fresh = bind(def.propose ? await def.propose(ctx) : undefined, rec);
    if (!fresh || !("operation" in fresh)) {
      if (fresh) apply(ctx, def, fresh as Outcome, host);
      return {};
    }
    const check = checkApproval(rec.approval, fresh, state.consumedApprovals, host.now());
    if (!check.ok) {
      ctx.log(`approval not usable (${check.reason}); a new request follows`);
      if (rec.approval) rec.approval.status = check.reason === "expired" ? "expired" : "requested";
      rec.approval = check.reason === "changed" || check.reason === "expired" ? undefined : rec.approval;
      continue;
    }
    // Write-ahead consumption: an interruption from here on is reconciled, never replayed.
    state.consumedApprovals.push(digest);
    if (rec.approval) rec.approval.status = "consumed";
    if (def.spends === "mainnet-deployer") {
      const add = hskToWei(fresh.bindings.deployerOutflowHsk ?? "0");
      state.mainnetBudget.committedHsk = weiToHsk(hskToWei(state.mainnetBudget.committedHsk) + add);
      rec.outputs.approvedOutflowHsk = weiToHsk(add);
      rec.outputs.settledAgainstCap = false;
      delete rec.outputs.spentHsk;
    }
    o.save();
    return { op: fresh };
  }
  apply(
    ctx,
    def,
    {
      status: "awaiting-owner",
      message: "the operation terms kept changing",
      next: "resume to request a fresh approval",
    },
    host,
  );
  return {};
}

/** Binds the execution attempt into the terms: a consumed approval never matches a later attempt's request. */
function bind(p: Operation | Outcome | undefined, rec: StageRecord): Operation | Outcome | undefined {
  if (!p || !("operation" in p)) return p;
  return { ...p, bindings: { ...p.bindings, attempt: String(rec.attempts) } };
}

export function budgetCheck(state: DeployState, def: StageDef, op: Operation): string | null {
  if (def.spends !== "mainnet-deployer") return null;
  if (!state.mainnetBudget.capHsk) return "no owner-approved mainnet spending cap (stage mainnet-cap)";
  const need = hskToWei(op.bindings.deployerOutflowHsk ?? "0");
  const cap = hskToWei(state.mainnetBudget.capHsk);
  const used = hskToWei(state.mainnetBudget.committedHsk);
  if (used + need > cap)
    return `would commit ${weiToHsk(used + need)} HSK, above the approved cap ${weiToHsk(cap)} HSK`;
  return null;
}

const summarize = (op: Operation) => ({
  operation: op.operation,
  network: op.network,
  chainId: op.chainId,
  walletRole: op.walletRole,
  wallet: op.wallet,
  target: op.target,
  amount: op.amount,
  maxFeeHsk: op.maxFeeHsk,
  scope: op.scope,
});

export const logPath = (p: Paths) => join(p.stateDir, "logs");
