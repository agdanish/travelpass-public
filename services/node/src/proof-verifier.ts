import { type Corroboration, LedgerClient, type ReceiptSource, RegistryClient } from "@travelpass/chain";
import {
  attestationDigest,
  attestationFromJson,
  fromBytes32Text,
  OWNER_APPROVAL_REQUIREMENT_LIMITATION,
  type ProofAssurance,
  type ProofCheck,
  recoverOwnerApprovalSigner,
  sameAddress,
  verifyProofBundle,
} from "@travelpass/core";
import { verifySettlement } from "@travelpass/hsp";
import type { Address, Hex, PublicClient } from "viem";

/** Read-only independent verification. Caller supplies trusted contract anchors and RPCs; never trust bundle-supplied URLs. */
export async function verifyProofOnchain(
  raw: unknown,
  trust: {
    principalSigner: Address;
    /**
     * The verifier's own anchor for the owner pre-sign approval (F5): the approver address the owner published out of
     * band, or "none" when the verifier knows this payer has no owner approver. Unset: full assurance only when the
     * principal-signed mandate commits to an approver.
     */
    ownerApprover?: Address | "none";
    ledger: { chainId: number; registry: Address; address: Address; pub: PublicClient };
    /**
     * `sources`: individual operator-chosen RPCs for the receipt (primary first); never taken from the bundle.
     * `corroboration`: unset = chain default (cross-source corroboration except on local anvil).
     */
    settlement: { chainId: number; pub: PublicClient; sources?: ReceiptSource[]; corroboration?: Corroboration };
  },
) {
  const result = await verifyProofBundle(raw);
  const checks: ProofCheck[] = [...result.checks];
  const add = (id: string, ok: boolean, detail: string) => checks.push({ id, ok, detail });
  const failed = () => ({
    ok: false,
    assurance: "failed" as ProofAssurance,
    scope: result.scope,
    completeAuthorityVerification: false as const,
    ...(result.ownerApproval ? { ownerApproval: result.ownerApproval } : {}),
    limitations: result.limitations,
    checks,
  });
  if (!result.ok || !result.bundle) return failed();
  const b = result.bundle;
  const anchors =
    b.ledger.chainId === trust.ledger.chainId &&
    b.settlement.chainId === trust.settlement.chainId &&
    sameAddress(b.ledger.registry, trust.ledger.registry) &&
    sameAddress(b.ledger.address, trust.ledger.address);
  add("trusted-contracts", anchors, "Contracts and networks match independently selected deployment anchors");
  if (!anchors) return failed();
  // F5: the owner-approval requirement is anchored either by the principal-signed mandate (the principal is matched
  // against the verifier's directory below) or by the verifier's own anchor. A bundle-declared address never anchors it.
  const committed = b.authority.authority.ownerApprover;
  const anchor = trust.ownerApprover;
  let ownerApprovalAnchored = false;
  if (committed) {
    ownerApprovalAnchored = true;
    if (anchor !== undefined)
      add(
        "trusted-owner-approver",
        anchor !== "none" && sameAddress(anchor, committed),
        anchor === "none"
          ? "Verifier expects no owner approval, but the principal-signed mandate requires one"
          : "Principal-committed owner approver matches the independently supplied owner approver address",
      );
  } else if (anchor === "none") {
    ownerApprovalAnchored = true;
    add(
      "trusted-owner-approver",
      !b.ownerApproval,
      "Verifier expects no owner approval for this payer; the bundle carries none",
    );
  } else if (anchor) {
    ownerApprovalAnchored = true;
    let ok = false;
    if (b.ownerApproval) {
      try {
        const d = b.preparation.eip712.domain;
        ok = sameAddress(
          await recoverOwnerApprovalSigner(b.ownerApproval, {
            settlementChainId: Number(d.chainId),
            token: String(d.verifyingContract) as Address,
          }),
          anchor,
        );
      } catch {
        ok = false;
      }
    }
    add(
      "trusted-owner-approver",
      ok,
      b.ownerApproval
        ? "Owner approval signed by the independently supplied owner approver address"
        : "An owner approver was supplied but the bundle carries no owner approval",
    );
  }
  add(
    "trusted-principal",
    sameAddress(b.authority.authority.principalSigner, trust.principalSigner),
    "Principal signing identity matched against independently approved customer directory",
  );
  try {
    add(
      "rpc-networks",
      (await trust.ledger.pub.getChainId()) === trust.ledger.chainId &&
        (await trust.settlement.pub.getChainId()) === trust.settlement.chainId,
      "RPC network identities",
    );
    const registry = new RegistryClient(trust.ledger.pub, trust.ledger.registry, BigInt(b.ledger.observedBlock));
    const block = await trust.ledger.pub.getBlock({ blockNumber: BigInt(b.ledger.observedBlock) });
    const a = attestationFromJson(b.attestation);
    if (b.v === 3 || b.v === 4 || b.v === 5) {
      const [originator, beneficiary] = await Promise.all([
        registry.getInstitution(fromBytes32Text(a.originatorInstitution)),
        registry.getInstitution(fromBytes32Text(a.beneficiaryInstitution)),
      ]);
      add(
        "authority-scope-registry",
        originator?.jurisdiction === b.authorityScope.originatorJurisdiction &&
          beneficiary?.jurisdiction === b.authorityScope.beneficiaryJurisdiction,
        "Signed institution jurisdictions match the trusted registry at the observation block",
      );
    }
    const payer = await registry.getAgent(a.originatorAgent);
    const payee = await registry.getAgent(a.beneficiaryAgent);
    add(
      "registered-authority",
      payer.active &&
        payee.active &&
        sameAddress(payer.principalRef, b.authority.authority.principalRef) &&
        payer.institutionId === fromBytes32Text(a.originatorInstitution) &&
        payee.institutionId === fromBytes32Text(a.beneficiaryInstitution),
      "Historical registry binds payer authority and both active agents to institutions",
    );
    for (const i of b.institutions) {
      const registered = await registry.getInstitution(fromBytes32Text(i.id));
      add(
        `registered-signer:${fromBytes32Text(i.id)}`,
        registered?.status === "Active" && sameAddress(registered.signer, i.signer),
        "Signer matched against trusted registry at authorization observation block",
      );
    }
    add(
      "historical-window",
      b.consents.every((c) => BigInt(c.expiresAt) > block.timestamp) &&
        a.expiresAt > block.timestamp &&
        Date.parse(b.authority.authority.validFrom) <= Number(block.timestamp) * 1000 &&
        Date.parse(b.authority.authority.expiresAt) > Number(block.timestamp) * 1000,
      "Authority/consent valid at the recorded observation block (not proof of off-chain wall-clock execution time)",
    );
    const ledgerClient = new LedgerClient(trust.ledger.pub, trust.ledger.address);
    const record = await ledgerClient.getRecord(a.recordId);
    // observedBlock is not signed: bound it to the record's own lifetime (cleared at createdAt, closed at closedAt),
    // so the registry and validity checks cannot be moved to a block of the presenter's choosing.
    const observedAt = Number(block.timestamp);
    const created = record.createdAt ? record.createdAt.getTime() / 1000 : Number.POSITIVE_INFINITY;
    const closed = record.closedAt ? record.closedAt.getTime() / 1000 : Number.NEGATIVE_INFINITY;
    add(
      "observed-block-bound",
      observedAt >= created && observedAt <= closed,
      "Authorization observation block lies between the record's clearance and its settlement",
    );
    // A ledger that supports countersigned settlement only produces v4 evidence: a v2/v3 presentation hides it.
    if ((await ledgerClient.capabilities()).countersignedSettlement)
      add(
        "ledger-version",
        b.v === 4 || b.v === 5,
        "Ledger supports countersigned settlement, so the bundle must carry the settlement countersignature (v4)",
      );
    if (b.ownerApproval)
      add(
        "owner-approval-window",
        BigInt(b.ownerApproval.approval.expiresAt) > block.timestamp,
        "Owner approval had not expired at the observation block",
      );
    if (b.v === 5)
      add(
        "step-up-window",
        BigInt(b.stepUp.principalApproval.approval.expiresAt) > block.timestamp,
        "Principal step-up approval had not expired at the observation block",
      );
    add(
      "ledger-settlement",
      record.status === "Settled" &&
        record.attestationDigest === attestationDigest(a, b.ledger.chainId, b.ledger.address) &&
        record.settlementTxHash?.toLowerCase() === b.settlement.txHash.toLowerCase() &&
        record.tokenTotalRaw === BigInt(b.preparation.tokenTotalRaw),
      "Trusted ledger binds clearance and exact settled transaction",
    );
    if (b.v === 4 || b.v === 5) {
      const c = b.settlementCountersignature;
      const ledger = new LedgerClient(trust.ledger.pub, trust.ledger.address);
      add(
        "ledger-countersigned-settlement",
        record.approvalsHash?.toLowerCase() === c.approvalsHash.toLowerCase() &&
          (await ledger.settledAuthorization(c.authorizationNonce)),
        "Trusted ledger consumed this authorization nonce and stores the countersigned approvals hash",
      );
    }
    const settlement = await verifySettlement({
      pub: trust.settlement.pub,
      ...(trust.settlement.sources ? { sources: trust.settlement.sources } : {}),
      expectedChainId: trust.settlement.chainId,
      ...(trust.settlement.corroboration ? { corroboration: trust.settlement.corroboration } : {}),
      token: a.asset,
      payer: a.originatorAgent,
      payTo: a.beneficiaryAgent,
      value: BigInt(b.preparation.tokenTotalRaw),
      nonce: String(b.preparation.eip712.message.nonce) as Hex,
      txHash: b.settlement.txHash,
    });
    add(
      "settlement-receipt",
      settlement.ok,
      settlement.ok ? settlement.detail : `${settlement.evidence}: ${settlement.detail}`,
    );
  } catch {
    add("rpc-evidence", false, "Required independent chain evidence unavailable or invalid");
  }
  const ok = checks.every((c) => c.ok);
  const registryJurisdictions = checks.some((c) => c.id === "authority-scope-registry" && c.ok);
  return {
    ok,
    // Missing trust configuration never raises assurance: an unanchored owner-approval requirement stays partial.
    assurance: (!ok ? "failed" : ownerApprovalAnchored ? "full" : "partial") as ProofAssurance,
    scope: result.scope,
    completeAuthorityVerification: false as const,
    ...(result.ownerApproval ? { ownerApproval: result.ownerApproval } : {}),
    limitations: result.limitations.filter(
      (x) =>
        !(x.id === "authority-jurisdiction-registry" && registryJurisdictions) &&
        !(x.id === OWNER_APPROVAL_REQUIREMENT_LIMITATION.id && ownerApprovalAnchored),
    ),
    checks,
  };
}
