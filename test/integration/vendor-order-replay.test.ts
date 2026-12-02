import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Reply } from "@travelpass/a2a";
import { type Envelope, paymentRefFor, recordIdFor, sealJson } from "@travelpass/core";
import {
  ComplianceNode,
  type Draft,
  INSTITUTIONS,
  originatorPart,
  PRINCIPALS,
  type SignedVendorOrder,
  Store,
} from "@travelpass/node";
import type { Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { institutionContext } from "../../services/node/src/institution-context";
import { freeLocalPort, startSandbox } from "./harness";

/**
 * Durable vendor-order replay tracking at the vendor's institution. A vendor-signed order is noted once, bound to
 * the record of the payer flow it was signed for (`recordIdFor(payerFlowId)`), in the institution's own SQLite store.
 * An institution restart inside the order's validity window must not let the same order be noted again to back a
 * second record; a legitimate retry for the same record is idempotent.
 */
type Sandbox = Awaited<ReturnType<typeof startSandbox>>;
let sb: Sandbox;
let storeFile: string;
type Internals = {
  onRequest(p: { draft: Draft; originatorEnvelope: Envelope }): Promise<Reply>;
  recipients(id: string): Promise<{ kid: string; publicKey: Hex }[]>;
};

beforeAll(async () => {
  storeFile = join(mkdtempSync(join(tmpdir(), "tp-order-replay-")), "harbour.db");
  sb = await startSandbox(await freeLocalPort());
}, 120_000);
afterAll(async () => {
  await sb?.stop();
});

const HARBOUR = INSTITUTIONS["HARBOUR-HK"];
/** A HARBOUR-HK institution process on the durable store file: a fresh instance per (re)start, no in-memory carry-over. */
const harbourProcess = () => {
  const store = new Store(storeFile);
  return { node: new ComplianceNode({ ...institutionContext(sb.rt, HARBOUR), store }, HARBOUR), store };
};
let n = 0;
async function vendorOrder(): Promise<SignedVendorOrder & { flowId: string }> {
  n += 1;
  const flowId = `replay-flow-${n}-${Date.now()}`;
  const signed = await sb.services.vendors.kowloon!.signer.signOrder({
    vendor: "kowloon",
    sku: "ev-battery-q4-2026",
    usd: "0.50",
    payTo: sb.rt.address("agentKowloon"),
    paymentRequestId: `tp-pr-${flowId}`,
    payerFlowId: flowId,
  });
  return { ...signed, flowId };
}
const draftFor = (order: SignedVendorOrder, flowId: string): Draft => ({
  recordId: recordIdFor(flowId),
  paymentRef: paymentRefFor(order.terms.paymentRequestId),
  paymentRequestId: order.terms.paymentRequestId,
  amountUsd6: order.terms.usd6,
  asset: sb.rt.settlement.token.address,
  settlementChainId: sb.rt.settlement.chainId,
  originatorAgent: sb.rt.address("agentProcurement"),
  beneficiaryAgent: sb.rt.address("agentKowloon"),
  originatorInstitution: "HANGANG-KR",
  beneficiaryInstitution: "HARBOUR-HK",
  purpose: "dataset",
});
/** The Travel Rule request as the beneficiary institution receives it (after A2A authentication). */
async function request(node: ComplianceNode, d: Draft) {
  const h = sb.services.nodes["HANGANG-KR"] as unknown as Internals;
  const part = originatorPart({
    principal: PRINCIPALS.MIRAE,
    institution: INSTITUTIONS["HANGANG-KR"],
    agentAddress: d.originatorAgent,
    authority: sb.rt.procurementMandate,
    stepUp: null,
    amountUsd6: BigInt(d.amountUsd6),
    asset: d.asset,
    settlementChainId: d.settlementChainId,
    purpose: d.purpose,
  });
  const originatorEnvelope = sealJson(part, d.recordId, await h.recipients("HARBOUR-HK"));
  const r = await (node as unknown as Internals).onRequest({ draft: d, originatorEnvelope });
  const p = r.metadata?.["travelpass.tr.payload"] as { reasonCode?: string } | undefined;
  return p?.reasonCode ?? String(r.metadata?.["travelpass.tr.phase"]);
}

describe("vendor order replay tracking survives an institution restart", () => {
  it("restart then replay: the same signed order cannot be noted again to back a second record", async () => {
    const o = await vendorOrder();
    const first = harbourProcess();
    await first.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-replay-1");
    expect(await request(first.node, draftFor(o, o.flowId))).toBe("response");
    first.store.db.close();

    // Restart inside the 30-minute validity window: a fresh process on the same durable store.
    const second = harbourProcess();
    // Replay under another HSP order (a second backing): refused.
    await expect(second.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-replay-2")).rejects.toThrow(
      /replay|already noted/,
    );
    // Legitimate retry by the vendor (same order, same record, same HSP flow): idempotent, same result.
    await expect(
      second.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-replay-1"),
    ).resolves.toBeUndefined();
    // The order backs only the record of the flow it was signed for, also after restart.
    expect(await request(second.node, draftFor(o, o.flowId))).toBe("response");
    expect(await request(second.node, draftFor(o, `${o.flowId}-second`))).toBe("TRAVEL_RULE_INVALID");
    second.store.db.close();
  });

  it("an order never backs a record other than its payer flow's, even in one process lifetime", async () => {
    const o = await vendorOrder();
    const p = harbourProcess();
    await p.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-bind");
    expect(await request(p.node, draftFor(o, "some-other-flow"))).toBe("TRAVEL_RULE_INVALID");
    p.store.db.close();
  });

  it("concurrent replay: exactly one backing is recorded; identical retries all return the same result", async () => {
    const o = await vendorOrder();
    const a = harbourProcess();
    const b = harbourProcess(); // a second process on the same store
    const attempts = await Promise.allSettled([
      a.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-c-1"),
      b.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-c-2"),
      a.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-c-3"),
      b.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-c-4"),
    ]);
    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rows = a.store.db
      .prepare("SELECT order_id, record_id FROM vendor_orders WHERE payment_request_id = ?")
      .all(o.terms.paymentRequestId) as { order_id: string; record_id: string }[];
    expect(rows).toEqual([{ order_id: o.terms.orderId.toLowerCase(), record_id: recordIdFor(o.flowId).toLowerCase() }]);

    const o2 = await vendorOrder();
    const same = await Promise.allSettled(
      [a, b, a, b].map((p) => p.node.noteOrder(o2.terms.paymentRequestId, o2.terms, o2.signature, "hsp-same")),
    );
    expect(same.every((r) => r.status === "fulfilled")).toBe(true);
    a.store.db.close();
    b.store.db.close();
  });

  it("altered order data is refused and does not disturb the noted order", async () => {
    const o = await vendorOrder();
    const p = harbourProcess();
    const other = await vendorOrder();
    const altered: [string, Record<string, unknown>][] = [
      ["payer flow (record binding)", { payerFlowId: other.flowId }],
      ["price", { usd: "0.01", usd6: "10000" }],
      ["order id", { orderId: other.terms.orderId }],
      ["expiry", { expiresAt: String(Number(o.terms.expiresAt) + 600) }],
    ];
    for (const [label, change] of altered)
      await expect(
        p.node.noteOrder(o.terms.paymentRequestId, { ...o.terms, ...change }, o.signature, "hsp-alt"),
        label,
      ).rejects.toThrow(/vendor order refused/);
    // Another genuine order for an already-bound payment request is refused (one order per payment request).
    await p.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-alt");
    await expect(p.node.noteOrder(o.terms.paymentRequestId, other.terms, other.signature, "hsp-alt")).rejects.toThrow(
      /vendor order refused/,
    );
    p.store.db.close();
  });

  it("expired: a retry after expiry is refused, and the noted order no longer backs its record", async () => {
    const o = await vendorOrder();
    const p = harbourProcess();
    await p.node.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-exp");
    p.store.db.close();
    const later = new Date((Number(o.terms.expiresAt) + 1) * 1000);
    const store = new Store(storeFile);
    const expired = new ComplianceNode({ ...institutionContext(sb.rt, HARBOUR), store, now: () => later }, HARBOUR);
    await expect(expired.noteOrder(o.terms.paymentRequestId, o.terms, o.signature, "hsp-exp")).rejects.toThrow(
      /vendor order refused/,
    );
    expect(await request(expired, draftFor(o, o.flowId))).toBe("EXPIRED");
    store.db.close();
  });
});
