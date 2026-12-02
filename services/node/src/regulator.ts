import {
  attestationDigest,
  attestationFromJson,
  authorityHash,
  BeneficiaryPartSchema,
  type Envelope,
  OriginatorPartSchema,
  openJson,
  recoverAttestationSigner,
  recoverAuthoritySigner,
  type ScreeningReport,
  type SignedAgentAuthority,
  type StepUp,
  sameAddress,
  screeningHash,
  travelRuleHash,
} from "@travelpass/core";
import type { Address, Hex } from "viem";
import type { InstitutionService } from "./institution-remote";
import type { Runtime } from "./runtime";
import type { InstitutionId } from "./world";

type Session = {
  originatorEnvelope: Envelope;
  beneficiaryEnvelope?: Envelope;
  originatorScreening?: ScreeningReport;
  beneficiaryScreening?: ScreeningReport;
  authority?: SignedAgentAuthority;
  stepUp?: StepUp | null;
  attestation?: unknown;
  originatorSignature?: Hex;
  beneficiarySignature?: Hex;
};

/**
 * S6 - regulator selective disclosure: integrity-check ONE record against HSK, then decrypt only
 * that record with the regulator key. Every access is logged.
 */
export async function openRecord(
  rt: Runtime,
  nodes: Record<InstitutionId, InstitutionService>,
  recordId: Hex,
  who: string,
) {
  try {
    return await verifiedDisclosure(rt, nodes, recordId, who);
  } catch {
    rt.store.logRegulatorAccess(recordId, who, {
      allChecksPass: false,
      outcome: "denied",
      reason: "integrity verification failed or evidence unavailable",
    });
    // Never return parser/decryption errors or any partial plaintext to the caller.
    throw new Error("Record disclosure denied: integrity verification failed or evidence unavailable");
  }
}

async function verifiedDisclosure(
  rt: Runtime,
  nodes: Record<InstitutionId, InstitutionService>,
  recordId: Hex,
  who: string,
) {
  const rec = await rt.ledger.ledger.getRecord(recordId);
  if (rec.status === "None") throw new Error("record not found on HSK");
  const node = nodes[rec.originatorInstitution as InstitutionId];
  const s = (await node?.sessionFor(recordId, "originator")) as Session | null;
  const checks: { label: string; ok: boolean }[] = [];
  let originator: unknown = null;
  let beneficiary: unknown = null;
  let mandate: unknown = null;
  if (s?.beneficiaryEnvelope && s.attestation && s.authority && s.originatorScreening && s.beneficiaryScreening) {
    const a = attestationFromJson(s.attestation);
    const { chainId, deployment, registry } = rt.ledger;
    const ledger = deployment.ledger as Address;
    const signerOf = async (id: string) => (await registry.getInstitution(id))?.signer;
    checks.push({
      label: "Envelope hashes match travelRuleHash on HSK",
      ok: travelRuleHash(s.originatorEnvelope, s.beneficiaryEnvelope) === rec.travelRuleHash,
    });
    checks.push({
      label: "Screening reports match screeningHash on HSK",
      ok: screeningHash(s.originatorScreening, s.beneficiaryScreening) === rec.screeningHash,
    });
    checks.push({
      label: "Mandate (+ step-up) matches authorityHash on HSK",
      ok: authorityHash(s.authority, s.stepUp ?? null) === rec.authorityHash,
    });
    checks.push({
      label: "Attestation digest matches HSK",
      ok: attestationDigest(a, chainId, ledger) === rec.attestationDigest,
    });
    const so = s.originatorSignature ? await recoverAttestationSigner(a, s.originatorSignature, chainId, ledger) : null;
    const sb = s.beneficiarySignature
      ? await recoverAttestationSigner(a, s.beneficiarySignature, chainId, ledger)
      : null;
    checks.push({
      label: `${rec.originatorInstitution} signature recovers to its registered signer`,
      ok: !!so && sameAddress(so, await signerOf(rec.originatorInstitution)),
    });
    checks.push({
      label: `${rec.beneficiaryInstitution} signature recovers to its registered signer`,
      ok: !!sb && sameAddress(sb, await signerOf(rec.beneficiaryInstitution)),
    });
    checks.push({
      label: "Mandate signature recovers to the principal",
      ok: sameAddress(await recoverAuthoritySigner(s.authority), s.authority.authority.principalSigner),
    });
    if (checks.some((check) => !check.ok)) throw new Error("disclosure integrity checks failed");
    const sk = rt.keys.x25519.REGULATOR;
    const op = OriginatorPartSchema.parse(openJson(s.originatorEnvelope, "REGULATOR", sk));
    const bp = BeneficiaryPartSchema.parse(openJson(s.beneficiaryEnvelope, "REGULATOR", sk));
    if (
      authorityHash(op.authority, op.stepUp ?? null) !== rec.authorityHash ||
      op.transfer.amountUsd6 !== rec.amountUsd6.toString() ||
      op.transfer.settlementChainId !== Number(rec.settlementChainId) ||
      !sameAddress(op.transfer.asset, rec.asset) ||
      !op.originator.accountNumber.some((address) => sameAddress(address, rec.originatorAgent)) ||
      !bp.beneficiary.accountNumber.some((address) => sameAddress(address, rec.beneficiaryAgent))
    )
      throw new Error("disclosed contents do not match the committed transaction");
    originator = { person: op.originator, vasp: op.originatingVASP, krProfile: op.krProfile, transfer: op.transfer };
    beneficiary = { person: bp.beneficiary, vasp: bp.beneficiaryVASP, krProfile: bp.krProfile };
    mandate = { ...op.authority.authority, signature: op.authority.signature, stepUp: op.stepUp ?? null };
  } else {
    if (rec.status !== "Refused") throw new Error("private evidence for cleared record is missing");
    checks.push({ label: "No cleared Travel Rule exchange for this record (refused before clearance)", ok: true });
  }
  const result = {
    recordId,
    status: rec.status,
    reasonCode: rec.reasonCode || null,
    checks,
    allChecksPass: checks.every((c) => c.ok),
    originator,
    beneficiary,
    mandate,
    screenings: s
      ? {
          byOriginatorInstitution: s.originatorScreening ?? null,
          byBeneficiaryInstitution: s.beneficiaryScreening ?? null,
        }
      : null,
    record: {
      ...rec,
      settlementChainId: rec.settlementChainId.toString(),
      amountUsd6: rec.amountUsd6.toString(),
      tokenTotalRaw: rec.tokenTotalRaw.toString(),
    },
  };
  rt.store.logRegulatorAccess(recordId, who, {
    allChecksPass: result.allChecksPass,
    status: rec.status,
    outcome: originator ? "disclosed" : "no-private-record",
  });
  return result;
}
