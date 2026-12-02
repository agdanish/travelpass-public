import { type Address, type Hex, hashTypedData, type LocalAccount, recoverTypedDataAddress } from "viem";
import { z } from "zod";
import { toBytes32Text } from "./reasons";
import { addressSchema, hex32 } from "./util";

/** Mirrors `ComplianceLedger.Attestation` field-for-field (SDD §5.3). */
export type Attestation = {
  recordId: Hex;
  originatorAgent: Address;
  beneficiaryAgent: Address;
  originatorInstitution: Hex;
  beneficiaryInstitution: Hex;
  settlementChainId: bigint;
  asset: Address;
  amountUsd6: bigint;
  paymentRef: Hex;
  travelRuleHash: Hex;
  screeningHash: Hex;
  authorityHash: Hex;
  expiresAt: bigint;
};

/** JSON form (bigints as decimal strings) for A2A transport and storage. */
export const AttestationJsonSchema = z.object({
  recordId: hex32,
  originatorAgent: addressSchema,
  beneficiaryAgent: addressSchema,
  originatorInstitution: hex32,
  beneficiaryInstitution: hex32,
  settlementChainId: z.string().regex(/^\d+$/),
  asset: addressSchema,
  amountUsd6: z.string().regex(/^\d+$/),
  paymentRef: hex32,
  travelRuleHash: hex32,
  screeningHash: hex32,
  authorityHash: hex32,
  expiresAt: z.string().regex(/^\d+$/),
});
export type AttestationJson = z.infer<typeof AttestationJsonSchema>;

export function attestationToJson(a: Attestation): AttestationJson {
  return {
    ...a,
    settlementChainId: a.settlementChainId.toString(),
    amountUsd6: a.amountUsd6.toString(),
    expiresAt: a.expiresAt.toString(),
  };
}

export function attestationFromJson(j: unknown): Attestation {
  const p = AttestationJsonSchema.parse(j);
  return {
    ...p,
    settlementChainId: BigInt(p.settlementChainId),
    amountUsd6: BigInt(p.amountUsd6),
    expiresAt: BigInt(p.expiresAt),
  };
}

export const ATTESTATION_TYPES = {
  Attestation: [
    { name: "recordId", type: "bytes32" },
    { name: "originatorAgent", type: "address" },
    { name: "beneficiaryAgent", type: "address" },
    { name: "originatorInstitution", type: "bytes32" },
    { name: "beneficiaryInstitution", type: "bytes32" },
    { name: "settlementChainId", type: "uint256" },
    { name: "asset", type: "address" },
    { name: "amountUsd6", type: "uint256" },
    { name: "paymentRef", type: "bytes32" },
    { name: "travelRuleHash", type: "bytes32" },
    { name: "screeningHash", type: "bytes32" },
    { name: "authorityHash", type: "bytes32" },
    { name: "expiresAt", type: "uint64" },
  ],
} as const;

export function ledgerDomain(chainId: number, ledger: Address) {
  return { name: "TravelPass ComplianceLedger", version: "1", chainId, verifyingContract: ledger } as const;
}

export function attestationTypedData(a: Attestation, chainId: number, ledger: Address) {
  return {
    domain: ledgerDomain(chainId, ledger),
    types: ATTESTATION_TYPES,
    primaryType: "Attestation" as const,
    message: a,
  };
}

/** Equals `ComplianceLedger.hashAttestation(a)` on the given chain (proved by the parity test). */
export function attestationDigest(a: Attestation, chainId: number, ledger: Address): Hex {
  return hashTypedData(attestationTypedData(a, chainId, ledger));
}

export function signAttestation(account: LocalAccount, a: Attestation, chainId: number, ledger: Address) {
  return account.signTypedData(attestationTypedData(a, chainId, ledger));
}

export function recoverAttestationSigner(a: Attestation, signature: Hex, chainId: number, ledger: Address) {
  return recoverTypedDataAddress({ ...attestationTypedData(a, chainId, ledger), signature });
}

/** "HANGANG-KR" → bytes32, identical to Solidity `bytes32("HANGANG-KR")`. */
export const institutionIdToBytes32 = (id: string): Hex => toBytes32Text(id);

export type SettlementCountersign = {
  recordId: Hex;
  settlementTxHash: Hex;
  tokenTotalRaw: bigint;
  authorizationNonce: Hex;
  approvalsHash: Hex;
  settlementChainId: bigint;
  asset: Address;
};
export const SETTLEMENT_TYPES = {
  Settlement: [
    { name: "recordId", type: "bytes32" },
    { name: "settlementTxHash", type: "bytes32" },
    { name: "tokenTotalRaw", type: "uint256" },
    { name: "authorizationNonce", type: "bytes32" },
    { name: "approvalsHash", type: "bytes32" },
    { name: "settlementChainId", type: "uint256" },
    { name: "asset", type: "address" },
  ],
} as const;
/** Mirrors ComplianceLedger.settlementDigest: the receiving institution's countersignature for settle(). */
export function settlementTypedData(s: SettlementCountersign, chainId: number, ledger: Address) {
  return {
    domain: ledgerDomain(chainId, ledger),
    types: SETTLEMENT_TYPES,
    primaryType: "Settlement" as const,
    message: s,
  };
}
export const settlementDigest = (s: SettlementCountersign, chainId: number, ledger: Address): Hex =>
  hashTypedData(settlementTypedData(s, chainId, ledger));
export function recoverSettlementSigner(s: SettlementCountersign, signature: Hex, chainId: number, ledger: Address) {
  return recoverTypedDataAddress({ ...settlementTypedData(s, chainId, ledger), signature });
}
