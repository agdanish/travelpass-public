import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { llmCall, sanitizeProviderError } from "@travelpass/ai";
import { afterEach, describe, expect, it } from "vitest";
import { approvalCode, checkApproval, interpretAnswer, type Operation, operationDigest } from "../lib/deploy/approval";
import { Ctx, paths } from "../lib/deploy/context";
import { budgetCheck, runEngine } from "../lib/deploy/engine";
import { ancestorPids, RealHost } from "../lib/deploy/host";
import { statusObject } from "../lib/deploy/report";
import { collectSecrets, findSecretShapes, redact } from "../lib/deploy/sanitize";
import { SERVICE_PATTERN, stopServices } from "../lib/deploy/services";
import { type Fault, SIM, SimHost } from "../lib/deploy/sim-host";
import { STAGES, stageById, validateStageTable } from "../lib/deploy/stages";
import { buildOwnerRun } from "../lib/deploy/stages-finish";
import {
  endedByExpiry,
  endedBySignerUnavailable,
  keyProblem,
  MAX_REPLACEMENTS,
  normalizeKey,
} from "../lib/deploy/stages-live";
import { deriveSource } from "../lib/deploy/stages-prepare";
import { LockHeld, newState, StateStore } from "../lib/deploy/state";
import { parseRequests } from "../lib/deploy/sync";
import { ingestOwnerRun, readManifest } from "../lib/evidence";

/**
 * Synthetic tests of the OCI deployment controller. Every run uses SimHost: no command is executed, no network is
 * reached, nothing is signed or paid. Each scenario of the owner's test list (directive §22) has a case here.
 */
const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

function setup(faults: Fault[] = [], opts: { autoApprove?: boolean } = { autoApprove: true }) {
  const home = mkdtempSync(join(tmpdir(), "tp-ctl-"));
  homes.push(home);
  const sim = new SimHost(home, opts);
  for (const f of faults) sim.faults.add(f);
  const p = paths(home, join(home, "travelpass-release"));
  sim.seed(p);
  const store = new StateStore(p.stateDir);
  const state = newState(sim.releaseSha, "simulate");
  const run = (extra: { until?: string } = {}) =>
    runEngine({ host: sim, paths: p, state, save: () => store.save(state), stages: STAGES, backoffMs: 0, ...extra });
  return { home, sim, p, store, state, run };
}
const count = (sim: SimHost, re: RegExp) => sim.commands.filter((c) => re.test(c)).length;
const publishUrl = (p: ReturnType<typeof paths>) =>
  writeFileSync(join(p.stateDir, "public-repo-url.txt"), "https://github.com/example-owner/travelpass-public\n");

describe("stage table", () => {
  it("is ordered, unique and every approval stage proposes its terms", () => {
    expect(validateStageTable()).toEqual([]);
    expect(STAGES.filter((s) => s.kind === "approval").map((s) => s.id)).toEqual([
      "s1-testnet",
      "s2-testnet",
      "s3-testnet",
      "ai-procure-testnet",
      "mainnet-cap",
      "mainnet-deploy",
      "source-verify",
      "mainnet-fund",
      "mainnet-seed",
      "services-mainnet",
      "s1-mainnet",
      "s2-mainnet",
      "s3-mainnet",
      "publish",
      "retire-credentials",
    ]);
  });
  it("names S2 and S3 by what they are (payer-side deny-list refusal, manipulated payment), not a receiver veto", () => {
    for (const net of ["testnet", "mainnet"]) {
      expect(stageById(`s2-${net}`)?.title).toBe(`Live payer-side deny-list refusal (S2) on ${net}, no payment`);
      expect(stageById(`s3-${net}`)?.title).toBe(`Live manipulated-payment rejection (S3) on ${net}, no payment`);
    }
  });
});

describe("complete simulated deployment", () => {
  it("runs every automated stage, starts each payment once and confirms mainnet only for mainnet writes", async () => {
    const { sim, p, state, run } = setup();
    expect((await run()).stage).toBe("publish");
    publishUrl(p);
    const stop = await run();
    expect(stop.status).toBe("complete");
    expect(count(sim, /coordinator:approve .*--start S1/)).toBe(2); // one testnet, one mainnet
    expect(count(sim, /deploy:mainnet/)).toBe(1);
    expect(state.stages["proof-testnet"]?.outputs.assurance).toBe("full");
    expect(state.stages["s2-testnet"]?.outputs).toMatchObject({
      state: "REFUSED",
      reason: "DENYLIST_BENEFICIARY",
      noSignature: true,
      noHspCalls: true,
      noBalanceMovement: true,
    });
    expect(state.stages["s3-mainnet"]?.outputs).toMatchObject({ reason: "PAYEE_MISMATCH" });
    expect(state.stages["mainnet-deploy"]?.txs.length).toBe(2);
    expect(Number(state.mainnetBudget.committedHsk)).toBeLessThanOrEqual(Number(state.mainnetBudget.capHsk));
    // Each approval stage asked exactly once with an operation-bound code.
    const codes = sim.printed.join("\n").match(/APPROVAL CODE\s+[0-9A-F]{4}-[0-9A-F]{4}/g) ?? [];
    // Every approval stage asked once, except the optional AI-driven payment: no model is configured in this run.
    expect(codes.length).toBe(STAGES.filter((s) => s.kind === "approval").length - 1);
    expect(state.stages["ai-procure-testnet"]?.status).toBe("skipped"); // no model configured; never blocks
    expect(count(sim, /--start PROCURE/)).toBe(0);
    for (const id of ["release", "historical-verify", "evidence-pack"]) expect(state.stages[id]?.status).toBe("done");
    expect(existsSync(join(p.reportDir, "evidence", "owner-run-mainnet.json"))).toBe(true);
    // The refusal boxes describe what the flow does (D-H1): S2 is the payer-side deny-list refusal anchored by
    // HANGANG-KR, S3 may be an unanchored coordinator cancellation. Neither is a receiving-institution veto.
    const printed = sim.printed.join("\n");
    expect(printed).not.toMatch(/receiving[- ]institution/i);
    expect(printed).toContain("payer-side institution HANGANG-KR anchors the refusal record");
    expect(printed).toContain("otherwise an unanchored coordinator cancellation");
  });

  it("never prints or reports a configured secret", async () => {
    const { sim, p, run } = setup();
    sim.setSecrets(collectSecrets([p.originalEnv]));
    await run();
    const status = readFileSync(join(p.reportDir, "status.json"), "utf8");
    expect(status.toLowerCase()).not.toContain(SIM.SIM_SECRET.slice(2));
    expect(sim.printed.join("\n").toLowerCase()).not.toContain(SIM.SIM_SECRET.slice(2));
    expect(status).not.toContain("key123");
  });
});

describe("AI-driven procurement payment", () => {
  const withModel = (p: ReturnType<typeof paths>) => {
    mkdirSync(join(p.home, "tp-source-1130"), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(p.home, "tp-source-1130", "llm.env"),
      `LLM_PROVIDER=gemini\nLLM_MODEL=gemini-3.5-flash-lite\nLLM_API_KEY=${SIM.LLM_KEY}\n`,
      { mode: 0o600 },
    );
  };
  it("runs the model-driven payment on testnet, verifies it, and then makes the planned mainnet payment AI-driven", async () => {
    const { sim, p, state, run } = setup();
    withModel(p);
    sim.setSecrets(collectSecrets([p.originalEnv, join(p.home, "tp-source-1130", "llm.env")]));
    await run();
    publishUrl(p);
    expect((await run()).status).toBe("complete");
    expect(state.stages["ai-procure-testnet"]?.outputs).toMatchObject({
      modelDriven: true,
      selectedVendor: "kowloon",
      consentingInstitutions: 2,
    });
    expect(state.stages["ai-proof-testnet"]?.outputs.assurance).toBe("full");
    expect(state.stages["s1-mainnet"]?.outputs).toMatchObject({ scenario: "PROCURE", modelDriven: true });
    expect(count(sim, /--start S1/)).toBe(1); // testnet S1 only
    expect(count(sim, /--start PROCURE --objective-file/)).toBe(2); // testnet AI + the planned mainnet payment
    expect(count(sim, /institution:profiles .*--llm/)).toBe(2);
    const evidence = readFileSync(join(p.work, "ai-procure-testnet.json"), "utf8");
    expect(JSON.parse(evidence).objective).toMatchObject({ modelDriven: true, responseId: "sim-response-1" });
    for (const f of [join(p.reportDir, "status.json"), join(p.work, "ai-procure-mainnet.json")])
      expect(readFileSync(f, "utf8")).not.toContain(SIM.LLM_KEY);
    expect(sim.printed.join("\n")).not.toContain(SIM.LLM_KEY);
  });
  it("starts no payment when the model is not actually used, and mainnet stays S1", async () => {
    const { sim, p, state, run } = setup(["model-fallback"]);
    withModel(p);
    await run();
    expect(state.stages["ai-procure-testnet"]?.status).toBe("awaiting-owner"); // coordinator refused: nothing started
    publishUrl(p);
    await run();
    expect(state.stages["ai-procure-testnet"]?.status).toBe("skipped");
    expect(state.stages["ai-proof-testnet"]?.status ?? "pending").not.toBe("done");
    expect(state.stages["s1-mainnet"]?.outputs.scenario).toBe("S1");
    expect(count(sim, /--start S1/)).toBe(2);
  });
});

describe("upgrade to the AI path on a VM that already generated its profiles", () => {
  const coordinatorEnv = (p: ReturnType<typeof paths>) =>
    readFileSync(join(p.profiles("testnet"), "coordinator", ".env.local"), "utf8");

  it("after the upgrade stops the services: key typed once (hidden), probed, provisioned; one S1, then the AI payment", async () => {
    const { sim, p, state, run } = setup([], { autoApprove: false });
    // The running VM: everything up to the S1 approval, which is left pending (Enter), no model anywhere.
    sim.answers = [""];
    const first = await run();
    expect(first).toMatchObject({ stage: "s1-testnet", status: "awaiting-approval" });
    expect(state.stages["llm-testnet"]?.status).toBe("skipped"); // the old release had no such stage; here: no key
    expect(coordinatorEnv(p)).toContain("LLM_PROVIDER=none");
    expect(count(sim, /coordinator:approve/)).toBe(0);
    // What the approved upgrade does: stop the services, re-open services/capacity/readiness, re-open the model stage.
    sim.kill();
    for (const id of ["services-testnet", "measure-idle-testnet", "readiness-testnet", "llm-testnet"]) {
      const r = state.stages[id];
      if (r) {
        r.status = "pending";
        r.attempts = 0;
      }
    }
    sim.secretAnswers = [SIM.LLM_KEY];
    sim.setSecrets(collectSecrets([p.originalEnv]));
    // From here the owner approves each request by typing its code.
    sim.prompt = async () =>
      [...sim.printed]
        .reverse()
        .join("\n")
        .match(/APPROVAL CODE\s+([0-9A-F]{4}-[0-9A-F]{4})/)?.[1] ?? null;
    await run();
    publishUrl(p);
    await run();
    expect(state.stages["llm-testnet"]?.outputs).toMatchObject({ provider: "gemini", probeResponseId: "sim-probe-1" });
    expect(coordinatorEnv(p)).toContain("LLM_PROVIDER=gemini");
    for (const role of ["HANGANG-KR", "HARBOUR-HK", "PAYER-SIGNER", "VENDOR-SIGNER"])
      expect(readFileSync(join(p.profiles("testnet"), role, ".env.local"), "utf8")).not.toContain(SIM.LLM_KEY);
    expect(state.stages["measure-idle-testnet"]?.attempts).toBe(1);
    expect(state.stages["ai-procure-testnet"]?.outputs).toMatchObject({ modelDriven: true });
    expect(state.stages["s1-mainnet"]?.outputs.scenario).toBe("PROCURE");
    expect(count(sim, /--start S1/)).toBe(1);
    expect(count(sim, /--start PROCURE/)).toBe(2);
    expect(readFileSync(join(p.reportDir, "status.json"), "utf8")).not.toContain(SIM.LLM_KEY);
    expect(sim.printed.join("\n")).not.toContain(SIM.LLM_KEY);
    expect(JSON.stringify(state)).not.toContain(SIM.LLM_KEY);
  });

  it("if S1 already completed on the old release, the upgrade still enables the AI payment without repeating S1", async () => {
    const { sim, p, state, run } = setup();
    await run({ until: "proof-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("done");
    sim.kill(); // the approved upgrade stops the services (no flow or approval open)
    for (const id of ["services-testnet", "measure-idle-testnet", "readiness-testnet", "llm-testnet"]) {
      const r = state.stages[id];
      if (r) {
        r.status = "pending";
        r.attempts = 0;
      }
    }
    sim.secretAnswers = [SIM.LLM_KEY];
    await run();
    publishUrl(p);
    await run();
    expect(state.stages["llm-testnet"]?.status).toBe("done");
    expect(state.stages["ai-procure-testnet"]?.outputs).toMatchObject({ modelDriven: true });
    expect(state.stages["s1-mainnet"]?.outputs.scenario).toBe("PROCURE");
    expect(count(sim, /--start S1/)).toBe(1);
  });

  it("a rejected key leaves the profile unchanged and only skips the AI stages", async () => {
    const { sim, p, state, run } = setup();
    sim.secretAnswers = ["AIzaWrongKeyForTheProbe0123456789xyz"];
    await run();
    expect(state.stages["llm-testnet"]?.status).toBe("skipped"); // refused once, then no further key given
    expect(coordinatorEnv(p)).toContain("LLM_PROVIDER=none");
    expect(state.stages["s1-testnet"]?.status).toBe("done");
    expect(["awaiting-owner", "skipped"]).toContain(state.stages["ai-procure-testnet"]?.status);
  });

  it("publishes an approved payment as running before it starts", async () => {
    const { sim, p, state, store } = setup();
    const seen: string[] = [];
    await runEngine({
      host: sim,
      paths: p,
      state,
      save: () => store.save(state),
      stages: STAGES,
      backoffMs: 0,
      until: "s1-testnet",
      onChange: () => {
        if (state.stages["s1-testnet"]?.status === "running")
          seen.push(`running after ${count(sim, /coordinator:approve/)} approval-tool runs`);
      },
    });
    expect(seen[0]).toBe("running after 0 approval-tool runs");
  });
});

describe("dry run, interruption, resume and locking", () => {
  it("resumes after an interruption without repeating completed stages", async () => {
    const { sim, run, state } = setup();
    expect((await run({ until: "measure-idle-testnet" })).status).toBe("until");
    const m = state.stages["measure-idle-testnet"];
    if (!m) throw new Error("missing");
    m.status = "running";
    await run();
    expect(count(sim, /oci:preflight/)).toBe(1);
    expect(state.stages.install?.attempts).toBe(1);
    expect(state.stages["measure-idle-testnet"]?.status).toBe("done");
  });

  it("prevents concurrent runs and takes over a stale lock", () => {
    const { store } = setup();
    const a = store.lock(() => true);
    expect(() => store.lock(() => true)).toThrow(LockHeld);
    a.release();
    writeFileSync(store.lockFile, JSON.stringify({ pid: 999999 }));
    const b = store.lock(() => false);
    expect(b.tookOverFrom).toBe(999999);
    b.release();
  });

  it("persists state atomically and reloads it", async () => {
    const { store, state, run } = setup();
    await run({ until: "release" });
    const loaded = store.load();
    expect(loaded.stages.release?.status).toBe("done");
    expect(loaded.runId).toBe(state.runId);
  });
});

describe("preflight failures stop safely", () => {
  it.each([
    ["missing-bundle", "archive", "missing-evidence"],
    ["release-mismatch", "release", "release-mismatch"],
    ["dirty", "release", "dirty-checkout"],
    ["missing-credential", "release", "missing-credential"],
    ["backup-fail", "archive", "backup-failed"],
  ] as const)("%s stops at %s (%s)", async (fault, stage, cls) => {
    const { run, state, p } = setup([fault]);
    const stop = await run();
    expect(stop.stage).toBe(stage);
    expect(state.stages[stage]?.error?.class).toBe(cls);
    expect(existsSync(join(p.reportDir, "diagnostics", `${stage}.json`))).toBe(true);
  });

  it("retries a transient install failure automatically", async () => {
    const { sim, run, state } = setup(["install-transient-once"]);
    await run({ until: "install" });
    expect(state.stages.install?.status).toBe("done");
    expect(count(sim, /pnpm install/)).toBe(2);
  });

  it("bounds transient retries", async () => {
    const { sim, run, state } = setup(["preflight-transient-always"]);
    await run();
    expect(state.stages.preflight?.status).toBe("failed");
    expect(count(sim, /oci:preflight/)).toBe(3); // 1 + 2 retries
  });
});

describe("resource awareness", () => {
  it("classifies a service killed for memory", async () => {
    const { run, state } = setup(["services-oom"]);
    await run();
    expect(state.stages["services-testnet"]?.error?.class).toBe("memory-exhaustion");
  });
  it("refuses to start a stage near memory exhaustion", async () => {
    const { run, state } = setup(["memory-low"]);
    const stop = await run();
    expect(stop.stage).toBe("machine");
    expect(state.stages.machine?.error?.class).toBe("memory-exhaustion");
  });
});

describe("payments, proofs and refusals", () => {
  it("waits for the owner when the payer is unfunded, without asking for a payment approval", async () => {
    const { sim, run, state } = setup(["payer-unfunded"]);
    const stop = await run();
    expect(stop.stage).toBe("readiness-testnet");
    expect(state.stages["readiness-testnet"]?.status).toBe("awaiting-owner");
    expect(sim.printed.join("\n")).not.toMatch(/APPROVAL CODE/);
  });
  it("rejects an RPC disagreement and never ingests it", async () => {
    const { run, state } = setup(["rpc-disagreement"]);
    const stop = await run();
    expect(stop.stage).toBe("proof-testnet");
    expect(state.stages["proof-testnet"]?.error?.class).toBe("integrity");
  });
  it("requires full assurance for the current release", async () => {
    const { run, state } = setup(["proof-partial"]);
    await run();
    expect(state.stages["proof-testnet"]?.error?.class).toBe("partial-assurance");
    expect(state.stages["s2-testnet"]?.status ?? "pending").toBe("pending");
  });
  it("accepts the historical bundles' partial assurance", async () => {
    const { run, state } = setup();
    await run({ until: "historical-verify" });
    expect(state.stages["historical-verify"]?.outputs.s1).toMatchObject({ exit: 2, assurance: "partial" });
  });
  it("stops on a clean audit failure", async () => {
    const { run, state } = setup(["audit-unexplained"]);
    await run();
    expect(state.stages["audit-testnet"]?.error?.class).toBe("integrity");
  });
  it("stops on an unexpected refusal reason without retrying", async () => {
    const { sim, run, state } = setup(["s2-wrong-reason"]);
    await run();
    expect(state.stages["s2-testnet"]?.error?.class).toBe("unexpected-outcome");
    await run();
    expect(count(sim, /--start S2/)).toBe(1);
  });
  it("never starts a second S1 when the flow already exists", async () => {
    const { sim, run, state } = setup();
    await run({ until: "s1-testnet" });
    const rec = state.stages["s1-testnet"];
    if (!rec) throw new Error("missing");
    rec.status = "running"; // as if interrupted after the payment
    await run({ until: "audit-testnet" });
    expect(count(sim, /--start S1/)).toBe(1);
    expect(state.stages["s1-testnet"]?.status).toBe("done");
  });
});

describe("mainnet writes", () => {
  it("never re-sends an uncertain deployment", async () => {
    const { sim, run, state } = setup(["deploy-crash-after-send"]);
    const stop = await run();
    expect(stop.stage).toBe("mainnet-deploy");
    expect(state.stages["mainnet-deploy"]?.status).toBe("uncertain");
    const again = await run();
    expect(again.status).toBe("uncertain");
    expect(count(sim, /deploy:mainnet/)).toBe(1);
  });
  it("re-asks for approval after a failure that sent nothing", async () => {
    const { sim, run, state } = setup(["deploy-fail-nothing-sent"]);
    await run();
    expect(state.stages["mainnet-deploy"]?.status).toBe("failed");
    const d = state.stages["mainnet-deploy"];
    if (!d) throw new Error("missing");
    d.status = "pending";
    d.approval = undefined;
    await run();
    expect(count(sim, /deploy:mainnet/)).toBe(2);
    expect(state.stages["mainnet-deploy"]?.status).toBe("done");
  });
  it("counts a partly failed funding at its measured spend, so the top-up retry fits the cap (B1)", async () => {
    const { sim, run, state } = setup(["fund-partial-once"]);
    await run({ until: "mainnet-deploy" });
    const committedBefore = Number(state.mainnetBudget.committedHsk);
    await run();
    const f = state.stages["mainnet-fund"];
    if (!f) throw new Error("missing");
    expect(f.status).toBe("failed");
    const spent = Number(f.outputs.spentHsk);
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThan(Number(f.outputs.approvedOutflowHsk));
    expect(f.outputs.settledAgainstCap).toBe(true);
    // The approved maximum is released; only what actually left the deployer stays counted.
    expect(Number(state.mainnetBudget.committedHsk)).toBeCloseTo(committedBefore + spent, 9);
    f.status = "pending";
    f.approval = undefined;
    await run();
    expect(count(sim, /fund:distribute/)).toBe(2);
    expect(state.stages["mainnet-fund"]?.status).toBe("done");
    expect(Number(state.mainnetBudget.committedHsk)).toBeLessThanOrEqual(Number(state.mainnetBudget.capHsk));
  });
  it("executes nothing when the owner rejects", async () => {
    const { sim, run, state } = setup([], { autoApprove: false });
    sim.answers = [];
    // Approve everything up to the deployment, then reject it.
    const original = sim.prompt.bind(sim);
    sim.prompt = async () => {
      const last = sim.printed.join("\n");
      const ops = last.match(/OPERATION\s+([^\n]+)/g) ?? [];
      if ((ops.at(-1) ?? "").includes("Deploy registry")) return "reject";
      return (
        last
          .match(/APPROVAL CODE\s+([0-9A-F]{4}-[0-9A-F]{4})/g)
          ?.at(-1)
          ?.split(/\s+/)
          .at(-1) ?? (await original())
      );
    };
    const stop = await run();
    expect(stop.stage).toBe("mainnet-deploy");
    expect(state.stages["mainnet-deploy"]?.error?.class).toBe("owner-declined");
    expect(count(sim, /deploy:mainnet/)).toBe(0);
  });
  it("leaves an approval pending when the owner presses Enter", async () => {
    const { sim, run, state } = setup([], { autoApprove: false });
    sim.answers = [""];
    const stop = await run();
    expect(stop.status).toBe("awaiting-approval");
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-approval");
    expect(count(sim, /coordinator:approve/)).toBe(0);
  });
  it("renews an expired approval and re-asks when terms change after approval", async () => {
    const { sim, run, state } = setup([], { autoApprove: true });
    let n = 0;
    const auto = sim.prompt.bind(sim);
    sim.prompt = async () => {
      const code = await auto();
      const isDeploy = /Deploy registry/.test(sim.printed.slice(-40).join("\n"));
      if (isDeploy && n === 0) {
        n++;
        sim.advance(16 * 60_000); // typed after the 15-minute validity
      } else if (isDeploy && n === 1) {
        n++;
        sim.nonces.set("0xc95c3d64f912b31f1c3c11c5fa69648f39bf5cbf", 5); // terms change after approval
      }
      return code;
    };
    await run();
    const deployCodes = sim.printed.filter((l) => /Deploy registry/.test(l)).length;
    expect(deployCodes).toBeGreaterThanOrEqual(3);
    expect(state.stages["mainnet-deploy"]?.status).toBe("done");
    expect(count(sim, /deploy:mainnet/)).toBe(1);
  });
});

describe("approval binding", () => {
  const op: Operation = {
    stage: "x",
    operation: "Deploy",
    network: "HSK mainnet",
    chainId: 177,
    walletRole: "deployer",
    wallet: "0x1",
    target: "c",
    amount: "0",
    maxFeeHsk: "1",
    details: [],
    scope: "s",
    expected: "e",
    bindings: { nonce: "0" },
    releaseSha: SIM.OWNER_KEY,
  };
  it("derives a different code for any change of terms", () => {
    const d = operationDigest(op);
    for (const change of [
      { chainId: 133 },
      { maxFeeHsk: "2" },
      { bindings: { nonce: "1" } },
      { target: "d" },
      { releaseSha: "x" },
    ])
      expect(operationDigest({ ...op, ...change } as Operation)).not.toBe(d);
  });
  it("approves only with the exact code", () => {
    const code = approvalCode(operationDigest(op));
    expect(interpretAnswer(code, code).kind).toBe("approved");
    expect(interpretAnswer(code.replace("-", "").toLowerCase(), code).kind).toBe("approved");
    for (const a of ["yes", "y", "approve", "", "0000-0000"]) expect(interpretAnswer(a, code).kind).toBe("pending");
    expect(interpretAnswer("reject", code).kind).toBe("rejected");
  });
  it("refuses replayed, expired, changed or unapproved approvals", () => {
    const digest = operationDigest(op);
    const rec = { digest, status: "approved", expiresAt: "2026-12-01T00:00:00Z" };
    const now = new Date("2026-11-30T00:00:00Z");
    expect(checkApproval(rec, op, [], now)).toEqual({ ok: true });
    expect(checkApproval(rec, op, [digest], now)).toEqual({ ok: false, reason: "replayed" });
    expect(checkApproval(rec, op, [], new Date("2026-12-02T00:00:00Z"))).toEqual({ ok: false, reason: "expired" });
    expect(checkApproval(rec, { ...op, amount: "1" }, [], now)).toEqual({ ok: false, reason: "changed" });
    expect(checkApproval({ ...rec, status: "requested" }, op, [], now)).toEqual({ ok: false, reason: "not-approved" });
  });
  it("refuses deployer outflows beyond the owner-approved cap", () => {
    const state = newState("a".repeat(40), "simulate");
    const def = stageById("mainnet-deploy");
    if (!def) throw new Error("missing");
    expect(budgetCheck(state, def, { ...op, bindings: { deployerOutflowHsk: "1" } })).toMatch(/no owner-approved/);
    state.mainnetBudget.capHsk = "6";
    state.mainnetBudget.committedHsk = "5.5";
    expect(budgetCheck(state, def, { ...op, bindings: { deployerOutflowHsk: "1" } })).toMatch(/above the approved cap/);
    expect(budgetCheck(state, def, { ...op, bindings: { deployerOutflowHsk: "0.5" } })).toBeNull();
  });
});

describe("evidence", () => {
  it("builds an owner-run file that the real evidence:ingest accepts", async () => {
    const { run, state, sim, p } = setup();
    await run({ until: "proof-testnet" });
    const rec = {
      id: "x",
      runId: "r",
      releaseSha: sim.releaseSha,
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
    const owner = buildOwnerRun(new Ctx(sim, p, state, rec, () => undefined), "testnet");
    expect(owner?.status).toBe("verified");
    expect(owner?.hspStatus).toBe("payment-safe");
    const root = resolve(import.meta.dirname, "..", "..");
    const result = ingestOwnerRun(readManifest(root), owner, root);
    expect(result.violations).toEqual([]);
    // A gateway status the S1 stage did not record is never filled in as payment-safe.
    const s1 = state.stages["s1-testnet"];
    if (s1) s1.outputs = { ...s1.outputs, hspStatus: null };
    const unrecorded = buildOwnerRun(new Ctx(sim, p, state, rec, () => undefined), "testnet");
    expect(unrecorded?.hspStatus).toBe("not recorded by the controller");
  });
  it("stops when evidence:ingest refuses the run", async () => {
    const { run, state, p } = setup(["evidence-refused"]);
    await run();
    publishUrl(p);
    await run();
    expect(state.stages["evidence-pack"]?.error?.class).toBe("evidence-rejected");
    expect(state.stages.export?.status ?? "pending").toBe("pending");
  });
});

describe("sanitizer and synchronization", () => {
  it("redacts secrets and credential shapes but keeps public hashes", () => {
    const tx = `0x${"ab".repeat(32)}`;
    const secret = "5e".repeat(32);
    const text = `tx ${tx}\nkey 0x${secret}\nhttps://user:${["gh", "p_", "abcdefghijklmnopqrstuvwxyz0123"].join("")}@${"github"}.com/x\nAPPROVER_TOKEN=abcdefghijklmnop\nAuthorization: Bearer abc.def.ghi.jkl.mno\nAIzaSyA1234567890abcdefghijklmnopqrstu`;
    const out = redact(text, [secret]);
    expect(out).toContain(tx);
    expect(out).not.toContain(secret);
    expect(out).not.toMatch(/ghp_|AIza|abcdefghijklmnop|abc\.def/);
    // a 65-byte signature and a new-format Google key are credentials; a 32-byte hash is public
    const sig = `0x${"ab".repeat(65)}`;
    const aq = `AQ.${"Ab1_-".repeat(8)}`;
    const o2 = redact(`sig ${sig} key ${aq} hash ${tx}`);
    expect(o2).not.toContain(sig);
    expect(o2).not.toContain(aq);
    expect(o2).toContain(tx);
    expect(findSecretShapes(`sig ${sig}`).length).toBeGreaterThan(0);
    expect(findSecretShapes(out, [secret])).toEqual([]);
    expect(findSecretShapes(text, [secret]).length).toBeGreaterThan(0);
  });
  it("keeps a refused push's credential out of the state (engine-level redaction)", async () => {
    const { run, state, p, sim } = setup(["publish-auth"]);
    sim.redact = (t: string) => t; // the engine must redact even if a host does not
    await run();
    publishUrl(p);
    await run();
    expect(state.stages.publish?.error?.class).toBe("missing-credential");
    expect(JSON.stringify(state)).not.toContain("ghp_");
  });
  it("accepts only the three request kinds and never a command", () => {
    const text = JSON.stringify([
      { id: "r-0001", action: "retry", stage: "preflight" },
      { id: "r-0002", action: "shell", command: "rm -rf /" },
      { id: "r-0003", action: "upgrade", sha: "a".repeat(40) },
      { id: "r-0004", action: "upgrade", sha: "not-a-sha" },
      { id: "r-0005", action: "diagnose" },
    ]);
    expect(parseRequests(text, ["r-0005"]).map((r) => r.id)).toEqual(["r-0001", "r-0003"]);
  });
  it("derives the network profile without touching the original", () => {
    const orig = "LEDGER_NETWORK=hsk-testnet\nHSP_MODE=mock\nLEDGER_RPC_URL=https://x\nAPPROVAL_MODE=interactive\n";
    const out = deriveSource(orig, "mainnet", "Team");
    expect(out).toContain("LEDGER_NETWORK=hsk-mainnet");
    expect(out).toContain("HSP_MODE=mcp");
    expect(out).not.toContain("LEDGER_RPC_URL");
    expect(out).toContain('HSP_MERCHANT_NAME="Team"');
  });
  it("reports a machine-readable status with the pending approval", async () => {
    const { run, state } = setup([], { autoApprove: false });
    await run();
    const s = statusObject(state, STAGES);
    expect(s.pendingApproval?.code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(s.current?.id).toBe("s1-testnet");
  });
});

describe("process scan never targets tmux or the controller (VM incident 1 Dec)", () => {
  const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
  it.skipIf(!hasTmux)(
    "a tmux server started with a service command line is not a service process and is never signalled",
    async () => {
      const sock = `tp-scan-${process.pid}`;
      // Exactly the shape that killed the controller: the tmux server's own command line names a service script.
      spawnSync("tmux", [
        "-L",
        sock,
        "new-session",
        "-d",
        "-s",
        "tp",
        "-n",
        "hangang",
        "sleep 120; : scripts/institution-serve.ts --institution HANGANG-KR",
      ]);
      try {
        const host = new RealHost(tmpdir());
        const server = Number(
          spawnSync("tmux", ["-L", sock, "display-message", "-p", "#{pid}"]).stdout.toString().trim(),
        );
        expect(server).toBeGreaterThan(1);
        // The server forks the pane's shell asynchronously: wait for it (a loaded CI runner needs more than a moment).
        let found = host.processes(SERVICE_PATTERN);
        for (let i = 0; i < 100 && !found.some((p) => p.pid !== server); i++) {
          await new Promise((r) => setTimeout(r, 100));
          found = host.processes(SERVICE_PATTERN);
        }
        expect(found.some((p) => p.pid === server)).toBe(false);
        // the pane's service shell is still found (its launcher is the machine's default shell: bash here, sh on CI runners)
        expect(
          found.some((p) => p.pid !== server && /institution-serve\.ts/.test(p.cmd)),
          `server ${server}; found ${JSON.stringify(found.map((p) => [p.pid, p.cmd.slice(0, 90)]))}`,
        ).toBe(true);
        host.kill(server, "SIGTERM"); // refused: tmux
        expect(spawnSync("tmux", ["-L", sock, "has-session", "-t", "tp"]).status).toBe(0);
        expect(ancestorPids().has(process.pid)).toBe(true);
      } finally {
        spawnSync("tmux", ["-L", sock, "kill-server"]);
      }
    },
  );
});

describe("Gemini key handling (VM incident 1 Dec: an AQ.-prefixed key was rejected)", () => {
  const AQ = `AQ.${"Ab8RN6Kx_".repeat(5)}`;
  it("accepts both Google key shapes after removing common paste wrappers, and nothing else", () => {
    for (const k of [AQ, `AIza${"Sy-_".repeat(9)}`]) expect(keyProblem(normalizeKey(k))).toBeNull();
    for (const w of [
      `"${AQ}"`,
      `'${AQ}'`,
      `LLM_API_KEY=${AQ}`,
      `export LLM_API_KEY="${AQ}"`,
      `Bearer ${AQ}`,
      `x-goog-api-key: ${AQ}`,
      `  ${AQ}  `,
    ])
      expect(normalizeKey(w)).toBe(AQ);
  });
  it("rejects bad keys with a reason that never contains key characters", () => {
    const bad: [string, RegExp][] = [
      ["short", /length 5/],
      [`${AQ} ${AQ}`, /whitespace/],
      [`${AQ}${AQ}`, /pasted twice/],
      [`${AQ.slice(0, 30)}"x${AQ.slice(30)}`, /quote/],
      [`${AQ.slice(0, 30)}\u00e9${AQ.slice(30)}`, /non-ASCII/],
      ["a".repeat(201), /length 201/],
    ];
    for (const [k, why] of bad) {
      const r = keyProblem(normalizeKey(k));
      expect(r).toMatch(why);
      expect(r).not.toContain("Ab8RN6");
    }
  });
  it("sends every Gemini key, whatever its prefix, as Authorization: Bearer in a single call (Google's compat endpoint ignores x-goog-api-key)", async () => {
    for (const apiKey of [AQ, `AIza${"Sy-_".repeat(9)}`, "proxy-injected"]) {
      const seen: Record<string, string>[] = [];
      const fetchImpl = (async (_u: unknown, init: RequestInit) => {
        seen.push(init.headers as Record<string, string>);
        return new Response(JSON.stringify({ id: "r1", model: "m", choices: [{ message: { content: "{}" } }] }), {
          status: 200,
        });
      }) as unknown as typeof fetch;
      const rec = await llmCall({ provider: "gemini", model: "gemini-3.5-flash-lite", apiKey }, "s", {}, fetchImpl);
      expect(seen.length).toBe(1);
      expect(Object.keys(seen[0] ?? {}).filter((k) => k !== "content-type")).toEqual(["authorization"]);
      expect(seen[0]?.authorization).toBe(`Bearer ${apiKey}`);
      expect(rec.error).toBeUndefined();
    }
  });
  it("records Google's own error, sanitized: status, reason and message; never the key", async () => {
    const body = [
      {
        error: {
          code: 400,
          status: "INVALID_ARGUMENT",
          message: `Invalid Auth key. (${AQ})`,
          details: [{ "@type": "x", reason: "API_KEY_INVALID" }],
        },
      },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify(body), { status: 400 })) as unknown as typeof fetch;
    const rec = await llmCall({ provider: "gemini", model: "gemini-3.5-flash-lite", apiKey: AQ }, "s", {}, fetchImpl);
    expect(rec.httpStatus).toBe(400);
    expect(rec.error).toEqual({
      code: 400,
      status: "INVALID_ARGUMENT",
      reasons: ["API_KEY_INVALID"],
      message: "Invalid Auth key. ([key])",
    });
    expect(JSON.stringify(rec)).not.toContain("Ab8RN6");
    expect(sanitizeProviderError({ error: { message: `Bearer ${AQ} and ${AQ}` } }, AQ)?.message).not.toContain(
      "Ab8RN6",
    );
    expect(sanitizeProviderError("not an error")).toBeUndefined();
  });
  it("re-asks after a refused key: format problems and provider refusals cost no run, and nothing bad is kept", async () => {
    const { sim, p, state, run } = setup();
    const file = join(p.home, "tp-source-1130", "llm.env");
    sim.secretAnswers = ['"short"', AQ, SIM.LLM_KEY]; // bad format, then a key the provider refuses, then a good one
    await run({ until: "llm-testnet" });
    expect(state.stages["llm-testnet"]?.status).toBe("done");
    const said = sim.printed.join("\n");
    expect(said).toMatch(/received 7 characters: not accepted \(length 5/);
    expect(said).toMatch(/Gemini did not accept it/);
    expect(said).not.toContain("Ab8RN6");
    expect(readFileSync(file, "utf8")).toContain(SIM.LLM_KEY); // only the accepted key remains
    expect(JSON.stringify(state)).not.toContain("Ab8RN6");
  });
  it("gives up after three refused keys without writing anything, and the AI stages are skipped", async () => {
    const { sim, p, state, run } = setup();
    sim.secretAnswers = [AQ, AQ, AQ];
    await run({ until: "llm-testnet" });
    expect(state.stages["llm-testnet"]?.status).toBe("failed");
    expect(state.stages["llm-testnet"]?.error?.message).toMatch(/no usable Gemini key after 3 tries/);
    expect(existsSync(join(p.home, "tp-source-1130", "llm.env"))).toBe(false);
    expect(readFileSync(join(p.profiles("testnet"), "coordinator", ".env.local"), "utf8")).toContain(
      "LLM_PROVIDER=none",
    );
  });
  it("on a VM whose services already run and no payment was made: the key is applied by stopping the idle services, then they restart and are re-checked", async () => {
    const { sim, p, state, run } = setup([], { autoApprove: false });
    sim.secretAnswers = [AQ, AQ, AQ]; // the first attempt of the run: refused
    sim.answers = [""];
    await run(); // ends pending at the S1 approval box, services running, llm failed
    expect(state.stages["llm-testnet"]?.status).toBe("failed");
    expect(state.stages["services-testnet"]?.status).toBe("done");
    expect(count(sim, /--start S1/)).toBe(0);
    // `ops:deploy init` re-opens the stage (no payment, no model): done here as init does.
    const l = state.stages["llm-testnet"];
    if (!l) throw new Error("missing");
    l.status = "pending";
    l.attempts = 0;
    sim.secretAnswers = [SIM.LLM_KEY];
    sim.answers = [""];
    await run();
    expect(state.stages["llm-testnet"]?.outputs).toMatchObject({ restartedServices: true, provider: "gemini" });
    expect(readFileSync(join(p.profiles("testnet"), "coordinator", ".env.local"), "utf8")).toContain(
      "LLM_PROVIDER=gemini",
    );
    expect(state.stages["services-testnet"]?.status).toBe("done");
    expect(state.stages["measure-idle-testnet"]?.attempts).toBeGreaterThanOrEqual(1);
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-approval");
    expect(count(sim, /--start S1/)).toBe(0); // nothing was paid
    expect(JSON.stringify(state)).not.toContain(SIM.LLM_KEY);
  });
  it("does not stop services that have an open flow or pending approval", async () => {
    const { sim, p, state, run } = setup();
    sim.secretAnswers = [SIM.LLM_KEY];
    await run({ until: "services-testnet" });
    // an open flow exists: stopping would interrupt it
    (sim as unknown as { flows: unknown[] }).flows.push({
      id: "f1",
      scenario: "S1",
      state: "AWAITING_APPROVAL",
      reason: null,
      createdAt: sim.now().toISOString(),
      stage: 0,
      txs: [],
      net: 133,
    });
    const l = state.stages["llm-testnet"];
    if (!l) throw new Error("missing");
    expect(l.status).toBe("done"); // had been provisioned before services started: nothing to stop
    expect(existsSync(join(p.home, "tp-source-1130", "llm.env"))).toBe(true);
  });
});

describe("S1 whose owner-signature wait outlived the quote (VM incident 1 Dec, 18:14 UTC)", () => {
  const dir = (p: ReturnType<typeof paths>) => p.reportDir;
  const startsOf = (sim: SimHost) => sim.commands.filter((c) => /--start S1/.test(c));

  it("offers exactly one replacement flow, with its own approval, once it is proven that no signature and no payment exist", async () => {
    const { sim, state, run } = setup(["owner-wait-expires"], { autoApprove: false });
    const approveCode = () =>
      [...sim.printed]
        .reverse()
        .join("\n")
        .match(/APPROVAL CODE\s+([0-9A-F]{4}-[0-9A-F]{4})/)?.[1] ?? null;
    sim.prompt = async () => approveCode();
    const first = await run({ until: "s1-testnet" });
    expect(first.status).toBe("awaiting-owner"); // the flow voided before any signature: replacement needs its own approval
    expect(state.stages["s1-testnet"]?.outputs.flowId).toBeTruthy();
    expect(startsOf(sim).length).toBe(1);
    expect(startsOf(sim)[0]).not.toContain("--key-suffix");
    const deadFlow = String(state.stages["s1-testnet"]?.outputs.flowId);
    // Second pass: a NEW approval is requested (different digest: the generation is bound) and a fresh key is used.
    const codesBefore = (sim.printed.join("\n").match(/APPROVAL CODE/g) ?? []).length;
    await run({ until: "s1-testnet" });
    expect((sim.printed.join("\n").match(/APPROVAL CODE/g) ?? []).length).toBe(codesBefore + 1);
    expect(sim.printed.join("\n")).toMatch(/REPLACEMENT flow 1: the previous flow ended VOIDED/);
    expect(startsOf(sim).length).toBe(2);
    expect(startsOf(sim)[1]).toContain("--key-suffix g1");
    const s1 = state.stages["s1-testnet"];
    expect(s1?.status).toBe("done");
    expect(s1?.outputs.flowId).not.toBe(deadFlow);
    expect(s1?.outputs.previousFlows).toEqual([deadFlow]);
    expect(s1?.outputs.generation).toBe(1);
    expect(existsSync(dir(sim.p))).toBe(true);
  });

  it("never replaces a flow that ended after a signature was issued: it stops for reconciliation", async () => {
    const { sim, state, run } = setup(["owner-wait-expires-after-signature"]);
    await run({ until: "s1-testnet" });
    const again = await run({ until: "s1-testnet" });
    expect(startsOf(sim).length).toBe(1);
    expect(state.stages["s1-testnet"]?.outputs.generation ?? 0).toBe(0);
    expect(state.stages["s1-testnet"]?.status).not.toBe("done");
    expect(again.status).not.toBe("until");
  });

  it("a flow that ended after a signature was issued IS replaced once the chain proves that authorization expired unused", async () => {
    const { sim, state, run } = setup(["owner-wait-expires-after-signature", "authorization-expired-unused"]);
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-owner");
    await run({ until: "s1-testnet" });
    expect(startsOf(sim).length).toBe(2);
    expect(startsOf(sim)[1]).toContain("--key-suffix g1");
    expect(state.stages["s1-testnet"]?.status).toBe("done");
    expect(state.stages["s1-testnet"]?.outputs.generation).toBe(1);
    expect(state.stages["s1-testnet"]?.outputs.previousSignatures).toBe(1);
    // the replacement approval says the truth: a signature existed, proven expired unused; not "NO signature issued"
    const approvals = JSON.stringify(state.stages["s1-testnet"]?.approval ?? {}) + sim.printed.join("\n");
    expect(approvals).toMatch(/PROVEN expired unused/);
    expect(approvals).not.toMatch(/with NO signature issued/);
  });

  it("VM 2 Dec gen 3: no approval box for a dead flow whose signature is still valid; it waits, then offers ONE replacement", async () => {
    const { sim, state, run } = setup(["owner-wait-expires-after-signature", "authorization-live-unused"]);
    const codes = () => (sim.printed.join("\n").match(/APPROVAL CODE/g) ?? []).length;
    await run({ until: "s1-testnet" });
    const s1 = state.stages["s1-testnet"];
    expect(s1?.status).toBe("awaiting-owner");
    expect(s1?.nextSafeAction).toMatch(/^waiting until \d{4}-\d{2}-\d{2}T/);
    const asked = codes();
    // Re-checks inside the authorization's validity window: still waiting, no box re-touching the dead flow.
    sim.advance(30 * 60_000);
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-owner");
    expect(codes()).toBe(asked);
    expect(startsOf(sim).length).toBe(1);
    // After validBefore the chain proves it expired unused: exactly one replacement approval and flow.
    sim.advance(31 * 60_000);
    await run({ until: "s1-testnet" });
    expect(codes()).toBe(asked + 1);
    expect(startsOf(sim).length).toBe(2);
    expect(state.stages["s1-testnet"]?.status).toBe("done");
    expect(state.stages["s1-testnet"]?.outputs.generation).toBe(1);
  });

  it("a coordinator that died mid-payment is restarted before the payment is driven; no second flow is started", async () => {
    const { sim, state, run } = setup([]);
    await run({ until: "s1-testnet" }); // first approval stops the run before the payment
    sim.killRole("coordinator");
    await run({ until: "s1-testnet" });
    expect(sim.commands.filter((c) => /tmux new-window.*coordinator/.test(c)).length).toBeGreaterThan(0);
    expect(startsOf(sim).length).toBe(1);
    expect(state.stages["s1-testnet"]?.status).toBe("done");
  });

  it("VM 2 Dec rehearsal: services dead behind a 'done' services stage; reconcile services + retry s1 restarts them and offers the replacement", async () => {
    const { sim, state, run } = setup(["owner-wait-expires"]);
    await run({ until: "s1-testnet" }); // first flow dies (expired, no signature): replacement pending
    // Everything the VM lost: every service process gone (controller session ended), stage records unchanged.
    for (const r of ["hangang", "harbour", "signer", "vendor", "coordinator"]) sim.killRole(r);
    const s1 = state.stages["s1-testnet"];
    if (!s1) throw new Error("no s1 record");
    // The VM's stage record: the old release failed s1 on "payer signer unavailable".
    s1.status = "failed";
    s1.error = { class: "service-startup", message: "payer signer unavailable" };
    // The owner's supported commands on the running release, exactly as scripts/ops-deploy.ts applies them:
    //   pnpm ops:deploy reconcile services-testnet ; reconcile readiness-testnet ; retry s1-testnet
    const svc = state.stages["services-testnet"];
    if (!svc) throw new Error("no services record");
    svc.status = "uncertain";
    const rd = state.stages["readiness-testnet"];
    if (!rd) throw new Error("no readiness record");
    rd.status = "uncertain"; // pnpm ops:deploy reconcile readiness-testnet: re-checks gas and payer USDC first
    s1.status = "pending";
    s1.approval = undefined;
    s1.attempts = 0;
    s1.error = undefined;
    const before = sim.commands.length;
    await run({ until: "s1-testnet" });
    const after = sim.commands.slice(before);
    for (const r of ["hangang", "harbour", "signer", "vendor", "coordinator"])
      expect(
        after.some((c) => new RegExp(`tmux new-(window|session) .*-n ${r} `).test(c)),
        `${r} restarted`,
      ).toBe(true);
    expect(state.stages["services-testnet"]?.status).toBe("done");
    expect(
      after.some((c) => /rehearsal:preflight/.test(c)),
      "readiness re-checked funds",
    ).toBe(true);
    expect(state.stages["readiness-testnet"]?.status).toBe("done");
    // The replacement flow is offered and (auto-approved in the simulation) runs once; no other flow is started.
    expect(after.filter((c) => /--start S1/.test(c))).toHaveLength(1);
    expect(after.find((c) => /--start S1/.test(c))).toMatch(/--key-suffix g1/);
    expect(s1.status).toBe("done");
  });

  it("a payment stage whose services are gone behind a 'done' services stage starts them itself (no owner command)", async () => {
    const { sim, state, run } = setup(["owner-wait-expires"]);
    await run({ until: "s1-testnet" });
    for (const r of ["hangang", "harbour", "signer", "vendor", "coordinator"]) sim.killRole(r);
    const before = sim.commands.length;
    await run({ until: "s1-testnet" });
    const after = sim.commands.slice(before);
    for (const r of ["hangang", "harbour", "signer", "vendor", "coordinator"])
      expect(
        after.some((c) => new RegExp(`tmux new-(window|session) .*-n ${r} `).test(c)),
        `${r} restarted`,
      ).toBe(true);
    expect(after.filter((c) => /--start S1/.test(c))).toHaveLength(1);
    expect(state.stages["s1-testnet"]?.status).toBe("done");
  });

  it("every tmux command on the services session targets it EXACTLY (=tp), never by prefix (tp-deploy)", async () => {
    const { sim, run } = setup([]);
    await run({ until: "services-testnet" });
    const t = sim.commands.filter((c) => /^tmux (has-session|kill-window|kill-session|new-window)/.test(c));
    expect(t.length).toBeGreaterThan(0);
    for (const c of t) expect(c, c).toMatch(/ -t =tp(:|\s|$)/);
  });

  it("never replaces a flow the owner declined", async () => {
    const { sim, state, run } = setup(["owner-declines"]);
    await run({ until: "s1-testnet" });
    await run({ until: "s1-testnet" });
    expect(startsOf(sim).length).toBe(1);
    expect(state.stages["s1-testnet"]?.status).toBe("failed");
    expect(state.stages["s1-testnet"]?.error?.class).toBe("owner-declined");
  });

  it("stops after the replacement cap", async () => {
    const { sim, state, run } = setup(["owner-wait-expires"]);
    await run({ until: "s1-testnet" });
    // force the dead-flow condition again on each generation
    for (let i = 0; i < MAX_REPLACEMENTS + 2; i++) {
      const flows = (
        sim as unknown as { flows: { state: string; reason: string | null; detail?: string; txs: unknown[] }[] }
      ).flows;
      flows[0] = {
        ...flows[0],
        state: "VOIDED",
        reason: "TRAVEL_RULE_INVALID",
        detail: "payer signer refused (APPROVAL_TIMEOUT)",
        txs: [],
      } as never;
      await run({ until: "s1-testnet" });
    }
    expect(Number(state.stages["s1-testnet"]?.outputs.generation ?? 0)).toBeLessThanOrEqual(MAX_REPLACEMENTS);
  });

  it("the real refusal (CONSENT_INVALID after the consents expired) is an expiry: one replacement with its own approval", async () => {
    const { sim, state, run } = setup(["consent-expired"]);
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-owner");
    await run({ until: "s1-testnet" });
    expect(startsOf(sim).length).toBe(2);
    expect(startsOf(sim)[1]).toContain("--key-suffix g1");
    expect(state.stages["s1-testnet"]?.status).toBe("done");
    expect(String(state.stages["s1-testnet"]?.outputs.previousEnded)).toMatch(/VOIDED/);
  });

  it("a flow voided only because the signer was UNAVAILABLE (no signature, no payment) gets one replacement with its own approval", async () => {
    const { sim, state, run } = setup(["signer-unavailable"]);
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-owner");
    await run({ until: "s1-testnet" });
    expect(startsOf(sim).length).toBe(2);
    expect(startsOf(sim)[1]).toContain("--key-suffix g1");
    expect(state.stages["s1-testnet"]?.status).toBe("done");
  });

  it("classifies a signer-UNAVAILABLE void only after the signer's own verifications have settled", () => {
    const detail = "payer signer refused (UNAVAILABLE): payer signer unavailable; no signature issued";
    const at = new Date(1_000_000).toISOString();
    expect(endedBySignerUnavailable({ events: [{ detail, at }] }, 1_000_000 + 61_000)).toBe(true);
    expect(endedBySignerUnavailable({ events: [{ detail, at }] }, 1_000_000 + 10_000)).toBe(false); // still settling
    expect(
      endedBySignerUnavailable({ events: [{ detail: "payer signer refused (OFF_PATH_SPEND): x", at }] }, 9e9),
    ).toBe(false);
    expect(endedBySignerUnavailable({}, 9e9)).toBe(false);
  });

  it("a CONSENT_INVALID BEFORE the consents expired is a real mismatch: never replaced automatically", async () => {
    const { sim, state, run } = setup(["consent-mismatch"]);
    await run({ until: "s1-testnet" });
    await run({ until: "s1-testnet" });
    expect(startsOf(sim).length).toBe(1);
    expect(state.stages["s1-testnet"]?.status).not.toBe("done");
    expect(state.stages["s1-testnet"]?.outputs.generation ?? 0).toBe(0);
  });

  it("classifies CONSENT_INVALID only with evidence", () => {
    const base = {
      reason: "TRAVEL_RULE_INVALID",
      data: { authorization: { consents: [{ expiresAt: "1000" }, { expiresAt: "1000" }] } },
    };
    const detail =
      "payer signer refused (CONSENT_INVALID): HANGANG-KR consent does not authorize this exact current payment";
    expect(endedByExpiry({ ...base, events: [{ detail, at: new Date(1_000_500).toISOString() }] })).toBe(true); // refused after expiry
    expect(endedByExpiry({ ...base, events: [{ detail, at: new Date(900_000).toISOString() }] })).toBe(false); // before expiry
    expect(
      endedByExpiry({ reason: "TRAVEL_RULE_INVALID", events: [{ detail, at: new Date(2_000_000).toISOString() }] }),
    ).toBe(false); // no consent data
    expect(
      endedByExpiry({
        ...base,
        data: { authorization: { consents: [{ expiresAt: "1000" }, { expiresAt: "9999999" }] } },
        events: [{ detail, at: new Date(1_000_500).toISOString() }],
      }),
    ).toBe(false); // one consent still valid
  });

  it("an expired signing request (listed forever by the signer) and an ended flow never block stopping the idle services", async () => {
    const { sim, p, state, run } = setup(["owner-wait-expires"]);
    sim.staleSigning = true;
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-owner");
    const rec = state.stages["s1-testnet"];
    if (!rec) throw new Error("missing");
    expect(await stopServices(new Ctx(sim, p, state, rec, () => undefined), "testnet")).toBeNull();
    expect(sim.processes(SERVICE_PATTERN).length).toBe(0);
  });

  it("a LIVE signing request still blocks stopping the services", async () => {
    const { sim, p, state, run } = setup();
    await run({ until: "services-testnet" });
    (sim as unknown as { flows: unknown[] }).flows.push({
      id: "live",
      scenario: "S1",
      state: "AWAITING_SIGN_APPROVAL",
      reason: null,
      createdAt: sim.now().toISOString(),
      stage: 1,
      txs: [],
      net: 133,
    });
    const rec = state.stages["services-testnet"];
    if (!rec) throw new Error("missing");
    expect(await stopServices(new Ctx(sim, p, state, rec, () => undefined), "testnet")).toMatch(/still open|waiting/);
    expect(sim.processes(SERVICE_PATTERN).length).toBeGreaterThan(0);
  });

  it("ends only by expiry: the classifier", () => {
    expect(endedByExpiry({ reason: "EXPIRED" })).toBe(true);
    expect(
      endedByExpiry({
        reason: "TRAVEL_RULE_INVALID",
        events: [
          { detail: "payer signer refused (APPROVAL_TIMEOUT): owner approval at the payer signer was not received" },
        ],
      }),
    ).toBe(true);
    expect(endedByExpiry({ reason: "USER_DECLINED", events: [{ detail: "declined before signing" }] })).toBe(false);
    expect(
      endedByExpiry({
        reason: "TRAVEL_RULE_INVALID",
        events: [{ detail: "institution refused exact transaction consent" }],
      }),
    ).toBe(false);
  });
});

describe("signature consumed after 'Approval accepted' (VM incident 1 Dec, 19:37 UTC)", () => {
  const startsOf = (sim: SimHost) => sim.commands.filter((c) => /--start S1/.test(c));
  const signerRuns = (sim: SimHost) => sim.commands.filter((c) => /signer:approve(\s|$)/.test(c)).length;

  it("a signer that signs a few seconds after 'Approval accepted' is not reported as 'owner signature not given'", async () => {
    const { sim, state, run } = setup(["signer-lag"]);
    await run({ until: "s1-testnet" });
    const s1 = state.stages["s1-testnet"];
    expect(s1?.status).toBe("done");
    expect(s1?.outputs.flowId).toBeTruthy();
    expect(signerRuns(sim)).toBe(1); // asked once, never again
    expect(startsOf(sim).length).toBe(1);
    expect(sim.printed.join("\n")).not.toMatch(/owner signature was not given/);
  });

  it("an owner who really does not sign is still reported, after the bounded wait, and nothing is started twice", async () => {
    const { sim, state, run } = setup(["owner-no-sign"]);
    const stop = await run({ until: "s1-testnet" });
    expect(stop.status).toBe("awaiting-owner");
    expect(String(state.stages["s1-testnet"]?.nextSafeAction)).toMatch(/resume/);
    expect(sim.printed.join("\n")).toMatch(/owner signature was not given \(still unsigned after waiting 90 s\)/);
    expect(startsOf(sim).length).toBe(1);
  });

  it("a flow that settled while the controller was paused is recorded as done with NO new approval or payment", async () => {
    const { sim, state, run } = setup(["owner-no-sign"]);
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("awaiting-owner");
    // The flow completes on its own (the owner approves directly, or the signer signs late).
    const flows = (
      sim as unknown as { flows: { id: string; state: string; stage: number; net: number; txs: unknown[] }[] }
    ).flows;
    const f = flows[0];
    if (!f) throw new Error("no flow");
    f.state = "DONE";
    f.stage = 9;
    f.txs = [
      { kind: "attest", hash: `0x${"a1".repeat(32)}`, chainId: 133 },
      { kind: "settlement", hash: `0x${"b2".repeat(32)}`, chainId: 11155111 },
      { kind: "settle", hash: `0x${"c3".repeat(32)}`, chainId: 133 },
    ];
    const boxesBefore = (sim.printed.join("\n").match(/APPROVAL CODE/g) ?? []).length;
    await run({ until: "s1-testnet" });
    expect(state.stages["s1-testnet"]?.status).toBe("done");
    expect(state.stages["s1-testnet"]?.txs.map((t) => t.kind)).toEqual(
      expect.arrayContaining(["clearance", "settlement", "countersigned-settlement"]),
    );
    expect((sim.printed.join("\n").match(/APPROVAL CODE/g) ?? []).length).toBe(boxesBefore);
    expect(startsOf(sim).length).toBe(1);
  });
});

describe("capacity check settles after startup paging (VM, 1 Dec)", () => {
  it("measures again when the only reason is swap-in, and passes once it settles", async () => {
    const { sim, state, run } = setup(["measure-thrash-once"]);
    await run({ until: "measure-idle-testnet" });
    expect(state.stages["measure-idle-testnet"]?.status).toBe("done");
    expect(sim.commands.filter((c) => /ops-measure.sh --label idle/.test(c)).length).toBe(2);
  });
});

describe("hidden key prompt in a real terminal (VM incidents 1 Dec)", () => {
  const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
  const sock = `tp-prompt-${process.pid}`;
  const fixture = resolve(import.meta.dirname, "fixtures", "prompt-secret.ts");
  const root = resolve(import.meta.dirname, "..", "..");
  const KEY = "AQ.Ab8RN6KxTestOnlySyntheticKey_0123456789-abcdefg"; // synthetic
  const tm = (...a: string[]) => spawnSync("tmux", ["-L", sock, ...a]);
  const start = (timeoutMs: number, extra = "") =>
    tm(
      "new-session",
      "-d",
      "-x",
      "140",
      "-y",
      "20",
      "-s",
      "p",
      `cd ${root} && node --import tsx ${fixture} ${timeoutMs} ${extra}; sleep 20`,
    );
  const pane = () => tm("capture-pane", "-p", "-t", "p", "-S", "-50").stdout.toString();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const until = async (cond: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end && !cond(); ) await wait(200);
  };
  const send = (t: string) => tm("send-keys", "-t", "p", "-l", t);
  const enter = () => tm("send-keys", "-t", "p", "Enter");
  afterEach(() => {
    tm("kill-server");
  });
  const ESC = "\u001b";
  const ok = `RESULT raw=${KEY.length} len=${KEY.length} problem=none`;
  const shapes: [string, () => Promise<void>, string][] = [
    [
      "plain paste then Enter",
      async () => {
        send(KEY);
        enter();
      },
      ok,
    ],
    [
      "bracketed paste in one chunk",
      async () => {
        send(`${ESC}[200~${KEY}${ESC}[201~`);
        enter();
      },
      ok,
    ],
    [
      "bracketed paste with the markers and the key split across chunks",
      async () => {
        send(ESC);
        await wait(300);
        send("[200~");
        await wait(300);
        send(KEY.slice(0, 25));
        await wait(300);
        send(KEY.slice(25));
        await wait(300);
        send(`${ESC}[2`);
        await wait(300);
        send("01~");
        enter();
      },
      ok,
    ],
    [
      "CRLF paste (browser terminal)",
      async () => {
        send(`${KEY}\r\n`);
      },
      ok,
    ],
    [
      "bracketed paste that ends in a newline submits by itself",
      async () => {
        send(`${ESC}[200~${KEY}\n${ESC}[201~`);
      },
      ok,
    ],
    [
      "wrapped in quotes and LLM_API_KEY=",
      async () => {
        send(` "LLM_API_KEY=${KEY}" `);
        enter();
      },
      ok.replace(`raw=${KEY.length}`, `raw=${KEY.length + 14}`),
    ],
    [
      "backspace edits",
      async () => {
        send(`${KEY}ZZ`);
        tm("send-keys", "-t", "p", "BSpace", "BSpace", "Enter");
      },
      ok,
    ],
    [
      "a cursor key in the middle is ignored",
      async () => {
        send(KEY.slice(0, 10));
        tm("send-keys", "-t", "p", "Left");
        send(KEY.slice(10));
        enter();
      },
      ok,
    ],
  ];
  for (const [name, act, expected] of shapes)
    it.skipIf(!hasTmux)(
      `${name}: exact length, no escape characters, key never on screen`,
      async () => {
        start(600_000, "leak");
        await until(() => pane().includes("Gemini API key (input hidden"), 30_000);
        expect(pane()).toContain("Gemini API key (input hidden");
        await act();
        await until(() => pane().includes("LEAK "), 30_000);
        const out = pane();
        expect(out).toContain(expected);
        expect(out).toContain('brackets":0,"controls":0');
        expect(out).toContain("LEAK none"); // no stray input answered the next prompt
        expect(out).not.toContain("Ab8RN6");
      },
      40_000,
    );

  it.skipIf(!hasTmux)(
    "Ctrl-C skips",
    async () => {
      start(600_000);
      await until(() => pane().includes("Gemini API key (input hidden"), 30_000);
      send(KEY);
      tm("send-keys", "-t", "p", "C-c");
      await until(() => pane().includes("RESULT"), 30_000);
      expect(pane()).toContain("RESULT null");
    },
    30_000,
  );

  it.skipIf(!hasTmux)(
    "gives up after its timeout instead of blocking forever",
    async () => {
      start(1500);
      await wait(6000);
      expect(pane()).toContain("RESULT null");
    },
    30_000,
  );
});
