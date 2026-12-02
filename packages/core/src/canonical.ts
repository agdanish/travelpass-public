import { type Hex, keccak256, stringToBytes } from "viem";

export class CanonicalJsonError extends Error {
  override name = "CanonicalJsonError";
}

/**
 * Canonical JSON (SDD §6.1): recursively sorted keys, no whitespace; only strings, safe integers,
 * booleans, null, arrays and plain objects. Floats, NaN, raw bigint, Dates, Maps, functions and
 * `undefined` array items throw.
 *
 * Object properties whose value is `undefined` are omitted (exactly like JSON.stringify), so a hash
 * computed before a JSON round-trip equals the hash the counterparty computes after it.
 */
export function canonicalize(value: unknown): string {
  return ser(value, "$");
}

function ser(v: unknown, path: string): string {
  if (v === null) return "null";
  switch (typeof v) {
    case "string":
      return JSON.stringify(v);
    case "boolean":
      return v ? "true" : "false";
    case "number":
      if (!Number.isSafeInteger(v)) throw new CanonicalJsonError(`${path}: only safe integers are allowed (got ${v})`);
      return Object.is(v, -0) ? "0" : String(v);
    case "bigint":
      throw new CanonicalJsonError(`${path}: raw bigint is not allowed - encode as a decimal string`);
    case "undefined":
      throw new CanonicalJsonError(`${path}: undefined is not allowed`);
    case "object": {
      if (Array.isArray(v)) {
        const parts: string[] = [];
        for (let i = 0; i < v.length; i++) parts.push(ser(v[i], `${path}[${i}]`));
        return `[${parts.join(",")}]`;
      }
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        throw new CanonicalJsonError(`${path}: only plain objects are allowed`);
      }
      const obj = v as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${ser(obj[k], `${path}.${k}`)}`).join(",")}}`;
    }
    default:
      throw new CanonicalJsonError(`${path}: unsupported type ${typeof v}`);
  }
}

/** keccak256 of the UTF-8 bytes of the canonical JSON. */
export function canonicalHash(value: unknown): Hex {
  return keccak256(stringToBytes(canonicalize(value)));
}
