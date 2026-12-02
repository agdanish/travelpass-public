import { canonicalHash } from "../../../../../packages/core/src/canonical";
import { verifyProofBundle } from "../../../../../packages/core/src/proof";

/**
 * The controlled tamper demo of the reviewer path: each change alters a deep copy of the synthetic sandbox bundle, then the
 * same browser verifier as Verify Payment runs on it. Read-only: nothing is signed, sent or stored.
 */
export type Tamper = "payee" | "amount" | "consent";
export const TAMPERS: Tamper[] = ["payee", "amount", "consent"];

/** A recognisable address that is neither party of the bundle. */
export const ATTACKER = "0x00000000000000000000000000000000DeaDBeef";

type Json = Record<string, unknown>;
const obj = (v: unknown) => v as Json;

export function tamperBundle(original: unknown, kind: Tamper, reseal: boolean): Json {
  const b = structuredClone(original) as Json;
  const prep = obj(b.preparation);
  const message = obj(obj(prep.eip712).message);
  if (kind === "payee") {
    message.to = ATTACKER;
    prep.payTo = ATTACKER;
  } else if (kind === "amount") {
    const raised = (BigInt(String(message.value)) + 1n).toString();
    message.value = raised;
    prep.tokenTotalRaw = raised;
  } else {
    // Drop the receiving (beneficiary) institution's consent over the exact payment.
    const beneficiary = obj(b.attestation).beneficiaryInstitution;
    b.consents = (b.consents as Json[]).filter((c) => c.institutionId !== beneficiary);
  }
  if (reseal) {
    const { integrityHash: _old, ...body } = b;
    b.integrityHash = canonicalHash(body);
  }
  return b;
}

export type Verdict = Awaited<ReturnType<typeof verifyProofBundle>>;
export const verify = (bundle: unknown): Promise<Verdict> => verifyProofBundle(bundle);
export const failingIds = (v: Verdict) => v.checks.filter((c) => !c.ok).map((c) => c.id);
