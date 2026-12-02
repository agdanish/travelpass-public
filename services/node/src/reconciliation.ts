import { approvalsHash, canonicalHash, paymentRefFor, sameAddress } from "@travelpass/core";
import { verifySettlement } from "@travelpass/hsp";
import type { Hex } from "viem";
import type { FlowData } from "./flow";
import type { Runtime } from "./runtime";

/** Recovery observes the existing authorization only. Never signs, creates an order, resubmits or rewrites ledger state. */
export async function reconcileFlow(rt: Runtime, flowId: string, fromBlock?: bigint) {
  const row = rt.store.getFlow(flowId);
  const f = row?.data as FlowData | undefined;
  if (!f?.publicPreparation || !f.prepared || !f.authorization || !f.order)
    throw new Error("No persisted v2 payment preparation and order");
  const p = f.publicPreparation;
  if (
    canonicalHash(p) !== f.authorization.binding ||
    !sameAddress(p.payer, rt.address("agentProcurement")) ||
    !sameAddress(String(p.eip712.domain.verifyingContract), rt.settlement.token.address) ||
    !sameAddress(p.payTo, f.order.payTo) ||
    !sameAddress(String(p.eip712.message.from), p.payer) ||
    !sameAddress(String(p.eip712.message.to), p.payTo) ||
    String(p.eip712.message.value) !== p.tokenTotalRaw ||
    p.tokenTotalRaw !== f.prepared.tokenTotalRaw ||
    String(p.eip712.message.nonce).toLowerCase() !== f.prepared.nonce.toLowerCase() ||
    f.order.chainId !== rt.settlement.chainId ||
    !sameAddress(f.order.token, rt.settlement.token.address)
  )
    throw new Error("Persisted authorization or exact payment binding does not match");
  const check = await verifySettlement({
    pub: rt.settlement.pub,
    sources: rt.settlement.sources,
    expectedChainId: rt.settlement.chainId,
    ...(rt.settlement.corroboration ? { corroboration: rt.settlement.corroboration } : {}),
    token: rt.settlement.token.address,
    payer: p.payer,
    payTo: p.payTo,
    value: BigInt(p.tokenTotalRaw),
    nonce: String(p.eip712.message.nonce) as Hex,
    txHash: f.verification?.txHash ?? f.payment?.txHash ?? null,
    ...(fromBlock === undefined ? {} : { fromBlock }),
  });
  const record = await rt.ledger.ledger.getRecord(f.recordId);
  const recordMatches =
    sameAddress(record.originatorAgent, p.payer) &&
    sameAddress(record.beneficiaryAgent, p.payTo) &&
    sameAddress(record.asset, rt.settlement.token.address) &&
    record.settlementChainId === BigInt(rt.settlement.chainId) &&
    record.paymentRef === paymentRefFor(f.order.paymentRequestId);
  const matchingAnchor =
    check.ok &&
    !!check.txHash &&
    record.status === "Settled" &&
    record.settlementTxHash.toLowerCase() === check.txHash.toLowerCase() &&
    record.tokenTotalRaw === BigInt(p.tokenTotalRaw) &&
    record.approvalsHash === approvalsHash(f.approvals);
  const recovery = !recordMatches
    ? "ledger-mismatch"
    : !check.ok
      ? "payment-unresolved"
      : record.status === "Cleared"
        ? "anchor-missing"
        : matchingAnchor
          ? "anchor-confirmed"
          : "ledger-conflict";
  return {
    flowId,
    originalState: row?.state,
    observedAt: rt.now().toISOString(),
    check,
    ledger: { status: record.status, recordMatches, matchingAnchor },
    recovery,
    budgetReservation: rt.store.reservation(flowId)?.status ?? "unavailable",
    action: check.ok
      ? recovery === "anchor-missing"
        ? "Payment exists but its ledger anchor is missing. Owner must inspect and authorize recovery; do not pay again."
        : recovery === "anchor-confirmed"
          ? "Payment and its exact ledger anchor are present. Reconcile delivery with the owner; do not pay again."
          : "Payment exists but ledger evidence conflicts. Escalate to the owner; do not pay again."
      : "Unresolved. Keep signed capacity reserved; do not create a replacement payment.",
    scanScope:
      fromBlock === undefined ? "latest 2000 blocks when transaction hash unavailable" : `from block ${fromBlock}`,
  };
}
