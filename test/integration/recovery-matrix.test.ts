import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvVars, sandboxKeySet } from "@travelpass/config";
import { verifyProofBundle } from "@travelpass/core";
import { agentUrl, ensureAnvilDeployment, type FlowData, Store, startNode } from "@travelpass/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";
import { freeLocalPort, startAnvil, startSandbox } from "./harness";

/**
 * Directive §10 cross-chain failure-recovery matrix (docs/release/RECOVERY.md). Local anvil + mock HSP only.
 * Every case ends with no duplicate payment; recovered anchors are written only through the owner-gated command.
 */
type Recovery = { status: string; recovery?: string; wroteLedger?: boolean; detail?: string };
const post = async (base: string, flowId: string, body: Record<string, unknown>) => {
  if (body.execute === true && !("confirmPlanHash" in body)) {
    const dry = await fetch(`${base}/api/flows/${flowId}/recover-anchor`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fromBlock: "0" }),
      signal: AbortSignal.timeout(30_000),
    });
    const plan = (await dry.json()) as { planHash?: string };
    if (plan.planHash) body = { ...body, confirmPlanHash: plan.planHash };
  }
  const r = await fetch(`${base}/api/flows/${flowId}/recover-anchor`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fromBlock: "0", ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  return { http: r.status, ...((await r.json()) as Recovery) };
};

describe("recovery matrix on one sandbox", () => {
  let sb: Awaited<ReturnType<typeof startSandbox>>;
  beforeAll(async () => {
    sb = await startSandbox(18751);
  }, 120_000);
  beforeEach(() => sb.rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;"));
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await sb?.stop();
  });
  const run = async () => {
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    return { flowId, row: sb.rt.store.getFlow(flowId)!, data: sb.rt.store.getFlow(flowId)!.data as FlowData };
  };

  it("RPC unavailable: diagnosis and recovery refuse without writing; recovery succeeds once the RPC returns", async () => {
    vi.spyOn(sb.services.nodes["HANGANG-KR"], "settle").mockRejectedValueOnce(new Error("ledger unavailable"));
    const { flowId, data } = await run();
    expect((await sb.rt.ledger.ledger.getRecord(data.recordId)).status).toBe("Cleared");
    const outage = vi.spyOn(sb.rt.settlement.pub, "readContract").mockRejectedValue(new Error("RPC unavailable"));
    expect((await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`)).status).toBe(409);
    expect((await post(sb.baseUrl, flowId, { execute: true, confirmRecordId: data.recordId })).http).toBe(409);
    outage.mockRestore();
    expect((await sb.rt.ledger.ledger.getRecord(data.recordId)).status).toBe("Cleared");
    const r = await post(sb.baseUrl, flowId, { execute: true, confirmRecordId: data.recordId });
    expect(r.status, r.detail).toBe("anchored");
  });

  it("gateway reports payment-failed but the exact payment is on-chain: the clearance is kept and recovered, not voided", async () => {
    const query = sb.rt.hsp.queryPayment.bind(sb.rt.hsp);
    vi.spyOn(sb.rt.hsp, "queryPayment").mockImplementation(async (i) => {
      const s = await query(i);
      return s.status === "payment-safe"
        ? { ...s, status: "payment-failed", statusReason: "gateway status regressed" }
        : s;
    });
    const submit = vi.spyOn(sb.rt.hsp, "submitPayment");
    const { flowId, row, data } = await run();
    expect(row.state).toBe("FAILED");
    expect(row.reason).toBe("HSP_STATUS_CONFLICT");
    expect(data.verification?.ok).toBe(true);
    expect((await sb.rt.ledger.ledger.getRecord(data.recordId)).status).toBe("Cleared");
    vi.restoreAllMocks();
    const r = await post(sb.baseUrl, flowId, { execute: true, confirmRecordId: data.recordId });
    expect(r.status, r.detail).toBe("anchored");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("a payment confirmation delivered more than once is idempotent: same artifact, no new payment or record", async () => {
    const { data, row } = await run();
    expect(row.state, data.error).toBe("DONE");
    const order = data.order!;
    const records = await sb.rt.ledger.ledger.recordCount();
    const submit = vi.spyOn(sb.rt.hsp, "submitPayment");
    const deliver = () =>
      sb.rt.a2a.send(agentUrl(sb.rt.baseUrl, data.vendors[0]!), {
        taskId: order.taskId,
        metadata: {
          "x402.payment.status": "payment-submitted",
          "hsp.payment": { flowId: order.flowId, paymentRequestId: order.paymentRequestId },
          "travelpass.recordId": data.recordId,
        },
      });
    // The completed A2A task is terminal: a repeated confirmation cannot re-open or re-fulfil it.
    for (let i = 0; i < 2; i++) await expect(deliver()).rejects.toThrow(/terminal state/);
    expect(await sb.rt.ledger.ledger.recordCount()).toBe(records);
    expect(submit).not.toHaveBeenCalled();
  });

  it("proof generation failing after settlement leaves the payment settled; a later export succeeds and verifies", async () => {
    const { flowId, row } = await run();
    expect(row.state).toBe("DONE");
    vi.spyOn(sb.services.nodes["HANGANG-KR"], "sessionFor").mockRejectedValueOnce(new Error("store busy"));
    expect((await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`)).status).toBe(409);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("DONE");
    const retry = await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`);
    expect(retry.status).toBe(200);
    expect((await verifyProofBundle(await retry.json())).ok).toBe(true);
  });
});

describe("application crash immediately after submission, then restart on the same durable store", () => {
  it("the restarted coordinator reconciles the confirmed payment and recovers its anchor without paying again", async () => {
    // Every wait below is bounded by one deadline, and the stage trail is part of any failure message.
    const t0 = Date.now();
    const trail: string[] = [];
    const stage = (name: string) => {
      trail.push(`${Date.now() - t0}ms ${name}`);
      if (process.env.TP_TRACE) console.error(`[crash-test] ${trail.at(-1)}`);
    };
    const deadline = t0 + 120_000;
    const bounded = <T>(p: Promise<T>, what: string) =>
      Promise.race([
        p,
        new Promise<T>((_, reject) =>
          setTimeout(
            () => reject(new Error(`timed out at ${what}; trail: ${trail.join(" | ")}`)),
            Math.max(1, deadline - Date.now()),
          ),
        ),
      ]);
    const anvil = await bounded(freeLocalPort().then(startAnvil), "anvil");
    stage("anvil");
    const root = mkdtempSync(join(tmpdir(), "travelpass-crash-"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "");
    const keys = sandboxKeySet();
    const deployment = await bounded(
      ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl: "http://localhost:4000", root }),
      "deploy",
    );
    const env = parseEnvVars({ HSP_MODE: "mock", APPROVAL_MODE: "auto", LEDGER_NETWORK: "anvil" });
    const dbFile = join(root, "coordinator.db");
    const common = {
      env,
      keys,
      deployment,
      port: 0,
      host: "127.0.0.1",
      ledgerRpcUrl: anvil.url,
      hsp: {
        mode: "mock" as const,
        options: { progression: { verifiedMs: 40, processingMs: 80, includedMs: 120, safeMs: 250 } },
      },
      settlement: { chainId: 31337, rpcUrl: anvil.url },
      approvalMode: "auto" as const,
      pollMs: 100,
    };
    stage("deployed");
    const first = await bounded(startNode({ ...common, store: new Store(dbFile) }), "first node");
    stage("first started");
    let submitted = 0;
    const realSubmit = first.rt.hsp.submitPayment.bind(first.rt.hsp);
    first.rt.hsp.submitPayment = async (i) => {
      await realSubmit(i);
      submitted++;
      return new Promise(() => undefined); // the process "dies" here: nothing after submission runs
    };
    const { flowId } = first.services.runner.start("S1");
    while (submitted === 0 && Date.now() < deadline - 60_000) await new Promise((r) => setTimeout(r, 50));
    stage(`submitted=${submitted}`);
    expect(submitted, trail.join(" | ")).toBe(1);
    // Abrupt stop: no flow completion and no cleanup (open connections are dropped).
    first.server.close();
    first.server.closeAllConnections();
    const second = await bounded(startNode({ ...common, store: new Store(dbFile) }), "second node");
    stage("second started");
    try {
      const persisted = second.rt.store.getFlow(flowId)!;
      expect(["DONE", "FAILED", "VOIDED", "REFUSED"]).not.toContain(persisted.state);
      const data = persisted.data as FlowData;
      let recovery = "";
      while (recovery !== "anchor-missing" && Date.now() < deadline - 20_000) {
        const r = await bounded(
          fetch(`${second.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`, { signal: AbortSignal.timeout(10_000) }),
          `reconcile (last ${recovery || "none"})`,
        ).catch(() => null);
        if (r?.status === 200) recovery = ((await r.json()) as { recovery: string }).recovery;
        if (recovery !== "anchor-missing") await new Promise((res) => setTimeout(res, 100));
      }
      stage(`reconciled ${recovery}`);
      expect(recovery, trail.join(" | ")).toBe("anchor-missing");
      const dry = await bounded(post(second.baseUrl, flowId, {}), "dry run");
      expect(dry.status).toBe("dry-run");
      const done = await bounded(
        post(second.baseUrl, flowId, { execute: true, confirmRecordId: data.recordId }),
        "recovery",
      );
      stage(`recovered ${done.status}`);
      expect(done.status, `${done.detail} | ${trail.join(" | ")}`).toBe("anchored");
      expect((await second.rt.ledger.ledger.getRecord(data.recordId)).status).toBe("Settled");
      expect(submitted).toBe(1);
    } finally {
      second.server.closeAllConnections();
      await Promise.race([second.close(), new Promise((r) => setTimeout(r, 5_000))]);
      anvil.stop();
    }
  }, 180_000);
});

describe("institution service restart during approval (separate processes)", () => {
  let iso: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    await iso?.stop();
    iso = undefined;
  });
  it("a receiving institution that restarts while the payer approves keeps its durable state and the flow completes", async () => {
    iso = await startIsolatedSandbox();
    const current = iso;
    const request = current.rt.approvals.request.bind(current.rt.approvals);
    let restarted = false;
    vi.spyOn(current.rt.approvals, "request").mockImplementation(async (flowId, state, kind, shown) => {
      const approval = await request(flowId, state, kind, shown);
      if (kind === "pre-sign" && !restarted) {
        await current.restartInstitution("HARBOUR-HK");
        restarted = true;
      }
      return approval;
    });
    const { flowId } = current.services.runner.start("S1");
    await current.services.runner.done(flowId);
    const row = current.rt.store.getFlow(flowId)!;
    expect(restarted).toBe(true);
    expect(row.state, (row.data as FlowData).error).toBe("DONE");
  }, 180_000);
  it("an institution that is down when its consent is needed stops the flow before any signature", async () => {
    iso = await startIsolatedSandbox();
    const current = iso;
    const request = current.rt.approvals.request.bind(current.rt.approvals);
    vi.spyOn(current.rt.approvals, "request").mockImplementation(async (flowId, state, kind, shown) => {
      const approval = await request(flowId, state, kind, shown);
      if (kind === "pre-sign") await current.stopInstitution("HARBOUR-HK");
      return approval;
    });
    const { flowId } = current.services.runner.start("S1");
    await current.services.runner.done(flowId);
    const row = current.rt.store.getFlow(flowId)!;
    expect(["VOIDED", "FAILED"]).toContain(row.state);
    expect(current.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
    expect(current.rt.store.hspCalls(flowId).map((c) => c.tool)).not.toContain("submit_payment");
  }, 180_000);
});
