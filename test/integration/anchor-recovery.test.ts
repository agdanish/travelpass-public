import { approvalsHash } from "@travelpass/core";
import type { FlowData } from "@travelpass/node";
import { type Hex, TransactionReceiptNotFoundError } from "viem";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSandbox } from "./harness";

/** Settlement-anchor recovery (services/node/src/anchor-recovery.ts). Local anvil + mock HSP only. */
let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(18731);
}, 120_000);
beforeEach(() => {
  // Repeated S1 runs would otherwise trip the structuring guard; same reset as the security suite.
  sb.rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await sb?.stop();
});

type Result = {
  status: string;
  recovery: string;
  detail: string;
  wroteLedger: boolean;
  plan?: { recordId: Hex; settlementTxHash: Hex; tokenTotalRaw: string; authorizationNonce: Hex; approvalsHash: Hex };
  settleTxHash?: Hex;
};
const recover = async (flowId: string, body: Record<string, unknown> = {}) => {
  // Execution echoes the dry run's planHash (as the CLI does) unless a test sets it explicitly.
  if (body.execute === true && !("confirmPlanHash" in body)) {
    const dry = await fetch(`${sb.baseUrl}/api/flows/${flowId}/recover-anchor`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fromBlock: "0" }),
    });
    const plan = (await dry.json()) as { planHash?: string };
    if (plan.planHash) body = { ...body, confirmPlanHash: plan.planHash };
  }
  const r = await fetch(`${sb.baseUrl}/api/flows/${flowId}/recover-anchor`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fromBlock: "0", ...body }),
  });
  return { http: r.status, ...((await r.json()) as Result) };
};
const flowData = (flowId: string) => sb.rt.store.getFlow(flowId)?.data as FlowData;
/** Runs S1 with the anchor write failing BEFORE it reaches the ledger (payment confirmed, record still Cleared). */
async function paidButUnanchored() {
  const institution = sb.services.nodes["HANGANG-KR"];
  const settle = vi.spyOn(institution, "settle").mockRejectedValueOnce(new Error("ledger unavailable before write"));
  const submit = vi.spyOn(sb.rt.hsp, "submitPayment");
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  expect(sb.rt.store.getFlow(flowId)?.state).toBe("FAILED");
  const f = flowData(flowId);
  expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Cleared");
  return { flowId, f, settle, submit };
}

describe("settlement-anchor recovery: dry run by default, owner-confirmed, never pays again", () => {
  it("dry run plans the exact anchor; execution needs the record id; the anchor is written once and is idempotent", async () => {
    const { flowId, f, settle, submit } = await paidButUnanchored();
    const dry = await recover(flowId);
    expect(dry.http).toBe(200);
    expect(dry.status).toBe("dry-run");
    expect(dry.wroteLedger).toBe(false);
    expect(dry.plan).toMatchObject({
      recordId: f.recordId,
      settlementTxHash: f.verification?.txHash,
      tokenTotalRaw: f.publicPreparation?.tokenTotalRaw,
      authorizationNonce: String(f.publicPreparation?.eip712.message.nonce),
      approvalsHash: approvalsHash(f.approvals),
    });
    expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Cleared");
    // Execution without (or with the wrong) typed-back record id is refused and writes nothing.
    expect((await recover(flowId, { execute: true })).http).toBe(409);
    expect((await recover(flowId, { execute: true, confirmRecordId: `0x${"00".repeat(32)}` })).status).toBe("refused");
    // A plan hash that does not match the current dry run (a different reviewed plan) is refused too.
    expect(
      (await recover(flowId, { execute: true, confirmRecordId: f.recordId, confirmPlanHash: `0x${"11".repeat(32)}` }))
        .status,
    ).toBe("refused");
    expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Cleared");

    const done = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(done.status, done.detail).toBe("anchored");
    expect(done.wroteLedger).toBe(true);
    const record = await sb.rt.ledger.ledger.getRecord(f.recordId);
    expect(record.status).toBe("Settled");
    expect(record.settlementTxHash.toLowerCase()).toBe(f.verification?.txHash?.toLowerCase());
    expect(record.tokenTotalRaw).toBe(BigInt(f.publicPreparation?.tokenTotalRaw ?? "0"));
    expect(record.approvalsHash).toBe(approvalsHash(f.approvals));
    expect(await sb.rt.ledger.ledger.settledAuthorization(dry.plan!.authorizationNonce)).toBe(true);
    expect(flowData(flowId).anchorRecovery?.mode).toBe("written");
    expect(flowData(flowId).settlementCountersign?.authorizationNonce).toBe(dry.plan!.authorizationNonce);

    // Idempotent: a second execution and a dry run both report already-anchored without any write.
    expect((await recover(flowId, { execute: true, confirmRecordId: f.recordId })).status).toBe("already-anchored");
    expect((await recover(flowId)).status).toBe("already-anchored");
    expect(settle).toHaveBeenCalledTimes(2); // the failed flow attempt + exactly one recovery write
    expect(submit).toHaveBeenCalledTimes(1); // the payment was never resubmitted
    const reconcile = (await (await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`)).json()) as {
      recovery: string;
    };
    expect(reconcile.recovery).toBe("anchor-confirmed");
  });

  it("concurrent executions produce exactly one ledger write", async () => {
    const { flowId, f, settle } = await paidButUnanchored();
    const results = await Promise.all(
      [0, 1, 2].map(() => recover(flowId, { execute: true, confirmRecordId: f.recordId })),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === "anchored")).toHaveLength(1);
    expect(statuses.every((s) => ["anchored", "in-progress", "already-anchored", "refused"].includes(s))).toBe(true);
    expect(results.filter((r) => r.wroteLedger)).toHaveLength(1);
    expect(settle).toHaveBeenCalledTimes(2);
    expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Settled");
  });

  it("a lost settle() response during recovery is resolved from the ledger, not by a second write", async () => {
    const { flowId, f } = await paidButUnanchored();
    const institution = sb.services.nodes["HANGANG-KR"];
    const real = institution.settle.bind(institution);
    vi.restoreAllMocks();
    const settle = vi.spyOn(institution, "settle").mockImplementation(async (...args) => {
      await real(...args);
      throw new Error("settle response lost");
    });
    const r = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(r.status, r.detail).toBe("anchored");
    expect(r.wroteLedger).toBe(false);
    expect(flowData(flowId).anchorRecovery?.mode).toBe("confirmed-after-lost-response");
    expect(settle).toHaveBeenCalledTimes(1);
    expect((await recover(flowId, { execute: true, confirmRecordId: f.recordId })).status).toBe("already-anchored");
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("crash recovery: a live claim blocks a second writer; an expired claim is taken over", async () => {
    const { flowId, f } = await paidButUnanchored();
    const now = sb.rt.now().getTime();
    expect(sb.rt.store.claimAnchorRecovery(f.recordId, "crashed-run", now, 60_000)).toBe(now);
    const blocked = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(blocked.http).toBe(423);
    expect(blocked.status).toBe("in-progress");
    expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Cleared");
    // Simulate the crashed claimant's lease having expired.
    sb.rt.store.db
      .prepare("UPDATE anchor_recoveries SET started_ms = ? WHERE record_id = ?")
      .run(now - 30 * 60_000, f.recordId.toLowerCase());
    const taken = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(taken.status, taken.detail).toBe("anchored");
    expect(sb.rt.store.anchorRecovery(f.recordId)?.status).toBe("anchored");
  });

  it("a forged receipt (another transaction's hash) is refused before any countersignature or write", async () => {
    const victim = await paidButUnanchored();
    const other = await paidButUnanchored();
    const countersign = vi.spyOn(sb.services.nodes["HARBOUR-HK"], "countersignSettlement");
    const row = sb.rt.store.getFlow(victim.flowId)!;
    const data = row.data as FlowData;
    const forged = other.f.verification!.txHash!;
    data.verification = { ...data.verification!, txHash: forged };
    if (data.payment) data.payment = { ...data.payment, txHash: forged };
    sb.rt.store.upsertFlow({ ...row, data });
    const r = await recover(victim.flowId, { execute: true, confirmRecordId: victim.f.recordId });
    expect(r.status).toBe("refused");
    expect(r.wroteLedger).toBe(false);
    expect(countersign).not.toHaveBeenCalled();
    expect((await sb.rt.ledger.ledger.getRecord(victim.f.recordId)).status).toBe("Cleared");
  });

  it("refuses when the receiving institution does not countersign, then succeeds on a later retry", async () => {
    const { flowId, f } = await paidButUnanchored();
    const beneficiary = sb.services.nodes["HARBOUR-HK"];
    vi.spyOn(beneficiary, "countersignSettlement").mockRejectedValueOnce(
      new Error("settlement does not match this institution's authorized payment"),
    );
    const refused = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(refused.status).toBe("refused");
    expect(refused.detail).toContain("does not match");
    expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Cleared");
    expect(sb.rt.store.anchorRecovery(f.recordId)?.status).toBe("failed");
    const retried = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(retried.status, retried.detail).toBe("anchored");
  });

  it("refuses non-recoverable states: an unpaid flow and a modified preparation", async () => {
    // Settled normally: already anchored, nothing to do.
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("DONE");
    expect((await recover(flowId, { execute: true, confirmRecordId: flowData(flowId).recordId })).status).toBe(
      "already-anchored",
    );
    // A refused scenario never paid: no recovery.
    const refusedFlow = sb.services.runner.start("S3");
    await sb.services.runner.done(refusedFlow.flowId);
    expect((await recover(refusedFlow.flowId)).http).toBe(409);
    // Tampered persisted preparation: diagnosis refuses, so recovery refuses.
    const { flowId: tampered, f } = await paidButUnanchored();
    const row = sb.rt.store.getFlow(tampered)!;
    const data = row.data as FlowData;
    data.publicPreparation!.tokenTotalRaw = "1";
    sb.rt.store.upsertFlow({ ...row, data });
    expect((await recover(tampered, { execute: true, confirmRecordId: f.recordId })).http).toBe(409);
    expect((await sb.rt.ledger.ledger.getRecord(f.recordId)).status).toBe("Cleared");
  });

  it("refuses to execute while the flow is still running in this process (no race with its own settle path)", async () => {
    let hold = true;
    const query = sb.rt.hsp.queryPayment.bind(sb.rt.hsp);
    vi.spyOn(sb.rt.hsp, "queryPayment").mockImplementation(async (i) => {
      const s = await query(i);
      return hold ? { ...s, status: "payment-processing" } : s;
    });
    const { flowId } = sb.services.runner.start("S1");
    let recordId = "";
    let ready = false;
    for (let i = 0; i < 200 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const r = await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`);
      if (r.status === 200) ready = ((await r.json()) as { recovery: string }).recovery === "anchor-missing";
      recordId = flowData(flowId)?.recordId ?? "";
    }
    expect(ready).toBe(true);
    expect(sb.services.runner.isRunning(flowId)).toBe(true);
    const r = await recover(flowId, { execute: true, confirmRecordId: recordId });
    expect(r.status).toBe("refused");
    expect(r.detail).toContain("still executing");
    hold = false;
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("DONE");
    expect((await sb.rt.ledger.ledger.getRecord(recordId as Hex)).status).toBe("Settled");
  });

  it("an uncertain settle() keeps the claim held: no second blind write until the lease expires", async () => {
    const { flowId, f } = await paidButUnanchored();
    vi.restoreAllMocks();
    const institution = sb.services.nodes["HANGANG-KR"];
    const settle = vi
      .spyOn(institution, "settle")
      .mockRejectedValueOnce(new Error("timeout; transaction may be pending"));
    const first = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(first.status).toBe("refused");
    expect(first.detail).toContain("uncertain");
    expect(sb.rt.store.anchorRecovery(f.recordId)?.status).toBe("in-progress");
    const retry = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
    expect(retry.http).toBe(423);
    expect(settle).toHaveBeenCalledTimes(1);
    // After the lease (simulated), a fresh dry run and execution complete it.
    sb.rt.store.db
      .prepare("UPDATE anchor_recoveries SET started_ms = ? WHERE record_id = ?")
      .run(sb.rt.now().getTime() - 60 * 60_000, f.recordId.toLowerCase());
    expect((await recover(flowId, { execute: true, confirmRecordId: f.recordId })).status).toBe("anchored");
  });

  it("a pruned-history primary (null receipts) is recovered through a receipts-root-bound fallback; no second payment", async () => {
    const { flowId, f, submit } = await paidButUnanchored();
    vi.restoreAllMocks();
    const anvilPub = sb.rt.settlement.pub;
    // Same chain and headers, but every receipt request answers null, as the pruned public backends did for S1.
    const pruned = new Proxy(anvilPub, {
      get(target, prop, receiver) {
        if (prop === "getTransactionReceipt")
          return async ({ hash }: { hash: Hex }) => {
            throw new TransactionReceiptNotFoundError({ hash });
          };
        if (prop === "request")
          return async (args: { method: string }) => {
            if (args.method === "eth_getBlockReceipts") return null;
            return target.request(args as never);
          };
        return Reflect.get(target, prop, receiver);
      },
    });
    const original = sb.rt.settlement.sources;
    sb.rt.settlement.sources = [
      { label: "primary", pub: pruned },
      { label: "fallback-1", pub: anvilPub },
    ];
    try {
      const reconcile = (await (await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`)).json()) as {
        recovery: string;
        check: { ok: boolean; receiptSource?: string; receiptBinding?: string };
      };
      expect(reconcile.recovery).toBe("anchor-missing");
      expect(reconcile.check.ok).toBe(true);
      expect([reconcile.check.receiptSource, reconcile.check.receiptBinding]).toEqual([
        "fallback-1",
        "cross-source-receipts-root",
      ]);
      const done = await recover(flowId, { execute: true, confirmRecordId: f.recordId });
      expect(done.status, done.detail).toBe("anchored");
      expect(submit).toHaveBeenCalledTimes(1);
      // With the fallback removed, the same evidence is classified as unavailable, never as bad logs or a payment.
      sb.rt.settlement.sources = [{ label: "primary", pub: pruned }];
      const unavailable = (await (await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`)).json()) as {
        check: { ok: boolean; evidence: string };
      };
      expect(unavailable.check.ok).toBe(false);
      expect(unavailable.check.evidence).toBe("receipt-unavailable");
      // Cross-source policy (F4; the default on every chain except anvil): two RPCs of one operator never corroborate.
      const reconcileCheck = async () =>
        (
          (await (await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`)).json()) as {
            check: { ok: boolean; evidence: string; receiptSource?: string; receiptBinding?: string };
          }
        ).check;
      sb.rt.settlement.corroboration = "cross-source";
      sb.rt.settlement.sources = [
        { label: "primary", pub: pruned, operator: "local" },
        { label: "fallback-1", pub: anvilPub, operator: "local" },
      ];
      const sameOperator = await reconcileCheck();
      expect([sameOperator.ok, sameOperator.evidence]).toEqual([false, "insufficient-corroboration"]);
      // Genuine recovery: the fallback's receipt is bound to the header of an independent operator.
      sb.rt.settlement.sources = [
        { label: "primary", pub: pruned, operator: "operator-a" },
        { label: "fallback-1", pub: anvilPub, operator: "operator-b" },
      ];
      const independent = await reconcileCheck();
      expect([independent.ok, independent.receiptSource, independent.receiptBinding]).toEqual([
        true,
        "fallback-1",
        "cross-source-receipts-root",
      ]);
      expect(submit).toHaveBeenCalledTimes(1);
    } finally {
      sb.rt.settlement.sources = original;
      delete sb.rt.settlement.corroboration;
    }
  });
});
