import { assertWriteAllowed } from "@travelpass/config";
import { type Eip712Payload, normalizeChainId, sameAddress } from "@travelpass/core";
import { type Hex, type LocalAccount, recoverTypedDataAddress, type TypedDataDefinition } from "viem";

type Field = { name: string; type: string };

/**
 * Converts the returned `eip712` into the representation viem signs, WITHOUT changing any value:
 * numeric fields arriving as decimal/hex strings (e.g. `domain.chainId: "0xaa36a7"`) become bigint;
 * domain, types (including a provided EIP712Domain), primaryType and every message value are kept.
 */
export function toSignable(e: Eip712Payload): TypedDataDefinition {
  const types = e.types as Record<string, readonly Field[]>;
  const coerce = (type: string, value: unknown): unknown => {
    if (type.endsWith("]")) {
      const inner = type.slice(0, type.lastIndexOf("["));
      return Array.isArray(value) ? value.map((v) => coerce(inner, v)) : value;
    }
    if (/^u?int\d*$/.test(type)) {
      if (typeof value === "bigint") return value;
      if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
      if (typeof value === "string" && /^(0x[0-9a-fA-F]+|-?\d+)$/.test(value.trim())) return BigInt(value.trim());
      throw new Error(`eip712: ${type} value ${JSON.stringify(value)} is not an integer`);
    }
    const struct = types[type];
    if (struct && value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      return Object.fromEntries(struct.map((f) => [f.name, coerce(f.type, o[f.name])]));
    }
    return value;
  };
  const domain: Record<string, unknown> = { ...e.domain };
  if (domain.chainId !== undefined) domain.chainId = BigInt(normalizeChainId(domain.chainId));
  if (!types[e.primaryType]) throw new Error(`eip712: primaryType ${e.primaryType} has no type definition`);
  return {
    domain,
    types,
    primaryType: e.primaryType,
    message: coerce(e.primaryType, e.message) as Record<string, unknown>,
  } as TypedDataDefinition;
}

/** Signs the returned typed data exactly and checks the signature recovers to the signer (65-byte 0x). */
export async function signReturnedTypedData(account: LocalAccount, e: Eip712Payload): Promise<Hex> {
  assertWriteAllowed(normalizeChainId(e.domain.chainId), process.env.CONFIRM_MAINNET);
  const typed = toSignable(e);
  const signature = await account.signTypedData(typed);
  const recovered = await recoverTypedDataAddress({ ...typed, signature } as Parameters<
    typeof recoverTypedDataAddress
  >[0]);
  if (!sameAddress(recovered, account.address)) throw new Error("signature does not recover to the payer");
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new Error("expected a 65-byte signature");
  return signature;
}
