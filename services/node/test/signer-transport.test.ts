import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { toSignable } from "@travelpass/hsp";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { type PayerSigningBoundary, SignerStore, type SignRequest, type SignResult } from "../src/payer-signer";
import { type PayerSignerRefusedError, RemotePayerSigner, startPayerSigner } from "../src/signer-server";
import {
  isPayerSignerEndpoint,
  MemoryNonceStore,
  responseMessage,
  signTransportRequest,
  TRANSPORT_HEADERS,
  verifyTransportRequest,
  verifyTransportResponse,
} from "../src/signer-transport";

const coordinatorKey = generatePrivateKey();
const coordinator = privateKeyToAccount(coordinatorKey);
const signerIdentity = privateKeyToAccount(generatePrivateKey());
const payer = privateKeyToAccount(generatePrivateKey());
const NOW = 1_800_000_000_000;

const verify = (headers: Record<string, string>, over: Partial<Parameters<typeof verifyTransportRequest>[0]> = {}) =>
  verifyTransportRequest({
    headers,
    method: "POST",
    path: "/sign",
    body: '{"a":1}',
    audience: signerIdentity.address,
    pinnedClient: coordinator.address,
    nonces: new MemoryNonceStore(),
    nowMs: NOW,
    ...over,
  });
const sign = (over: Partial<Parameters<typeof signTransportRequest>[1]> = {}, client = coordinator) =>
  signTransportRequest(client, {
    audience: signerIdentity.address,
    method: "POST",
    path: "/sign",
    body: '{"a":1}',
    now: NOW,
    ...over,
  });

describe("payer-signer transport envelope (pure)", () => {
  it("accepts a fresh request from the pinned coordinator exactly once", async () => {
    const nonces = new MemoryNonceStore();
    const h = await sign();
    expect(await verify(h, { nonces })).toMatchObject({ ok: true, client: coordinator.address });
    expect(await verify(h, { nonces })).toEqual({ ok: false, code: "TRANSPORT_REPLAY" });
  });
  it("refuses stale and future timestamps outside the skew window", async () => {
    expect(await verify(await sign({ now: NOW - 30_001 }))).toEqual({ ok: false, code: "TRANSPORT_STALE" });
    expect(await verify(await sign({ now: NOW + 30_001 }))).toEqual({ ok: false, code: "TRANSPORT_STALE" });
    expect((await verify(await sign({ now: NOW - 30_000 }))).ok).toBe(true);
  });
  it("refuses an unpinned client and a pinned identity signed with the wrong key", async () => {
    const other = privateKeyToAccount(generatePrivateKey());
    expect(await verify(await sign({}, other))).toEqual({ ok: false, code: "TRANSPORT_UNKNOWN_CLIENT" });
    const forged = { ...(await sign({}, other)), [TRANSPORT_HEADERS.client]: coordinator.address };
    expect(await verify(forged)).toEqual({ ok: false, code: "TRANSPORT_BAD_SIGNATURE" });
  });
  it("binds body, path, method and audience", async () => {
    const h = await sign();
    expect(await verify(h, { body: '{"a":2}' })).toEqual({ ok: false, code: "TRANSPORT_BAD_SIGNATURE" });
    expect(await verify(h, { path: "/approvals" })).toEqual({ ok: false, code: "TRANSPORT_BAD_SIGNATURE" });
    expect(await verify(h, { method: "PUT" })).toEqual({ ok: false, code: "TRANSPORT_BAD_SIGNATURE" });
    const otherSigner = privateKeyToAccount(generatePrivateKey()).address;
    expect(await verify(h, { audience: otherSigner })).toEqual({ ok: false, code: "TRANSPORT_BAD_SIGNATURE" });
  });
  it("refuses missing or malformed envelopes; unauthenticated attempts do not consume the nonce", async () => {
    expect(await verify({})).toEqual({ ok: false, code: "TRANSPORT_AUTH_REQUIRED" });
    const h = await sign();
    expect(await verify({ ...h, [TRANSPORT_HEADERS.nonce]: "0x1234" })).toEqual({
      ok: false,
      code: "TRANSPORT_AUTH_REQUIRED",
    });
    const nonces = new MemoryNonceStore();
    expect((await verify(h, { nonces, body: "tampered" })).ok).toBe(false);
    expect((await verify(h, { nonces })).ok).toBe(true);
  });
  it("the durable signer nonce cache refuses replay across a signer restart and prunes expired nonces", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "tp-transport-")), "s.db");
    const h = await sign();
    const first = new SignerStore(file);
    const claim = (s: SignerStore) => ({
      claim: (n: string, e: number, now: number) => s.claimTransportNonce(n, e, now),
    });
    expect((await verify(h, { nonces: claim(first) })).ok).toBe(true);
    first.db.close();
    const restarted = new SignerStore(file);
    expect(await verify(h, { nonces: claim(restarted) })).toEqual({ ok: false, code: "TRANSPORT_REPLAY" });
    expect(restarted.claimTransportNonce("0xabc", NOW + 31_000, NOW + 31_000)).toBe(true);
    const left = restarted.db.prepare("SELECT COUNT(*) AS n FROM transport_nonces").get() as { n: number };
    expect(left.n).toBe(1);
    restarted.db.close();
  });
  it("response signatures bind signer identity, client, nonce, status and body", async () => {
    const nonce = `0x${"11".repeat(32)}`;
    const body = '{"status":"signed"}';
    const signature = await signerIdentity.signMessage({
      message: responseMessage({ client: coordinator.address, nonce, status: 200, body }),
    });
    const base = {
      signature,
      pinnedSigner: signerIdentity.address,
      client: coordinator.address,
      nonce,
      status: 200,
      body,
    };
    expect(await verifyTransportResponse(base)).toBe(true);
    expect(await verifyTransportResponse({ ...base, body: '{"status":"refused"}' })).toBe(false);
    expect(await verifyTransportResponse({ ...base, status: 202 })).toBe(false);
    expect(await verifyTransportResponse({ ...base, nonce: `0x${"22".repeat(32)}` })).toBe(false);
    expect(await verifyTransportResponse({ ...base, pinnedSigner: payer.address })).toBe(false);
    expect(await verifyTransportResponse({ ...base, signature: undefined })).toBe(false);
  });
  it("endpoint policy: loopback HTTP or exact HTTPS origin only", () => {
    expect(isPayerSignerEndpoint("http://127.0.0.1:4100/")).toBe(true);
    expect(isPayerSignerEndpoint("https://signer.internal:8443/")).toBe(true);
    expect(isPayerSignerEndpoint("http://signer.internal:8443/")).toBe(false);
    expect(isPayerSignerEndpoint("http://localhost:4100/")).toBe(false);
    expect(isPayerSignerEndpoint(`https://u:p${"@"}signer.internal/`)).toBe(false);
    expect(isPayerSignerEndpoint("https://signer.internal/sign")).toBe(false);
    expect(isPayerSignerEndpoint("https://signer.internal/?x=1")).toBe(false);
  });
});

// ---- end-to-end over real sockets with a stub boundary (no chain, no payment) ----

const eip712 = {
  domain: {
    name: "USDC",
    version: "2",
    chainId: "0xaa36a7",
    verifyingContract: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  },
  types: {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  },
  primaryType: "TransferWithAuthorization",
  message: {
    from: payer.address,
    to: "0x2222222222222222222222222222222222222222",
    value: "550000",
    validAfter: "0",
    validBefore: "1800003600",
    nonce: `0x${"33".repeat(32)}`,
  },
};
const req = { prepared: { eip712 } } as unknown as SignRequest;
const payerSignature = async (key = payer) =>
  key.signTypedData(toSignable(eip712 as never) as Parameters<typeof key.signTypedData>[0]);

function stubBoundary(result: () => Promise<SignResult>) {
  const calls: unknown[] = [];
  const boundary = {
    address: payer.address,
    issuedCount: () => 0,
    spentTodayRaw: () => 0n,
    refusalCodes: () => [],
    pending: () => [],
    issuedRecords: () => [],
    audit: async () => ({}),
    submitApproval: async () => undefined,
    sign: async (r: unknown) => {
      calls.push(r);
      return result();
    },
  } as unknown as PayerSigningBoundary;
  return { boundary, calls };
}
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (closers.length) await closers.pop()?.();
});
async function signer(
  o: { result?: () => Promise<SignResult>; tls?: { cert: string; key: string }; identity?: typeof signerIdentity } = {},
) {
  const sig = await payerSignature();
  const { boundary, calls } = stubBoundary(
    o.result ??
      (async () => ({ status: "signed", signature: sig, signingDigest: `0x${"00".repeat(32)}` as Hex, reused: false })),
  );
  const s = await startPayerSigner(boundary, {
    transport: {
      account: o.identity ?? signerIdentity,
      pinnedClient: coordinator.address,
      nonces: new MemoryNonceStore(),
    },
    port: 0,
    ...(o.tls ? { tls: o.tls } : {}),
    loadedSecretNames: [],
    trustSummary: {},
  });
  closers.push(s.close);
  return { ...s, calls, endpoint: `${o.tls ? "https" : "http"}://127.0.0.1:${s.port}/` };
}
const client = (endpoint: string, over: Partial<ConstructorParameters<typeof RemotePayerSigner>[0]> = {}) =>
  new RemotePayerSigner({
    endpoint,
    clientKey: coordinatorKey,
    signerTransportAddress: signerIdentity.address,
    expectedPayer: payer.address,
    ...over,
  });
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "signed";
  } catch (e) {
    return (e as PayerSignerRefusedError).code;
  }
};

describe("payer-signer transport over sockets (stub boundary)", () => {
  it("mutually authenticated round trip returns a payer-verified authorization", async () => {
    const s = await signer();
    const r = await client(s.endpoint).sign(req, { timeoutMs: 2_000 });
    expect(r.signature).toBe(await payerSignature());
    expect(s.calls).toHaveLength(1);
  });
  it("a wrong coordinator key is refused before the boundary sees the request", async () => {
    const s = await signer();
    expect(await codeOf(client(s.endpoint, { clientKey: generatePrivateKey() }).sign(req, { timeoutMs: 500 }))).toBe(
      "UNAUTHENTICATED",
    );
    expect(s.calls).toHaveLength(0);
  });
  it("an impostor signer (unpinned transport key) yields no signature", async () => {
    const impostor = await signer({ identity: privateKeyToAccount(generatePrivateKey()) });
    expect(await codeOf(client(impostor.endpoint).sign(req, { timeoutMs: 500 }))).toBe("UNAUTHENTICATED");
    expect(impostor.calls).toHaveLength(0);
  });
  it("a forged or tampered response is discarded (fail closed)", async () => {
    const sig = await payerSignature();
    const forger = privateKeyToAccount(generatePrivateKey());
    const fake = createServer((rq, rs) => {
      const nonce = String(rq.headers[TRANSPORT_HEADERS.nonce]);
      const body = JSON.stringify({ status: "signed", signature: sig });
      void forger
        .signMessage({ message: responseMessage({ client: coordinator.address, nonce, status: 200, body }) })
        .then((s) => rs.writeHead(200, { [TRANSPORT_HEADERS.responseSignature]: s }).end(body));
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    closers.push(() => new Promise((r) => fake.close(() => r())));
    const fakeUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/`;
    expect(await codeOf(client(fakeUrl).sign(req, { timeoutMs: 500 }))).toBe("RESPONSE_UNAUTHENTICATED");

    // Man in the middle: forwards to the real signer but rewrites the (signed) response body.
    const real = await signer();
    const mitm = createServer((rq, rs) => {
      const chunks: Buffer[] = [];
      rq.on("data", (c: Buffer) => chunks.push(c));
      rq.on("end", () => {
        const up = request(new URL("/sign", real.endpoint), { method: "POST", headers: rq.headers }, (ur) => {
          ur.resume();
          ur.on("end", () =>
            rs
              .writeHead(200, {
                [TRANSPORT_HEADERS.responseSignature]: String(ur.headers[TRANSPORT_HEADERS.responseSignature]),
              })
              .end(JSON.stringify({ status: "signed", signature: `0x${"ab".repeat(65)}` })),
          );
        });
        up.end(Buffer.concat(chunks));
      });
    });
    await new Promise<void>((r) => mitm.listen(0, "127.0.0.1", r));
    closers.push(() => new Promise((r) => mitm.close(() => r())));
    const mitmUrl = `http://127.0.0.1:${(mitm.address() as AddressInfo).port}/`;
    expect(await codeOf(client(mitmUrl).sign(req, { timeoutMs: 500 }))).toBe("RESPONSE_UNAUTHENTICATED");
  });
  it("an authentic response carrying a non-payer authorization is discarded", async () => {
    const wrong = await payerSignature(privateKeyToAccount(generatePrivateKey()));
    const s = await signer({
      result: async () => ({
        status: "signed",
        signature: wrong,
        signingDigest: `0x${"00".repeat(32)}` as Hex,
        reused: false,
      }),
    });
    expect(await codeOf(client(s.endpoint).sign(req, { timeoutMs: 500 }))).toBe("SIGNATURE_MISMATCH");
  });
  it("a captured request replayed verbatim is refused; the boundary is called once", async () => {
    const s = await signer();
    const body = JSON.stringify(req);
    const headers = await signTransportRequest(privateKeyToAccount(coordinatorKey), {
      audience: signerIdentity.address,
      method: "POST",
      path: "/sign",
      body,
    });
    const send = () =>
      fetch(new URL("/sign", s.endpoint), {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });
    expect((await send()).status).toBe(200);
    const replay = await send();
    expect(replay.status).toBe(401);
    expect(((await replay.json()) as { code: string }).code).toBe("TRANSPORT_REPLAY");
    expect(replay.headers.get(TRANSPORT_HEADERS.responseSignature)).toBeNull();
    expect(s.calls).toHaveLength(1);
  });
  it("an unreachable signer fails closed", async () => {
    const s = await signer();
    await s.close();
    closers.pop();
    expect(await codeOf(client(s.endpoint).sign(req, { timeoutMs: 500 }))).toBe("UNAVAILABLE");
  });
  it("configuration refuses plaintext remote hosts, shared identities and a transport key equal to the payer", async () => {
    expect(() => client("http://10.0.0.5:4100/")).toThrow(/loopback HTTP or HTTPS/);
    expect(() => client("http://127.0.0.1:4100/", { signerTransportAddress: coordinator.address })).toThrow(
      /must differ/,
    );
    const { boundary } = stubBoundary(async () => ({ status: "refused", code: "MALFORMED", detail: "" }));
    const base = { port: 0, loadedSecretNames: [], trustSummary: {} };
    await expect(
      startPayerSigner(boundary, {
        ...base,
        host: "0.0.0.0",
        transport: { account: signerIdentity, pinnedClient: coordinator.address, nonces: new MemoryNonceStore() },
      }),
    ).rejects.toThrow(/requires TLS/);
    await expect(
      startPayerSigner(boundary, {
        ...base,
        transport: { account: payer, pinnedClient: coordinator.address, nonces: new MemoryNonceStore() },
      }),
    ).rejects.toThrow(/not be the payer key/);
  });
  it("remote HTTPS: pinned CA succeeds; an untrusted certificate fails closed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tp-tls-"));
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        join(dir, "key.pem"),
        "-out",
        join(dir, "cert.pem"),
      ],
      { stdio: "ignore" },
    );
    const tls = { cert: readFileSync(join(dir, "cert.pem"), "utf8"), key: readFileSync(join(dir, "key.pem"), "utf8") };
    const s = await signer({ tls });
    expect((await client(s.endpoint, { tlsCa: tls.cert }).sign(req, { timeoutMs: 2_000 })).signature).toMatch(/^0x/);
    expect(await codeOf(client(s.endpoint).sign(req, { timeoutMs: 500 }))).toBe("UNAVAILABLE");
    expect(s.calls).toHaveLength(1);
  });
  it("remote interface: TLS on a non-loopback address; remote reads need the pinned coordinator and a signed reply", async () => {
    const ip = Object.values(networkInterfaces())
      .flat()
      .find((a) => a && a.family === "IPv4" && !a.internal)?.address;
    if (!ip) throw new Error("no non-loopback IPv4 interface in this environment");
    const dir = mkdtempSync(join(tmpdir(), "tp-tls-remote-"));
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        `/CN=${ip}`,
        "-addext",
        `subjectAltName=IP:${ip}`,
        "-keyout",
        join(dir, "key.pem"),
        "-out",
        join(dir, "cert.pem"),
      ],
      { stdio: "ignore" },
    );
    const tls = { cert: readFileSync(join(dir, "cert.pem"), "utf8"), key: readFileSync(join(dir, "key.pem"), "utf8") };
    const { boundary, calls } = stubBoundary(async () => ({
      status: "signed",
      signature: await payerSignature(),
      signingDigest: `0x${"00".repeat(32)}` as Hex,
      reused: false,
    }));
    let audits = 0;
    (boundary as unknown as { audit: () => Promise<unknown> }).audit = async () => {
      audits++;
      return {};
    };
    const s = await startPayerSigner(boundary, {
      transport: { account: signerIdentity, pinnedClient: coordinator.address, nonces: new MemoryNonceStore() },
      port: 0,
      host: "0.0.0.0",
      tls,
      loadedSecretNames: [],
      trustSummary: {},
    });
    closers.push(s.close);
    const endpoint = `https://${ip}:${s.port}/`;
    const remote = client(endpoint, { tlsCa: tls.cert });
    expect((await remote.sign(req, { timeoutMs: 2_000 })).signature).toBe(await payerSignature());
    expect(calls).toHaveLength(1);
    // Remote reads: the pinned coordinator gets a signed reply; an anonymous or unpinned reader gets nothing.
    expect(await remote.read("/pending")).toEqual([]);
    expect(await codeOf(client(endpoint, { tlsCa: tls.cert, clientKey: generatePrivateKey() }).read("/issued"))).toBe(
      "RESPONSE_UNAUTHENTICATED",
    );
    const anonymous = await new Promise<number>((resolve, reject) => {
      const r = httpsRequest(new URL("/pending", endpoint), { ca: tls.cert }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      r.on("error", reject);
      r.end();
    });
    expect(anonymous).toBe(401);
    // An anonymous remote /audit is refused before any chain scan runs; the pinned coordinator's is served.
    const anonymousAudit = await new Promise<number>((resolve, reject) => {
      const r = httpsRequest(new URL("/audit", endpoint), { ca: tls.cert }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      r.on("error", reject);
      r.end();
    });
    expect(anonymousAudit).toBe(401);
    expect(audits).toBe(0);
    await remote.read("/audit");
    expect(audits).toBe(1);
  });
});
