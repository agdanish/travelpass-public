import { bytesToHex } from "viem";
import { describe, expect, it } from "vitest";
import { CanonicalJsonError, canonicalHash, canonicalize } from "../src/canonical";
import { type Envelope, EnvelopeError, openJson, sealJson, x25519PublicKey } from "../src/envelope";
import { recordIdFor } from "../src/hashes";
import { b64u } from "../src/util";
import { key } from "./fixtures";

describe("canonical JSON", () => {
  it("sorts keys recursively and strips whitespace", () => {
    expect(canonicalize({ b: 1, a: { d: [3, { z: true, y: null }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":null,"z":true}]},"b":1}',
    );
  });

  it("keeps Korean text as UTF-8 and hashes it stably", () => {
    const v = { name: "미래로보틱스 주식회사", rep: "김지호" };
    expect(canonicalize(v)).toBe('{"name":"미래로보틱스 주식회사","rep":"김지호"}');
    expect(canonicalHash(v)).toBe(canonicalHash({ rep: "김지호", name: "미래로보틱스 주식회사" }));
  });

  it("rejects floats, NaN, bigint, undefined array items and non-plain objects", () => {
    expect(() => canonicalize({ a: 1.5 })).toThrow(CanonicalJsonError);
    expect(() => canonicalize({ a: Number.NaN })).toThrow(CanonicalJsonError);
    expect(() => canonicalize({ a: 10n })).toThrow(/bigint/);
    expect(() => canonicalize([1, undefined])).toThrow(/undefined/);
    expect(() => canonicalize(undefined)).toThrow(/undefined/);
    expect(() => canonicalize({ d: new Date(0) })).toThrow(/plain objects/);
    expect(() => canonicalize({ a: 2 ** 60 })).toThrow(/safe integers/);
  });

  it("omits undefined properties so hashes survive a JSON round-trip", () => {
    const local = { a: 1, b: undefined, c: { d: undefined, e: "x" } };
    const remote = JSON.parse(JSON.stringify(local));
    expect(canonicalHash(local)).toBe(canonicalHash(remote));
  });
});

describe("envelope (X25519-HKDF-SHA256 / XChaCha20-Poly1305)", () => {
  const sk = { HARBOUR: key("x-harbour"), REGULATOR: key("x-regulator"), HANGANG: key("x-hangang") };
  const recordId = recordIdFor("flow-1");
  const recipients = (Object.keys(sk) as (keyof typeof sk)[]).map((kid) => ({
    kid,
    publicKey: x25519PublicKey(sk[kid]),
  }));
  const payload = { originator: "Mirae Robotics (fictional)", amountUsd6: "500000", 한글: "확인" };

  it("every recipient opens the same payload", () => {
    const env = sealJson(payload, recordId, recipients);
    for (const kid of Object.keys(sk) as (keyof typeof sk)[]) expect(openJson(env, kid, sk[kid])).toEqual(payload);
    expect(env.recipients.map((r) => r.kid)).toEqual(["HARBOUR", "REGULATOR", "HANGANG"]);
  });

  it("throws on a wrong key, a missing kid, tampered ciphertext and tampered recordId", () => {
    const env = sealJson(payload, recordId, recipients);
    expect(() => openJson(env, "HARBOUR", sk.REGULATOR)).toThrow(EnvelopeError);
    expect(() => openJson(env, "OTHER", sk.HARBOUR)).toThrow(/no recipient/);
    const ct = b64u.decode(env.ct);
    ct[0] = (ct[0] ?? 0) ^ 1;
    expect(() => openJson({ ...env, ct: b64u.encode(ct) }, "HARBOUR", sk.HARBOUR)).toThrow(EnvelopeError);
    const other: Envelope = { ...env, recordId: recordIdFor("flow-2") };
    expect(() => openJson(other, "HARBOUR", sk.HARBOUR)).toThrow(EnvelopeError);
  });

  it("uses fresh randomness per seal and rejects duplicate recipients", () => {
    const a = sealJson(payload, recordId, recipients);
    const b = sealJson(payload, recordId, recipients);
    expect(a.ct).not.toBe(b.ct);
    expect(a.epk).not.toBe(b.epk);
    expect(() => sealJson(payload, recordId, [recipients[0]!, recipients[0]!])).toThrow(/duplicate/);
    expect(() => sealJson(payload, recordId, [])).toThrow(/at least one/);
  });

  it("derives a 32-byte public key deterministically", () => {
    expect(x25519PublicKey(sk.HARBOUR)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(x25519PublicKey(sk.HARBOUR)).toBe(x25519PublicKey(sk.HARBOUR));
    expect(() => x25519PublicKey(bytesToHex(new Uint8Array(31)))).toThrow(/32 bytes/);
  });
});
