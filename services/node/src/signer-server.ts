import { createServer, type IncomingMessage } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { sameAddress } from "@travelpass/core";
import { toSignable } from "@travelpass/hsp";
import express, { type Request, type Response } from "express";
import { type Address, type Hex, type LocalAccount, recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type {
  AuthorizationStatus,
  OwnerApproval,
  PayerSigner,
  PayerSigningBoundary,
  SignedResult,
  SignRequest,
  SignResult,
} from "./payer-signer";
import {
  DEFAULT_MAX_SKEW_MS,
  isPayerSignerEndpoint,
  responseMessage,
  signTransportRequest,
  TRANSPORT_HEADERS,
  type TransportNonceStore,
  transportFetch,
  verifyTransportRequest,
  verifyTransportResponse,
} from "./signer-transport";
import { toJson } from "./store";

export type SignerTransportIdentity = {
  /** The signer's own transport key. It signs responses only; it is never the payer key. */
  account: LocalAccount;
  /** The single coordinator identity this signer accepts requests from. */
  pinnedClient: Address;
  nonces: TransportNonceStore;
  maxSkewMs?: number;
  nowMs?: () => number;
};

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const fromLoopback = (req: IncomingMessage) => LOOPBACK.has(req.socket.remoteAddress ?? "");

/**
 * Standalone payer-signer listener. Loopback HTTP by default; any other bind address requires TLS.
 * `/sign` requires a request signed by the pinned coordinator identity (fresh timestamp, single-use nonce,
 * exact body hash) and every authenticated response is signed by the signer's transport key. That identity
 * confers no authority: every request is independently re-verified by the boundary.
 * `/approvals` is authenticated by the owner's EIP-712 signature against the signer-pinned approver key.
 */
export async function startPayerSigner(
  boundary: PayerSigningBoundary,
  o: {
    transport: SignerTransportIdentity;
    port: number;
    host?: string;
    tls?: { cert: string; key: string };
    loadedSecretNames: string[];
    trustSummary: Record<string, unknown>;
  },
) {
  const t = o.transport;
  const host = o.host ?? "127.0.0.1";
  if (host !== "127.0.0.1" && !o.tls) throw new Error("a non-loopback payer signer listener requires TLS");
  if (sameAddress(t.account.address, t.pinnedClient))
    throw new Error("signer transport key and coordinator identity must differ");
  if (sameAddress(t.account.address, boundary.address))
    throw new Error("signer transport key must not be the payer key");
  const nowMs = t.nowMs ?? Date.now;
  const app = express();
  app.disable("x-powered-by");

  /** Authenticates the request envelope; on success the response is signed for that client and nonce. */
  const authenticate = async (req: Request, res: Response, body: Uint8Array | string) => {
    const verdict = await verifyTransportRequest({
      headers: req.headers,
      method: req.method,
      path: req.path,
      body,
      audience: t.account.address,
      pinnedClient: t.pinnedClient,
      nonces: t.nonces,
      nowMs: nowMs(),
      maxSkewMs: t.maxSkewMs ?? DEFAULT_MAX_SKEW_MS,
    });
    if (!verdict.ok) {
      res.status(401).json({ error: "signer transport authentication failed", code: verdict.code });
      return undefined;
    }
    return async (status: number, text: string) => {
      const signature = await t.account.signMessage({
        message: responseMessage({ client: verdict.client, nonce: verdict.nonce, status, body: text }),
      });
      res.status(status).type("application/json").set(TRANSPORT_HEADERS.responseSignature, signature).send(text);
    };
  };
  /** Owner tooling on the signer host reads over loopback; remote readers must be the pinned coordinator. */
  const read = (produce: () => Promise<string>) => async (req: Request, res: Response) => {
    // Remote callers are authenticated BEFORE any work (an audit scans the settlement chain).
    const send = fromLoopback(req) ? undefined : await authenticate(req, res, "");
    if (!fromLoopback(req) && !send) return;
    let text: string;
    let status = 200;
    try {
      text = await produce();
    } catch {
      status = 503;
      text = JSON.stringify({ error: "settlement RPC unavailable" });
    }
    if (send) return send(status, text);
    return res.status(status).type("application/json").send(text);
  };

  app.get("/health", (_req, res) =>
    res.json({
      service: "payer-signer",
      pid: process.pid,
      payer: boundary.address,
      issuedSignatures: boundary.issuedCount(),
      spentTodayRaw: boundary.spentTodayRaw().toString(),
      refusals: boundary.refusalCodes(),
      loadedSecretNames: o.loadedSecretNames,
      trust: o.trustSummary,
      transport: {
        protocol: "travelpass/payer-signer-transport/v1",
        signerIdentity: t.account.address,
        pinnedCoordinator: t.pinnedClient,
        tls: !!o.tls,
        maxSkewMs: t.maxSkewMs ?? DEFAULT_MAX_SKEW_MS,
      },
      administrativeOwnership: "common prototype operator (separate process and credential file)",
    }),
  );
  app.get(
    "/pending",
    read(async () => toJson(boundary.pending())),
  );
  // Issuance log WITHOUT signatures, for independent reconciliation with `pnpm spending:audit`.
  app.get(
    "/issued",
    read(async () => toJson(boundary.issuedRecords())),
  );
  app.get(
    "/audit",
    read(async () => toJson(await boundary.audit())),
  );
  app.post("/approvals", express.json({ limit: "1mb" }), async (req, res) => {
    const { approval, signature } = req.body ?? {};
    try {
      await boundary.submitApproval(approval as OwnerApproval, signature as Hex);
      res.json({ accepted: true });
    } catch (error) {
      res.status(403).json({ accepted: false, error: (error as Error).message });
    }
  });
  // Exact body bytes are needed for the request signature, so /sign parses JSON itself.
  app.post("/sign", express.raw({ type: () => true, limit: "1mb" }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const send = await authenticate(req, res, raw);
    if (!send) return;
    let parsed: SignRequest;
    try {
      parsed = JSON.parse(raw.toString("utf8")) as SignRequest;
    } catch {
      return send(400, JSON.stringify({ status: "refused", code: "MALFORMED", detail: "request body is not JSON" }));
    }
    const result = await boundary.sign(parsed);
    await send(result.status === "signed" ? 200 : result.status === "approval-required" ? 202 : 409, toJson(result));
  });
  const server = o.tls
    ? createTlsServer({ cert: o.tls.cert, key: o.tls.key, minVersion: "TLSv1.2" }, app)
    : createServer(app);
  await new Promise<void>((resolve) => server.listen(o.port, host, resolve));
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export class PayerSignerRefusedError extends Error {
  constructor(
    readonly code: string,
    detail: string,
  ) {
    super(detail);
  }
}

export type RemotePayerSignerConfig = {
  endpoint: string;
  /** Coordinator transport identity key (EIP-191 request signatures). Not a payer or principal key. */
  clientKey: Hex;
  /** Pinned signer transport identity; responses that do not recover to it are discarded. */
  signerTransportAddress: Address;
  /** Public payer address; a returned authorization must recover to it before the coordinator uses it. */
  expectedPayer?: Address;
  /** PEM CA bundle for a remote HTTPS signer with a private certificate authority. */
  tlsCa?: string;
};

/** Coordinator-side client. It holds a transport identity only, never the payer key. Fails closed. */
export class RemotePayerSigner implements PayerSigner {
  readonly kind = "isolated-process" as const;
  private readonly client: LocalAccount;
  constructor(
    private readonly config: RemotePayerSignerConfig,
    private readonly pollMs = 250,
  ) {
    if (!isPayerSignerEndpoint(config.endpoint))
      throw new Error("payer signer endpoint must be an exact loopback HTTP or HTTPS origin");
    if (!/^0x[0-9a-fA-F]{40}$/.test(config.signerTransportAddress))
      throw new Error("pinned payer signer transport identity required");
    this.client = privateKeyToAccount(config.clientKey);
    if (sameAddress(this.client.address, config.signerTransportAddress))
      throw new Error("coordinator identity and signer transport identity must differ");
  }
  get clientAddress() {
    return this.client.address;
  }
  /**
   * Authenticated read of the signer's pending approvals, issuance log or chain audit. Over a remote HTTPS link the
   * signer serves these only to the pinned coordinator identity, and the response must carry the signer's signature.
   */
  async read(path: "/pending" | "/issued" | "/audit"): Promise<unknown> {
    const url = new URL(path, this.config.endpoint);
    const headers = await signTransportRequest(this.client, {
      audience: this.config.signerTransportAddress,
      method: "GET",
      path,
      body: "",
    });
    let response: Awaited<ReturnType<typeof transportFetch>>;
    try {
      response = await transportFetch(url, {
        method: "GET",
        headers,
        timeoutMs: 30_000,
        ...(this.config.tlsCa ? { ca: this.config.tlsCa } : {}),
      });
    } catch {
      throw new PayerSignerRefusedError("UNAVAILABLE", "payer signer unavailable");
    }
    const signature = response.headers[TRANSPORT_HEADERS.responseSignature] as string | undefined;
    // A loopback signer answers owner tooling without the envelope; a remote one must sign every read.
    const loopback = new URL(this.config.endpoint).protocol === "http:";
    if (signature || !loopback) {
      const authentic = await verifyTransportResponse({
        signature,
        pinnedSigner: this.config.signerTransportAddress,
        client: this.client.address,
        nonce: headers[TRANSPORT_HEADERS.nonce] as string,
        status: response.status,
        body: response.body,
      });
      if (!authentic)
        throw new PayerSignerRefusedError(
          "RESPONSE_UNAUTHENTICATED",
          "payer signer read is not signed by the pinned signer",
        );
    }
    if (response.status !== 200)
      throw new PayerSignerRefusedError("UNAVAILABLE", `payer signer read failed (${response.status})`);
    return JSON.parse(response.body.toString("utf8"));
  }
  /** Chain verdict on one authorization, from the signer's independent settlement-chain audit (fails closed). */
  async authorizationStatus(nonce: Hex): Promise<AuthorizationStatus> {
    const a = (await this.read("/audit")) as {
      matched?: { nonce?: string | null }[];
      unexplained?: { nonce?: string | null }[];
      outstanding?: { nonce: string; usedOnChain: boolean; releasable: boolean }[];
    };
    if (!Array.isArray(a?.outstanding) || !Array.isArray(a?.matched))
      throw new PayerSignerRefusedError("UNAVAILABLE", "payer signer audit is malformed");
    const n = nonce.toLowerCase();
    if ([...a.matched, ...(a.unexplained ?? [])].some((m) => m.nonce?.toLowerCase() === n)) return "used";
    const o = a.outstanding.find((x) => x.nonce.toLowerCase() === n);
    if (!o) return "never-issued";
    if (o.usedOnChain) return "used";
    return o.releasable ? "dead" : "live";
  }
  private async post(req: SignRequest): Promise<SignResult> {
    const url = new URL("/sign", this.config.endpoint);
    const body = toJson(req);
    const headers = await signTransportRequest(this.client, {
      audience: this.config.signerTransportAddress,
      method: "POST",
      path: url.pathname,
      body,
    });
    let response: Awaited<ReturnType<typeof transportFetch>>;
    try {
      response = await transportFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
        timeoutMs: 30_000,
        ...(this.config.tlsCa ? { ca: this.config.tlsCa } : {}),
      });
    } catch {
      throw new PayerSignerRefusedError("UNAVAILABLE", "payer signer unavailable; no signature issued");
    }
    const authentic = await verifyTransportResponse({
      signature: response.headers[TRANSPORT_HEADERS.responseSignature] as string | undefined,
      pinnedSigner: this.config.signerTransportAddress,
      client: this.client.address,
      nonce: headers[TRANSPORT_HEADERS.nonce] as string,
      status: response.status,
      body: response.body,
    });
    if (!authentic) {
      if (response.status === 401)
        throw new PayerSignerRefusedError("UNAUTHENTICATED", "signer rejected the coordinator transport identity");
      throw new PayerSignerRefusedError(
        "RESPONSE_UNAUTHENTICATED",
        "payer signer response is not signed by the pinned signer identity; discarded",
      );
    }
    try {
      return JSON.parse(response.body.toString("utf8")) as SignResult;
    } catch {
      throw new PayerSignerRefusedError("RESPONSE_UNAUTHENTICATED", "payer signer response is malformed");
    }
  }
  /**
   * How long a transient dependency failure (UNAVAILABLE: the request timed out, the signer could not reach its RPC,
   * its audit or its registry read failed) is retried before the signing is refused. Public so a test can shorten it.
   */
  unavailableGraceMs = 90_000;

  /**
   * Polls the signer until it signs, refuses, or the quote deadline passes. A transient dependency failure is NOT a
   * policy refusal: it is retried within a bounded grace period and then fails closed (UNAVAILABLE). Retrying is safe
   * because the signer re-verifies every request in full and answers a repeated request for an already-signed digest
   * with the same signature (no new capacity), so a timeout that raced a completed signing cannot double-sign.
   */
  async sign(req: SignRequest, o: { timeoutMs: number; signal?: AbortSignal }): Promise<SignedResult> {
    const deadline = Date.now() + o.timeoutMs;
    let unavailableSince: number | null = null;
    for (;;) {
      if (o.signal?.aborted) throw new PayerSignerRefusedError("ABORTED", "signing request aborted");
      let result: SignResult;
      try {
        result = await this.post(req);
      } catch (error) {
        if (!(error instanceof PayerSignerRefusedError) || error.code !== "UNAVAILABLE") throw error;
        result = { status: "refused", code: "UNAVAILABLE", detail: error.message };
      }
      if (result.status === "signed") {
        if (this.config.expectedPayer) await this.checkAuthorization(req, result.signature);
        return {
          signature: result.signature,
          ...(result.ownerApproval ? { ownerApproval: result.ownerApproval } : {}),
        };
      }
      if (result.status === "refused") {
        if (result.code !== "UNAVAILABLE") throw new PayerSignerRefusedError(result.code, result.detail);
        unavailableSince ??= Date.now();
        if (Date.now() - unavailableSince >= this.unavailableGraceMs || Date.now() >= deadline)
          throw new PayerSignerRefusedError("UNAVAILABLE", result.detail);
      } else {
        unavailableSince = null; // the signer answered normally (approval still required)
        if (Date.now() >= deadline)
          throw new PayerSignerRefusedError("APPROVAL_TIMEOUT", "owner approval at the payer signer was not received");
      }
      await new Promise((resolve) =>
        setTimeout(resolve, unavailableSince === null ? this.pollMs : Math.max(this.pollMs, 1000)),
      );
    }
  }
  /** Defence in depth: the returned authorization must be the payer's signature over the exact typed data. */
  private async checkAuthorization(req: SignRequest, signature: Hex) {
    let recovered: Address | undefined;
    try {
      const typed = toSignable(req.prepared.eip712);
      recovered = await recoverTypedDataAddress({ ...typed, signature } as Parameters<
        typeof recoverTypedDataAddress
      >[0]);
    } catch {
      recovered = undefined;
    }
    if (!recovered || !sameAddress(recovered, this.config.expectedPayer as Address))
      throw new PayerSignerRefusedError(
        "SIGNATURE_MISMATCH",
        "returned authorization does not recover to the expected payer; discarded",
      );
  }
}
