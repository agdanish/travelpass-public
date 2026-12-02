import { attestationFromJson, authorityScopeHash, fromBytes32Text, sealProofBundle } from "@travelpass/core";
import type { FlowData } from "./flow";
import type { InstitutionService } from "./institution-remote";
import type { Runtime } from "./runtime";
import type { InstitutionId } from "./world";

export async function exportProofBundle(rt: Runtime, nodes: Record<InstitutionId, InstitutionService>, flowId: string) {
  const row = rt.store.getFlow(flowId);
  const f = row?.data as FlowData | undefined;
  if (!f) return null;
  if (
    row?.state !== "DONE" ||
    !f.verification?.ok ||
    !f.verification.txHash ||
    !f.publicPreparation ||
    !f.authorization?.consents?.length
  )
    throw new Error(
      "Current sanitized bundle unavailable: requires completed verified settlement and v2 transaction consent",
    );
  const session = await nodes["HANGANG-KR"].sessionFor(f.recordId);
  if (!session?.attestation || !session.authority || !session.originatorSignature || !session.beneficiarySignature)
    throw new Error("Bilateral signature evidence unavailable");
  const a = attestationFromJson(session.attestation);
  const registry = rt.ledger.registry.atBlock(BigInt(f.authorization.observedBlock));
  const institutions = await Promise.all(
    [...new Set([a.originatorInstitution, a.beneficiaryInstitution])].map(async (id) => {
      const institution = await registry.getInstitution(fromBytes32Text(id));
      if (!institution) throw new Error("Registered historical signer unavailable");
      return { id, signer: institution.signer };
    }),
  );
  const body = {
    mode: rt.hsp.mode === "mock" ? "sandbox" : "HSP QA",
    generatedAt: rt.now().toISOString(),
    ledger: {
      chainId: rt.ledger.chainId,
      registry: rt.ledger.deployment.registry as `0x${string}`,
      address: rt.ledger.deployment.ledger as `0x${string}`,
      observedBlock: f.authorization.observedBlock,
    },
    authority: session.authority,
    stepUp: session.stepUp ?? null,
    attestation: session.attestation,
    originatorSignature: session.originatorSignature,
    beneficiarySignature: session.beneficiarySignature,
    institutions,
    preparation: f.publicPreparation,
    consents: f.authorization.consents,
    settlement: { chainId: rt.settlement.chainId, txHash: f.verification.txHash },
    ...(f.ownerApproval ? { ownerApproval: f.ownerApproval } : {}),
  } as const;
  if (f.authorization.consents.every((c) => "version" in c && c.version === 2)) {
    const [originator, beneficiary] = await Promise.all([
      registry.getInstitution(fromBytes32Text(a.originatorInstitution)),
      registry.getInstitution(fromBytes32Text(a.beneficiaryInstitution)),
    ]);
    if (!originator || !beneficiary) throw new Error("Historical institution jurisdiction unavailable");
    const authorityScope = {
      purpose: session.draft.purpose,
      originatorJurisdiction: originator.jurisdiction,
      beneficiaryJurisdiction: beneficiary.jurisdiction,
    };
    if (f.authorization.consents.some((c) => !("version" in c) || c.scopeHash !== authorityScopeHash(authorityScope)))
      throw new Error("Institution signatures do not commit to the historical authority scope");
    const principalApproval = session.stepUp?.principalApproval;
    if (session.stepUp && principalApproval) {
      // A principal-signed step-up travels only in v5, whose verifier authenticates it (F2).
      if (!f.settlementCountersign) throw new Error("Signed step-up proof requires the settlement countersignature");
      return sealProofBundle({
        ...body,
        v: 5,
        stepUp: { ...session.stepUp, principalApproval },
        authorityScope,
        settlementCountersignature: f.settlementCountersign,
      });
    }
    if (f.settlementCountersign)
      return sealProofBundle({ ...body, v: 4, authorityScope, settlementCountersignature: f.settlementCountersign });
    return sealProofBundle({ ...body, v: 3, authorityScope });
  }
  return sealProofBundle({ ...body, v: 2 });
}
