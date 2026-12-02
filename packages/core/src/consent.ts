import { type Address, type Hex, hashTypedData, type LocalAccount, recoverTypedDataAddress } from "viem";
import { z } from "zod";
import { canonicalHash } from "./canonical";
import { hex32, signatureSchema } from "./util";

export const AuthorityScopeSchema = z
  .object({
    purpose: z.string().min(1),
    originatorJurisdiction: z.string().regex(/^[A-Z]{2}$/),
    beneficiaryJurisdiction: z.string().regex(/^[A-Z]{2}$/),
  })
  .strict();
export const authorityScopeHash = (scope: z.infer<typeof AuthorityScopeSchema>): Hex =>
  canonicalHash(AuthorityScopeSchema.parse(scope));

export const PaymentConsentSchema = z.object({
  recordId: hex32,
  preparationHash: hex32,
  signingDigest: hex32,
  authorityHash: hex32,
  attestationDigest: hex32,
  institutionId: hex32,
  policyHash: hex32,
  expiresAt: z.string().regex(/^\d+$/),
});
export type PaymentConsent = z.infer<typeof PaymentConsentSchema>;
export const PaymentConsentV2Schema = PaymentConsentSchema.extend({ version: z.literal(2), scopeHash: hex32 });
export const SignedPaymentConsentSchema = z.union([
  PaymentConsentV2Schema.extend({ signature: signatureSchema }),
  PaymentConsentSchema.extend({ signature: signatureSchema }).strict(),
]);
export type SignedPaymentConsent = z.infer<typeof SignedPaymentConsentSchema>;
export type PaymentConsentInput = PaymentConsent | z.infer<typeof PaymentConsentV2Schema>;
const TYPES = {
  PaymentConsent: [
    { name: "recordId", type: "bytes32" },
    { name: "preparationHash", type: "bytes32" },
    { name: "signingDigest", type: "bytes32" },
    { name: "authorityHash", type: "bytes32" },
    { name: "attestationDigest", type: "bytes32" },
    { name: "institutionId", type: "bytes32" },
    { name: "policyHash", type: "bytes32" },
    { name: "expiresAt", type: "uint64" },
  ],
} as const;

export function paymentConsentTypedData(consent: PaymentConsentInput, chainId: number, ledger: Address) {
  const v2 = "version" in consent && consent.version === 2;
  const parsed = v2 ? PaymentConsentV2Schema.parse(consent) : PaymentConsentSchema.parse(consent);
  const { version: _version, ...message } = parsed as typeof parsed & { version?: number };
  return {
    domain: { name: "TravelPass PaymentConsent", version: v2 ? "2" : "1", chainId, verifyingContract: ledger },
    types: v2 ? { PaymentConsent: [...TYPES.PaymentConsent, { name: "scopeHash", type: "bytes32" as const }] } : TYPES,
    primaryType: "PaymentConsent" as const,
    message: { ...message, expiresAt: BigInt(parsed.expiresAt) },
  };
}
export const paymentConsentDigest = (consent: PaymentConsentInput, chainId: number, ledger: Address): Hex =>
  hashTypedData(paymentConsentTypedData(consent, chainId, ledger));
export async function signPaymentConsent(
  account: LocalAccount,
  consent: PaymentConsentInput,
  chainId: number,
  ledger: Address,
): Promise<SignedPaymentConsent> {
  return { ...consent, signature: await account.signTypedData(paymentConsentTypedData(consent, chainId, ledger)) };
}
export function recoverPaymentConsentSigner(consent: SignedPaymentConsent, chainId: number, ledger: Address) {
  const parsed = SignedPaymentConsentSchema.parse(consent);
  return recoverTypedDataAddress({ ...paymentConsentTypedData(parsed, chainId, ledger), signature: parsed.signature });
}
