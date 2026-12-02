import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { bytesToHex, concatBytes, type Hex, hexToBytes, stringToBytes } from "viem";
import { z } from "zod";
import { canonicalize } from "./canonical";
import { b64u, hex32 } from "./util";

export const ENVELOPE_ALG = "X25519-HKDF-SHA256/XChaCha20-Poly1305" as const;

const b64uString = z.string().regex(/^[A-Za-z0-9_-]+$/);

export const EnvelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal(ENVELOPE_ALG),
  recordId: hex32,
  epk: b64uString,
  nonce: b64uString,
  ct: b64uString,
  recipients: z.array(z.object({ kid: z.string().min(1), wnonce: b64uString, wk: b64uString })).min(1),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

export class EnvelopeError extends Error {
  override name = "EnvelopeError";
}

export type Recipient = { kid: string; publicKey: Hex | Uint8Array };

const toBytes32 = (k: Hex | Uint8Array, what: string): Uint8Array => {
  const b = typeof k === "string" ? hexToBytes(k) : k;
  if (b.length !== 32) throw new EnvelopeError(`${what} must be 32 bytes`);
  return b;
};

/** X25519 public key (32 bytes, hex) for a 32-byte secret - the value registered on-chain as `encryptionKey`. */
export function x25519PublicKey(secretKey: Hex | Uint8Array): Hex {
  return bytesToHex(x25519.getPublicKey(toBytes32(secretKey, "secret key")));
}

export function generateX25519SecretKey(): Hex {
  return bytesToHex(x25519.utils.randomSecretKey());
}

const contentAad = (recordId: string) => stringToBytes(`travelpass/v1|${recordId.toLowerCase()}`);
const wrapAad = (kid: string, recordId: string) => stringToBytes(`travelpass/v1/wrap|${kid}|${recordId.toLowerCase()}`);
const kek = (shared: Uint8Array, epk: Uint8Array, recipientPub: Uint8Array) =>
  hkdf(sha256, shared, concatBytes([epk, recipientPub]), stringToBytes("travelpass/v1/kek"), 32);

/**
 * Seals `payload` (canonical JSON) for several recipients (SDD §6.2). A random content key encrypts
 * the payload once; the key is wrapped per recipient with an X25519-HKDF key-encryption key.
 * `recordId` is bound as associated data of both layers.
 */
export function sealJson(payload: unknown, recordId: Hex, recipients: Recipient[]): Envelope {
  if (recipients.length === 0) throw new EnvelopeError("at least one recipient is required");
  const kids = new Set(recipients.map((r) => r.kid));
  if (kids.size !== recipients.length) throw new EnvelopeError("duplicate recipient kid");
  const cek = randomBytes(32);
  const nonce = randomBytes(24);
  const ct = xchacha20poly1305(cek, nonce, contentAad(recordId)).encrypt(stringToBytes(canonicalize(payload)));
  const eph = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(eph);
  return {
    v: 1,
    alg: ENVELOPE_ALG,
    recordId,
    epk: b64u.encode(epk),
    nonce: b64u.encode(nonce),
    ct: b64u.encode(ct),
    recipients: recipients.map((r) => {
      const pub = toBytes32(r.publicKey, `public key of ${r.kid}`);
      const wnonce = randomBytes(24);
      const wk = xchacha20poly1305(kek(x25519.getSharedSecret(eph, pub), epk, pub), wnonce, wrapAad(r.kid, recordId));
      return { kid: r.kid, wnonce: b64u.encode(wnonce), wk: b64u.encode(wk.encrypt(cek)) };
    }),
  };
}

/** Opens an envelope as recipient `kid`. Throws on a wrong key, tampered ciphertext/recordId or missing kid. */
export function openJson<T = unknown>(envelope: Envelope, kid: string, secretKey: Hex | Uint8Array): T {
  const env = EnvelopeSchema.parse(envelope);
  const r = env.recipients.find((x) => x.kid === kid);
  if (!r) throw new EnvelopeError(`envelope has no recipient "${kid}"`);
  const sk = toBytes32(secretKey, "secret key");
  const pub = x25519.getPublicKey(sk);
  const epk = b64u.decode(env.epk);
  try {
    const cek = xchacha20poly1305(
      kek(x25519.getSharedSecret(sk, epk), epk, pub),
      b64u.decode(r.wnonce),
      wrapAad(kid, env.recordId),
    ).decrypt(b64u.decode(r.wk));
    const pt = xchacha20poly1305(cek, b64u.decode(env.nonce), contentAad(env.recordId)).decrypt(b64u.decode(env.ct));
    return JSON.parse(new TextDecoder().decode(pt)) as T;
  } catch (e) {
    throw new EnvelopeError(`cannot open envelope as "${kid}": ${(e as Error).message}`);
  }
}
