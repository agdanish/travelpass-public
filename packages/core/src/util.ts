import { randomBytes } from "@noble/hashes/utils.js";
import { bytesToHex } from "viem";
import { z } from "zod";

export const hexString = z.string().regex(/^0x[0-9a-fA-F]*$/, "expected 0x-prefixed hex");
const hexPattern = (re: RegExp, message: string) =>
  z.custom<`0x${string}`>((v) => typeof v === "string" && re.test(v), message);

export const hex32 = hexPattern(/^0x[0-9a-fA-F]{64}$/, "expected 32-byte hex");
export const addressSchema = hexPattern(/^0x[0-9a-fA-F]{40}$/, "expected address");
export const signatureSchema = hexPattern(/^0x[0-9a-fA-F]{130}$/, "expected 65-byte signature");
export const usdString = z.string().regex(/^\d+(\.\d{1,6})?$/, "expected a decimal USD string");
export const isoString = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "expected an ISO-8601 timestamp");

export const b64u = {
  encode: (bytes: Uint8Array): string => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  },
  decode: (s: string): Uint8Array => {
    if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("invalid base64url");
    return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  },
};

/** Normalizes chain ids that arrive as number, bigint, decimal string or hex string (HSP quirk). */
export function normalizeChainId(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "bigint" && value > 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
  if (typeof value === "string") {
    const s = value.trim();
    if (/^0x[0-9a-fA-F]+$/.test(s)) return normalizeChainId(BigInt(s));
    if (/^\d+$/.test(s)) return normalizeChainId(BigInt(s));
    // CAIP-2 "eip155:11155111"
    const m = /^eip155:(\d+)$/.exec(s);
    if (m?.[1]) return normalizeChainId(BigInt(m[1]));
  }
  throw new Error(`Cannot normalize chain id from ${JSON.stringify(String(value))}`);
}

/** UUIDv7 (RFC 9562): 48-bit Unix ms timestamp, version 7, variant 10, 74 random bits. */
export function uuidv7(now: number = Date.now()): string {
  const b = randomBytes(16);
  const ts = BigInt(now);
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = bytesToHex(b).slice(2);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function sameAddress(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

export function shortHex(h: string, n = 6): string {
  return h.length <= 2 + 2 * n ? h : `${h.slice(0, 2 + n)}…${h.slice(-n)}`;
}
