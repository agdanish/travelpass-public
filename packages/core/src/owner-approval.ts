import { type Address, type Hex, recoverTypedDataAddress } from "viem";
import { z } from "zod";
import { addressSchema, hex32, signatureSchema } from "./util";

/** Owner pre-sign approval over the exact wallet signing digest (payer-signer boundary). Not a bearer authorization. */
export const OwnerApprovalSchema = z
  .object({
    signingDigest: hex32,
    preparationHash: hex32,
    recordId: hex32,
    payer: addressSchema,
    to: addressSchema,
    value: z.string().regex(/^\d+$/),
    expiresAt: z.string().regex(/^\d+$/),
  })
  .strict();
export type OwnerApproval = z.infer<typeof OwnerApprovalSchema>;
export const SignedOwnerApprovalSchema = z
  .object({ approval: OwnerApprovalSchema, signature: signatureSchema })
  .strict();
export type SignedOwnerApproval = z.infer<typeof SignedOwnerApprovalSchema>;

export const OWNER_APPROVAL_TYPES = {
  PreSignApproval: [
    { name: "signingDigest", type: "bytes32" },
    { name: "preparationHash", type: "bytes32" },
    { name: "recordId", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "expiresAt", type: "uint64" },
  ],
} as const;

/** Domain binds the settlement chain and pinned token, so an approval cannot be replayed across networks or tokens. */
export function ownerApprovalTypedData(a: OwnerApproval, scope: { settlementChainId: number; token: Address }) {
  return {
    domain: {
      name: "TravelPass Payer Signer Owner Approval",
      version: "1",
      chainId: scope.settlementChainId,
      verifyingContract: scope.token,
    },
    types: OWNER_APPROVAL_TYPES,
    primaryType: "PreSignApproval" as const,
    message: { ...a, value: BigInt(a.value), expiresAt: BigInt(a.expiresAt) },
  };
}

export function recoverOwnerApprovalSigner(
  s: SignedOwnerApproval,
  scope: { settlementChainId: number; token: Address },
): Promise<Address> {
  return recoverTypedDataAddress({
    ...ownerApprovalTypedData(s.approval, scope),
    signature: s.signature as Hex,
  } as Parameters<typeof recoverTypedDataAddress>[0]);
}
