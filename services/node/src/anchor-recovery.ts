import { assertWriteAllowed } from "@travelpass/config";
import { approvalsHash, canonicalHash } from "@travelpass/core";
import type { Hex } from "viem";
import type { FlowData } from "./flow";
import type { InstitutionService } from "./institution-remote";
import { reconcileFlow } from "./reconciliation";
import type { Runtime } from "./runtime";
import type { InstitutionId } from "./world";

/**
 * Owner-gated settlement-anchor recovery for `anchor-missing`: the exact payment is confirmed on the settlement chain
 * but its HSK ledger record is still Cleared (for example, the settle() response or the process was lost).
 *
 * Never pays, signs a payment, creates an order or resubmits. Dry run by default. Execution needs the record id typed
 * back (`confirmRecordId`), the mainnet guard, a fresh read-only reconciliation, the receiving institution's own
 * independent receipt verification and countersignature, and a single-writer claim. A lost settle() response is
 * resolved by re-reading the ledger, never by a blind second write.
 */
export type AnchorRecoveryStatus = "dry-run" | "anchored" | "already-anchored" | "in-progress" | "refused";
export type AnchorRecoveryResult = {
  flowId: string;
  status: AnchorRecoveryStatus;
  recovery: string;
  detail: string;
  wroteLedger: boolean;
  plan?: {
    recordId: Hex;
    ledgerChainId: number;
    settlementChainId: number;
    settlementTxHash: Hex;
    tokenTotalRaw: string;
    authorizationNonce: Hex;
    approvalsHash: Hex;
    originatorInstitution: InstitutionId;
    beneficiaryInstitution: InstitutionId;
  };
  settleTxHash?: Hex;
  /** Canonical hash of `plan`; execution must echo it back (confirmPlanHash). */
  planHash?: Hex;
};

/** Longer than the worst-case countersign plus ledger write (remote call, receipt waits and retries). */
const LEASE_MS = 15 * 60_000;

export async function recoverAnchor(
  rt: Runtime,
  nodes: Record<InstitutionId, InstitutionService>,
  flowId: string,
  o: {
    execute?: boolean;
    confirmRecordId?: string;
    /** The planHash returned by the dry run: execution binds exactly the reviewed tx, amount, nonce and approvals. */
    confirmPlanHash?: string;
    fromBlock?: bigint;
    leaseMs?: number;
    /** A flow still executing in this process may anchor the record itself; recovery must not race it. */
    isRunning?: (flowId: string) => boolean;
  } = {},
): Promise<AnchorRecoveryResult> {
  const refuse = (recovery: string, detail: string): AnchorRecoveryResult => ({
    flowId,
    status: "refused",
    recovery,
    detail,
    wroteLedger: false,
  });
  // 1. Fresh, read-only diagnosis bound to the persisted exact preparation (throws on any binding mismatch).
  const diag = await reconcileFlow(rt, flowId, o.fromBlock);
  const row = rt.store.getFlow(flowId);
  const f = row?.data as FlowData;
  if (diag.recovery === "anchor-confirmed") {
    rt.store.finishAnchorRecovery(f.recordId, flowId, "anchored", null);
    return {
      flowId,
      status: "already-anchored",
      recovery: diag.recovery,
      detail: "The exact settlement is already anchored; nothing to do.",
      wroteLedger: false,
    };
  }
  if (diag.recovery !== "anchor-missing")
    return refuse(diag.recovery, `Recovery applies only to anchor-missing; ${diag.action}`);
  const txHash = diag.check.txHash as Hex | null;
  if (!diag.check.ok || !txHash) return refuse("payment-unresolved", "Exact payment receipt not established");
  const record = await rt.ledger.ledger.getRecord(f.recordId);
  const originator = record.originatorInstitution as InstitutionId;
  const beneficiary = record.beneficiaryInstitution as InstitutionId;
  if (!nodes[originator] || !nodes[beneficiary]) return refuse("ledger-mismatch", "Unknown record institutions");
  const p = f.publicPreparation as NonNullable<FlowData["publicPreparation"]>;
  const nonce = String(p.eip712.message.nonce) as Hex;
  // 2. One authorization settles at most one record: refuse if this nonce already anchored anything.
  if (
    (await rt.ledger.ledger.capabilities()).countersignedSettlement &&
    (await rt.ledger.ledger.settledAuthorization(nonce))
  )
    return refuse("ledger-conflict", "This authorization nonce already settled another record");
  const plan = {
    recordId: f.recordId,
    ledgerChainId: rt.ledger.chainId,
    settlementChainId: rt.settlement.chainId,
    settlementTxHash: txHash,
    tokenTotalRaw: p.tokenTotalRaw,
    authorizationNonce: nonce,
    approvalsHash: approvalsHash(f.approvals),
    originatorInstitution: originator,
    beneficiaryInstitution: beneficiary,
  };
  const planHash = canonicalHash(plan);

  if (!o.execute)
    return {
      flowId,
      status: "dry-run",
      recovery: diag.recovery,
      detail:
        "Dry run. Execution asks the receiving institution to verify the receipt and countersign, then writes one settle() on the HSK ledger. Re-run with execute, confirmRecordId and confirmPlanHash to proceed.",
      wroteLedger: false,
      plan,
      planHash,
    };
  if (o.isRunning?.(flowId))
    return refuse(diag.recovery, "The flow is still executing in this process; recovery applies to stopped flows only");
  // 3. Explicit owner confirmation and the mainnet write guard.
  if (o.confirmRecordId?.toLowerCase() !== f.recordId.toLowerCase())
    return refuse(diag.recovery, "Execution requires confirmRecordId equal to the record id shown by the dry run");
  if (o.confirmPlanHash?.toLowerCase() !== planHash.toLowerCase())
    return {
      ...refuse(diag.recovery, "Execution requires confirmPlanHash from a current dry run of this exact plan"),
      plan,
      planHash,
    };
  assertWriteAllowed(rt.ledger.chainId, process.env.CONFIRM_MAINNET);
  // 4. Single writer: an atomic claim; a stale claim (crashed recovery) is taken over only after its lease expires.
  const claimed = rt.store.claimAnchorRecovery(f.recordId, flowId, rt.now().getTime(), o.leaseMs ?? LEASE_MS);
  const claim = typeof claimed === "number" ? "claimed" : claimed;
  const token = typeof claimed === "number" ? claimed : -1;
  if (claim === "anchored")
    return {
      flowId,
      status: "already-anchored",
      recovery: diag.recovery,
      detail: "Already anchored",
      wroteLedger: false,
    };
  if (claim === "busy")
    return {
      flowId,
      status: "in-progress",
      recovery: diag.recovery,
      detail: "Another recovery holds the claim; re-run the dry run after it finishes",
      wroteLedger: false,
      plan,
    };
  let writeAttempted = false;
  try {
    // 5. The receiving institution re-verifies the receipt against its OWN consent record before countersigning.
    const countersign = await nodes[beneficiary].countersignSettlement(
      f.recordId,
      txHash,
      BigInt(p.tokenTotalRaw),
      plan.approvalsHash,
    );
    if (countersign.authorizationNonce.toLowerCase() !== nonce.toLowerCase())
      throw new Error("receiving institution verified a different authorization");
    let settleTxHash: Hex | undefined;
    writeAttempted = true;
    try {
      settleTxHash = (
        await nodes[originator].settle(
          flowId,
          f.recordId,
          txHash,
          BigInt(p.tokenTotalRaw),
          plan.approvalsHash,
          countersign,
        )
      ).hash;
    } catch (error) {
      // Uncertain submission: decide from the ledger, never by writing again.
      const after = await reconcileFlow(rt, flowId, o.fromBlock);
      if (after.recovery !== "anchor-confirmed") throw error;
    }
    const latest = rt.store.getFlow(flowId);
    if (latest) {
      const data = latest.data as FlowData;
      data.settlementCountersign = { ...countersign, approvalsHash: plan.approvalsHash };
      data.anchorRecovery = {
        at: rt.now().toISOString(),
        settleTxHash: settleTxHash ?? null,
        settlementTxHash: txHash,
        mode: settleTxHash ? "written" : "confirmed-after-lost-response",
      };
      rt.store.upsertFlow({ ...latest, data });
    }
    rt.store.finishAnchorRecovery(f.recordId, flowId, "anchored", settleTxHash ?? null, token);
    return {
      flowId,
      status: "anchored",
      recovery: diag.recovery,
      detail: settleTxHash
        ? "Settlement anchored with the receiving institution's countersignature"
        : "The settle() response was lost but the ledger now holds the exact anchor",
      wroteLedger: !!settleTxHash,
      plan,
      ...(settleTxHash ? { settleTxHash } : {}),
    };
  } catch (error) {
    // Before any ledger write the claim is released for a later retry. After an uncertain write the claim stays
    // in progress until its lease expires, so no second blind settle() is broadcast while the first may still mine.
    if (!writeAttempted) rt.store.finishAnchorRecovery(f.recordId, flowId, "failed", null, token);
    return {
      ...refuse(
        diag.recovery,
        writeAttempted
          ? `Recovery outcome uncertain: ${(error as Error).message}. The claim is held; re-run the dry run later.`
          : `Recovery stopped: ${(error as Error).message}`,
      ),
      plan,
    };
  }
}
