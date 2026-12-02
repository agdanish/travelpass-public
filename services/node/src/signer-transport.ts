import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isPayerSignerEndpointUrl } from "@travelpass/config";
import { sameAddress } from "@travelpass/core";
import { type Address, type Hex, type LocalAccount, recoverMessageAddress } from "viem";

/**
 * Mutually authenticated coordinator ⇄ payer-signer transport (v1).
 *
 * Request: the coordinator signs (EIP-191) a canonical string binding the signer's pinned transport identity
 * (audience), method, path, millisecond timestamp, a 32-byte random nonce and the SHA-256 of the exact body
 * bytes. The signer accepts only its pinned coordinator identity, rejects timestamps outside ±maxSkewMs,
 * and claims each nonce once in a durable cache (claimed only after the signature verifies, so an
 * unauthenticated client cannot fill it). Response: the signer signs the HTTP status, the request nonce,
 * the client identity and the SHA-256 of the exact response body with its transport key. The coordinator
 * accepts a response only when it recovers to the pinned signer identity and echoes its own nonce.
 *
 * No credential travels on the wire, so the channel never needs a bearer secret. These keys confer no
 * payment authority: the payer key stays in the signer, and every request is still re-verified there.
 */
export const TRANSPORT_HEADERS = {
  client: "x-travelpass-client",
  timestamp: "x-travelpass-timestamp",
  nonce: "x-travelpass-nonce",
  signature: "x-travelpass-signature",
  responseSignature: "x-travelpass-response-signature",
} as const;
export const DEFAULT_MAX_SKEW_MS = 30_000;
const NONCE = /^0x[0-9a-f]{64}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;

export const sha256Hex = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

export function requestMessage(o: {
  audience: Address;
  method: string;
  path: string;
  timestamp: number;
  nonce: string;
  body: Uint8Array | string;
}) {
  return [
    "TravelPass payer-signer request v1",
    `audience:${o.audience.toLowerCase()}`,
    `method:${o.method.toUpperCase()}`,
    `path:${o.path}`,
    `timestamp:${o.timestamp}`,
    `nonce:${o.nonce}`,
    `body-sha256:${sha256Hex(o.body)}`,
  ].join("\n");
}
export function responseMessage(o: { client: Address; nonce: string; status: number; body: Uint8Array | string }) {
  return [
    "TravelPass payer-signer response v1",
    `client:${o.client.toLowerCase()}`,
    `request-nonce:${o.nonce}`,
    `status:${o.status}`,
    `body-sha256:${sha256Hex(o.body)}`,
  ].join("\n");
}

export async function signTransportRequest(
  client: LocalAccount,
  o: { audience: Address; method: string; path: string; body: string; now?: number; nonce?: string },
): Promise<Record<string, string>> {
  const timestamp = o.now ?? Date.now();
  const nonce = o.nonce ?? `0x${randomBytes(32).toString("hex")}`;
  const signature = await client.signMessage({ message: requestMessage({ ...o, timestamp, nonce }) });
  return {
    [TRANSPORT_HEADERS.client]: client.address,
    [TRANSPORT_HEADERS.timestamp]: String(timestamp),
    [TRANSPORT_HEADERS.nonce]: nonce,
    [TRANSPORT_HEADERS.signature]: signature,
  };
}

/** Durable single-use nonce store. `claim` must be atomic: true exactly once per nonce until it expires. */
export interface TransportNonceStore {
  claim(nonce: string, expiresAtMs: number, nowMs: number): boolean;
}
export class MemoryNonceStore implements TransportNonceStore {
  private readonly seen = new Map<string, number>();
  claim(nonce: string, expiresAtMs: number, nowMs: number) {
    for (const [n, exp] of this.seen) if (exp < nowMs) this.seen.delete(n);
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, expiresAtMs);
    return true;
  }
}

export type TransportRefusal =
  | "TRANSPORT_AUTH_REQUIRED"
  | "TRANSPORT_UNKNOWN_CLIENT"
  | "TRANSPORT_STALE"
  | "TRANSPORT_BAD_SIGNATURE"
  | "TRANSPORT_REPLAY";
export type TransportVerdict = { ok: true; client: Address; nonce: string } | { ok: false; code: TransportRefusal };

type HeaderBag = Record<string, string | string[] | undefined>;
const one = (h: HeaderBag, name: string) => {
  const v = h[name];
  return typeof v === "string" ? v : undefined;
};

export async function verifyTransportRequest(o: {
  headers: HeaderBag;
  method: string;
  path: string;
  body: Uint8Array | string;
  audience: Address;
  pinnedClient: Address;
  nonces: TransportNonceStore;
  nowMs: number;
  maxSkewMs?: number;
}): Promise<TransportVerdict> {
  const skew = o.maxSkewMs ?? DEFAULT_MAX_SKEW_MS;
  const client = one(o.headers, TRANSPORT_HEADERS.client);
  const ts = one(o.headers, TRANSPORT_HEADERS.timestamp);
  const nonce = one(o.headers, TRANSPORT_HEADERS.nonce);
  const signature = one(o.headers, TRANSPORT_HEADERS.signature);
  if (!client || !ts || !nonce || !signature) return { ok: false, code: "TRANSPORT_AUTH_REQUIRED" };
  if (!/^0x[0-9a-fA-F]{40}$/.test(client) || !sameAddress(client, o.pinnedClient))
    return { ok: false, code: "TRANSPORT_UNKNOWN_CLIENT" };
  if (!/^\d{1,16}$/.test(ts) || !NONCE.test(nonce) || !SIGNATURE.test(signature))
    return { ok: false, code: "TRANSPORT_AUTH_REQUIRED" };
  const timestamp = Number(ts);
  if (Math.abs(o.nowMs - timestamp) > skew) return { ok: false, code: "TRANSPORT_STALE" };
  let recovered: Address;
  try {
    recovered = await recoverMessageAddress({
      message: requestMessage({ audience: o.audience, method: o.method, path: o.path, timestamp, nonce, body: o.body }),
      signature: signature as Hex,
    });
  } catch {
    return { ok: false, code: "TRANSPORT_BAD_SIGNATURE" };
  }
  if (!sameAddress(recovered, o.pinnedClient)) return { ok: false, code: "TRANSPORT_BAD_SIGNATURE" };
  // Any accepted request satisfies |timestamp − now| ≤ skew, so a nonce can be forgotten once timestamp + skew
  // has passed: a replay after that point is refused as stale.
  if (!o.nonces.claim(nonce, timestamp + skew, o.nowMs)) return { ok: false, code: "TRANSPORT_REPLAY" };
  return { ok: true, client: o.pinnedClient, nonce };
}

export async function verifyTransportResponse(o: {
  signature: string | undefined;
  pinnedSigner: Address;
  client: Address;
  nonce: string;
  status: number;
  body: Uint8Array | string;
}): Promise<boolean> {
  if (!o.signature || !SIGNATURE.test(o.signature)) return false;
  try {
    const recovered = await recoverMessageAddress({
      message: responseMessage({ client: o.client, nonce: o.nonce, status: o.status, body: o.body }),
      signature: o.signature as Hex,
    });
    return sameAddress(recovered, o.pinnedSigner);
  } catch {
    return false;
  }
}

/** Loopback HTTP (default) or an exact HTTPS origin; plain HTTP is never accepted for a non-loopback host. */
export const isPayerSignerEndpoint = isPayerSignerEndpointUrl;

const MAX_RESPONSE_BYTES = 1_048_576;
/** Minimal HTTP(S) client: no redirects, bounded body, optional private CA for the signer's TLS certificate. */
export function transportFetch(
  url: URL,
  o: { method: string; headers: Record<string, string>; body?: string; ca?: string; timeoutMs: number },
): Promise<{ status: number; headers: HeaderBag; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const options = {
      method: o.method,
      headers: { ...o.headers, ...(o.body !== undefined ? { "content-length": Buffer.byteLength(o.body) } : {}) },
      timeout: o.timeoutMs,
      ...(url.protocol === "https:" && o.ca ? { ca: o.ca } : {}),
    };
    const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, options, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_RESPONSE_BYTES) {
          req.destroy(new Error("response too large"));
          return;
        }
        chunks.push(c);
      });
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers as HeaderBag, body: Buffer.concat(chunks) }),
      );
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}
