import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { canonicalHash, parseUsd, sameAddress } from "@travelpass/core";
import express, { type Request, type Response } from "express";
import { type Address, type Hex, type LocalAccount, recoverMessageAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { DELIVERABLES } from "./deliverables";
import {
  DEFAULT_MAX_SKEW_MS,
  responseMessage,
  signTransportRequest,
  TRANSPORT_HEADERS,
  type TransportNonceStore,
  transportFetch,
  verifyTransportRequest,
  verifyTransportResponse,
} from "./signer-transport";
import { toJson } from "./store";
import { AGENTS, type AgentDef, type AgentId, type InstitutionId } from "./world";

/**
 * Vendor signing boundary (F7).
 *
 * A vendor's order is the vendor agent's EIP-191 signature over `vendorOrderDigest`: the registry deployment, the
 * vendor's institution, the vendor id and its registered agent address, sku, label, price (decimal USD and usd6),
 * payee, payment request id, payer flow id, the delivery content commitment, a random 32-byte order id, and an
 * issue / expiry window. The coordinator and the vendor's institution verify it; the institution never accepts the
 * same order id or payment request twice.
 *
 * `VendorDesk` is the only code that signs. It applies the vendor's own policy: the sku must be in the vendor's
 * catalogue, the desk decides the price (its accepted price for that payer flow, else list), the payee
 * must be the vendor's own agent address, the delivery commitment is computed here, and one payment request id gets
 * at most one order. In the single-process sandbox the desk runs in-process with sandbox keys; in the isolated
 * topology it runs in its own process (`vendor-serve`) and the coordinator reaches it only through the
 * mutually authenticated transport, holding no vendor key.
 */
export const VENDOR_ORDER_PROTOCOL = "travelpass/vendor-order/v2";
export const VENDOR_ORDER_TTL_SECONDS = 30 * 60;
export const MAX_VENDOR_ORDER_TTL_SECONDS = 60 * 60;
const CLOCK_SKEW_SECONDS = 120;

const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const id = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const seconds = z.string().regex(/^\d{1,12}$/);
export const VendorOrderTermsSchema = z
  .object({
    v: z.literal(2),
    vendor: z.string().min(1).max(32),
    vendorAgent: addr,
    institution: z.enum(["HANGANG-KR", "HARBOUR-HK"]),
    sku: z.string().min(1).max(128),
    label: z.string().max(256),
    usd: z.string().regex(/^\d{1,9}(\.\d{1,6})?$/),
    usd6: z.string().regex(/^\d{1,18}$/),
    payTo: addr,
    paymentRequestId: id,
    payerFlowId: id,
    deliveryContentHash: hex32,
    orderId: hex32,
    issuedAt: seconds,
    expiresAt: seconds,
  })
  .strict();
export type VendorOrderTerms = z.infer<typeof VendorOrderTermsSchema> & {
  vendorAgent: Address;
  payTo: Address;
  deliveryContentHash: Hex;
  orderId: Hex;
  institution: InstitutionId;
};
export type SignedVendorOrder = { terms: VendorOrderTerms; signature: Hex };
export type VendorOrderScope = { chainId: number; registry: string };

/** The digest a vendor agent signs (EIP-191) for an order. Every field the coordinator or institution checks. */
export function vendorOrderDigest(scope: VendorOrderScope, t: VendorOrderTerms): Hex {
  return canonicalHash({
    protocol: VENDOR_ORDER_PROTOCOL,
    chainId: scope.chainId,
    registry: scope.registry.toLowerCase(),
    v: t.v,
    vendor: t.vendor,
    vendorAgent: t.vendorAgent.toLowerCase(),
    institution: t.institution,
    sku: t.sku,
    label: t.label,
    usd: t.usd,
    usd6: t.usd6,
    payTo: t.payTo.toLowerCase(),
    paymentRequestId: t.paymentRequestId,
    payerFlowId: t.payerFlowId,
    deliveryContentHash: t.deliveryContentHash.toLowerCase(),
    orderId: t.orderId.toLowerCase(),
    issuedAt: t.issuedAt,
    expiresAt: t.expiresAt,
  });
}

export type VendorOrderVerdict =
  | { ok: true; terms: VendorOrderTerms }
  | {
      ok: false;
      code: "MALFORMED" | "UNKNOWN_VENDOR" | "WRONG_VENDOR" | "PRICE" | "EXPIRED" | "BAD_SIGNATURE";
      detail: string;
    };

/**
 * Verifies a signed vendor order: exact schema, a vendor agent of the named institution, the signed payee,
 * usd6 = the decimal price, a bounded unexpired validity window, and a signature by `vendorAgent`. Callers pass
 * the vendor agent address they trust (registry / public descriptor) as `expectedVendorAgent`.
 */
export async function verifySignedVendorOrder(
  signed: unknown,
  o: { scope: VendorOrderScope; now: Date; expectedVendorAgent?: Address },
): Promise<VendorOrderVerdict> {
  const input = signed as { terms?: unknown; signature?: unknown } | null;
  const parsed = VendorOrderTermsSchema.safeParse(input?.terms);
  if (!parsed.success || typeof input?.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(input.signature))
    return { ok: false, code: "MALFORMED", detail: "vendor order is not a signed v2 order" };
  const t = parsed.data as VendorOrderTerms;
  const def = (AGENTS as Record<string, AgentDef | undefined>)[t.vendor];
  if (def?.role !== "vendor" || def.institutionId !== t.institution)
    return { ok: false, code: "UNKNOWN_VENDOR", detail: "order names no vendor agent of that institution" };
  if (o.expectedVendorAgent && !sameAddress(t.vendorAgent, o.expectedVendorAgent))
    return { ok: false, code: "WRONG_VENDOR", detail: "order is not from the registered vendor agent" };
  // The payee is bound by the signature, not required to equal the vendor agent here: a (labelled, vendor-operator
  // enabled) compromised vendor's own signed order is the provenance for a PAYEE_MISMATCH refusal (F8). Consumers
  // compare `payTo` with the registered beneficiary themselves.
  let usd6: bigint;
  try {
    usd6 = parseUsd(t.usd);
  } catch {
    return { ok: false, code: "MALFORMED", detail: "order price is not a USD amount" };
  }
  if (usd6.toString() !== t.usd6 || usd6 <= 0n)
    return { ok: false, code: "PRICE", detail: "order usd6 does not equal its price" };
  const now = Math.floor(o.now.getTime() / 1000);
  const issued = Number(t.issuedAt);
  const expires = Number(t.expiresAt);
  if (issued > now + CLOCK_SKEW_SECONDS || expires <= now || expires - issued > MAX_VENDOR_ORDER_TTL_SECONDS)
    return { ok: false, code: "EXPIRED", detail: "order is outside its validity window" };
  let signer: Address;
  try {
    signer = await recoverMessageAddress({
      message: { raw: vendorOrderDigest(o.scope, t) },
      signature: input.signature as Hex,
    });
  } catch {
    return { ok: false, code: "BAD_SIGNATURE", detail: "order signature is invalid" };
  }
  if (!sameAddress(signer, t.vendorAgent))
    return { ok: false, code: "BAD_SIGNATURE", detail: "order is not signed by the vendor agent" };
  return { ok: true, terms: t };
}

export type VendorOrderRequest = {
  vendor: string;
  sku: string;
  /**
   * Optional cross-check only. The desk decides the price itself: the price it accepted in negotiation for this payer
   * flow and sku, otherwise the list price; a different requested price is refused.
   */
  usd?: string;
  payTo: Address;
  paymentRequestId: string;
  payerFlowId: string;
  /** Optional cross-check; the desk computes the commitment itself. */
  deliveryContentHash?: Hex;
};
export type NegotiationRequest = { vendor: string; sku?: unknown; proposedUsd?: unknown; payerFlowId?: unknown };
export type NegotiationDecision =
  | { decision: "accept" | "counter" | "firm"; usd: string }
  | { decision: "rejected"; error: string };
type Offers = AgentDef["offers"];
/** A catalogue entry as the vendor publishes it (the private negotiation floor stays inside the desk). */
export type PublicOffer = Omit<Offers[number], "negotiation">;

export class VendorSignerRefusedError extends Error {
  constructor(
    readonly code: string,
    detail: string,
  ) {
    super(detail);
  }
}

/** What the vendor storefront needs from a signing boundary. */
export interface VendorSigner {
  readonly kind: "in-process" | "isolated-process";
  /** The vendor's own published catalogue and list prices. */
  quote(vendor: string): Promise<PublicOffer[]>;
  negotiate(req: NegotiationRequest): Promise<NegotiationDecision>;
  signOrder(req: VendorOrderRequest): Promise<SignedVendorOrder>;
}

export interface VendorDeskStore {
  getCatalog(vendor: string): Offers | null;
  setCatalog(vendor: string, offers: Offers | null): void;
  getAgreement(key: string): string | undefined;
  setAgreement(key: string, usd: string): void;
  getOrder(paymentRequestId: string): { fingerprint: string; order: SignedVendorOrder } | undefined;
  /** Atomic insert; false when the payment request already has an order. */
  putOrder(paymentRequestId: string, fingerprint: string, order: SignedVendorOrder): boolean;
  orderCount(): number;
}

export class MemoryVendorDeskStore implements VendorDeskStore {
  private readonly catalogs = new Map<string, Offers>();
  private readonly agreements = new Map<string, string>();
  private readonly orders = new Map<string, { fingerprint: string; order: SignedVendorOrder }>();
  getCatalog(vendor: string) {
    return this.catalogs.get(vendor) ?? null;
  }
  setCatalog(vendor: string, offers: Offers | null) {
    if (offers) this.catalogs.set(vendor, structuredClone(offers));
    else this.catalogs.delete(vendor);
  }
  getAgreement(key: string) {
    return this.agreements.get(key);
  }
  setAgreement(key: string, usd: string) {
    this.agreements.set(key, usd);
  }
  getOrder(paymentRequestId: string) {
    return this.orders.get(paymentRequestId);
  }
  putOrder(paymentRequestId: string, fingerprint: string, order: SignedVendorOrder) {
    if (this.orders.has(paymentRequestId)) return false;
    this.orders.set(paymentRequestId, { fingerprint, order });
    return true;
  }
  orderCount() {
    return this.orders.size;
  }
}

/** Durable desk state for the separate vendor process: survives restarts (no second order per payment request). */
export class SqliteVendorDeskStore implements VendorDeskStore, TransportNonceStore {
  readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS catalogs (vendor TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agreements (key TEXT PRIMARY KEY, usd TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (payment_request_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
        order_id TEXT NOT NULL UNIQUE, json TEXT NOT NULL, issued_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS transport_nonces (nonce TEXT PRIMARY KEY, expires_ms INTEGER NOT NULL);
    `);
  }
  getCatalog(vendor: string) {
    const row = this.db.prepare("SELECT json FROM catalogs WHERE vendor = ?").get(vendor) as
      | { json: string }
      | undefined;
    return row ? (JSON.parse(row.json) as Offers) : null;
  }
  setCatalog(vendor: string, offers: Offers | null) {
    if (offers)
      this.db
        .prepare(
          "INSERT INTO catalogs (vendor, json) VALUES (?, ?) ON CONFLICT(vendor) DO UPDATE SET json = excluded.json",
        )
        .run(vendor, JSON.stringify(offers));
    else this.db.prepare("DELETE FROM catalogs WHERE vendor = ?").run(vendor);
  }
  getAgreement(key: string) {
    return (this.db.prepare("SELECT usd FROM agreements WHERE key = ?").get(key) as { usd: string } | undefined)?.usd;
  }
  setAgreement(key: string, usd: string) {
    this.db
      .prepare("INSERT INTO agreements (key, usd) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET usd = excluded.usd")
      .run(key, usd);
  }
  getOrder(paymentRequestId: string) {
    const row = this.db
      .prepare("SELECT fingerprint, json FROM orders WHERE payment_request_id = ?")
      .get(paymentRequestId) as { fingerprint: string; json: string } | undefined;
    return row ? { fingerprint: row.fingerprint, order: JSON.parse(row.json) as SignedVendorOrder } : undefined;
  }
  putOrder(paymentRequestId: string, fingerprint: string, order: SignedVendorOrder) {
    const r = this.db
      .prepare(
        "INSERT OR IGNORE INTO orders (payment_request_id, fingerprint, order_id, json, issued_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(paymentRequestId, fingerprint, order.terms.orderId, JSON.stringify(order), order.terms.issuedAt);
    return Number(r.changes) === 1;
  }
  orderCount() {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n);
  }
  claim(nonce: string, expiresAtMs: number, nowMs: number) {
    this.db.prepare("DELETE FROM transport_nonces WHERE expires_ms < ?").run(nowMs);
    const r = this.db
      .prepare("INSERT OR IGNORE INTO transport_nonces (nonce, expires_ms) VALUES (?, ?)")
      .run(nonce, expiresAtMs);
    return Number(r.changes) === 1;
  }
}

const vendorDef = (vendor: string) => {
  const def = (AGENTS as Record<string, AgentDef | undefined>)[vendor];
  return def?.role === "vendor" ? def : undefined;
};

/** The vendor's own signing policy and keys. The only code path that produces a vendor order signature. */
export class VendorDesk implements VendorSigner {
  readonly kind = "in-process" as const;
  private readonly store: VendorDeskStore;
  constructor(
    private readonly o: {
      accounts: Partial<Record<AgentId, LocalAccount>>;
      scope: VendorOrderScope;
      now: () => Date;
      store?: VendorDeskStore;
    },
  ) {
    this.store = o.store ?? new MemoryVendorDeskStore();
    for (const [vendor, account] of Object.entries(o.accounts))
      if (account && !vendorDef(vendor)) throw new Error(`${vendor} is not a vendor agent`);
  }
  /** Vendors whose keys this desk holds. */
  vendors(): AgentId[] {
    return (Object.keys(this.o.accounts) as AgentId[]).filter((v) => !!this.o.accounts[v]);
  }
  address(vendor: string): Address | undefined {
    return this.o.accounts[vendor as AgentId]?.address;
  }
  offers(vendor: string): Offers {
    return this.store.getCatalog(vendor) ?? vendorDef(vendor)?.offers ?? [];
  }
  /** Vendor-operator action: replaces the vendor's catalogue (null restores the world defaults). */
  setCatalog(vendor: string, offers: Offers | null) {
    if (!this.address(vendor)) throw new VendorSignerRefusedError("UNKNOWN_VENDOR", "vendor not hosted by this desk");
    this.store.setCatalog(vendor, offers);
  }
  orderCount() {
    return this.store.orderCount();
  }
  /** The vendor's published catalogue (list prices; the negotiation floor is never published). */
  async quote(vendor: string): Promise<PublicOffer[]> {
    if (!this.address(vendor)) throw new VendorSignerRefusedError("UNKNOWN_VENDOR", "vendor not hosted by this desk");
    return this.offers(vendor).map(({ negotiation: _private, ...o }) => ({ ...o }));
  }
  private readonly reneging = new Set<string>();
  /**
   * Vendor-operator demo action (autonomy matrix, clearly labelled): the vendor charges its list price even after
   * accepting a lower one. A vendor decision, so only in-process (sandbox) or with the vendor operator credential.
   */
  setReneges(vendor: string, on: boolean) {
    if (!this.address(vendor)) throw new VendorSignerRefusedError("UNKNOWN_VENDOR", "vendor not hosted by this desk");
    if (on) this.reneging.add(vendor);
    else this.reneging.delete(vendor);
  }
  private readonly compromised = new Set<string>();
  /**
   * Vendor-operator demo action (S3, clearly labelled): this vendor behaves as a COMPROMISED vendor for one payer flow
   * and signs that flow's order with whatever payee is requested. Reachable only in-process (sandbox) or with the
   * vendor operator credential; the coordinator cannot enable it in the isolated topology.
   */
  markCompromised(vendor: string, payerFlowId: string) {
    if (!this.address(vendor)) throw new VendorSignerRefusedError("UNKNOWN_VENDOR", "vendor not hosted by this desk");
    if (!id.safeParse(payerFlowId).success) throw new VendorSignerRefusedError("MALFORMED", "invalid payer flow id");
    this.compromised.add(`${vendor}:${payerFlowId}`);
  }

  /**
   * Deterministic vendor-side negotiation: accept a bid at or above the private floor (the list price when the vendor
   * does not negotiate), otherwise counter at the floor. Only an accepted price can later be signed below list.
   */
  async negotiate(n: NegotiationRequest): Promise<NegotiationDecision> {
    if (!this.address(n.vendor)) return { decision: "rejected", error: "vendor not hosted by this desk" };
    const offer = this.offers(n.vendor).find((o) => o.sku === n.sku);
    if (!offer || typeof n.payerFlowId !== "string" || !id.safeParse(n.payerFlowId).success)
      return { decision: "rejected", error: "invalid negotiation request" };
    if (typeof n.proposedUsd !== "string") return { decision: "rejected", error: "invalid bid" };
    let bid: bigint;
    try {
      bid = parseUsd(n.proposedUsd);
    } catch {
      return { decision: "rejected", error: "invalid bid" };
    }
    const list = parseUsd(offer.usd);
    const floor = offer.negotiation ? parseUsd(offer.negotiation.floorUsd) : list;
    if (bid >= floor) {
      const usd = bid > list ? offer.usd : n.proposedUsd;
      this.store.setAgreement(`${n.vendor}:${n.payerFlowId}:${offer.sku}`, usd);
      return { decision: "accept", usd };
    }
    return {
      decision: floor === list ? "firm" : "counter",
      usd: offer.negotiation ? offer.negotiation.floorUsd : offer.usd,
    };
  }

  async signOrder(req: VendorOrderRequest): Promise<SignedVendorOrder> {
    const refuse = (code: string, detail: string): never => {
      throw new VendorSignerRefusedError(code, detail);
    };
    const def = typeof req?.vendor === "string" ? vendorDef(req.vendor) : undefined;
    const account = def ? this.o.accounts[def.id] : undefined;
    if (!def || !account) return refuse("UNKNOWN_VENDOR", "vendor not hosted by this desk");
    if (typeof req.paymentRequestId !== "string" || !id.safeParse(req.paymentRequestId).success)
      return refuse("MALFORMED", "invalid payment request id");
    if (typeof req.payerFlowId !== "string" || !id.safeParse(req.payerFlowId).success)
      return refuse("MALFORMED", "invalid payer flow id");
    const offer = this.offers(def.id).find((o) => o.sku === req.sku);
    if (!offer) return refuse("UNKNOWN_SKU", "sku is not in the vendor's catalogue");
    const content = DELIVERABLES[offer.sku];
    if (!content) return refuse("UNKNOWN_SKU", "no deliverable for this sku");
    // The vendor decides the price: the price it accepted in negotiation for this payer flow and sku, otherwise its
    // list price. The coordinator cannot choose it (no list-price order after the vendor accepted a lower price).
    const agreed = this.store.getAgreement(`${def.id}:${req.payerFlowId}:${offer.sku}`);
    const allowed = agreed && !this.reneging.has(def.id) ? agreed : offer.usd;
    const usd6 = parseUsd(allowed);
    if (req.usd !== undefined) {
      let requested: bigint;
      try {
        requested = parseUsd(String(req.usd));
      } catch {
        return refuse("MALFORMED", "invalid price");
      }
      if (requested !== usd6)
        return refuse("PRICE_NOT_OFFERED", "price is not the price this vendor offers for this payer flow");
    }
    if (typeof req.payTo !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(req.payTo))
      return refuse("MALFORMED", "invalid payee");
    if (!sameAddress(req.payTo, account.address) && !this.compromised.has(`${def.id}:${req.payerFlowId}`))
      return refuse("PAYEE_NOT_VENDOR", "the vendor signs orders payable only to its own registered agent");
    const payTo = req.payTo as Address;
    const deliveryContentHash = canonicalHash(content);
    if (req.deliveryContentHash !== undefined && req.deliveryContentHash.toLowerCase() !== deliveryContentHash)
      return refuse("TERMS_MISMATCH", "delivery commitment differs from the vendor's deliverable");
    const fingerprint = canonicalHash({
      vendor: def.id,
      sku: offer.sku,
      usd6: usd6.toString(),
      payTo: payTo.toLowerCase(),
      paymentRequestId: req.paymentRequestId,
      payerFlowId: req.payerFlowId,
      deliveryContentHash,
    });
    const existing = this.store.getOrder(req.paymentRequestId);
    if (existing) {
      if (existing.fingerprint !== fingerprint)
        return refuse("DUPLICATE_PAYMENT_REQUEST", "a different order was already signed for this payment request");
      return existing.order;
    }
    const now = Math.floor(this.o.now().getTime() / 1000);
    const terms: VendorOrderTerms = {
      v: 2,
      vendor: def.id,
      vendorAgent: account.address,
      institution: def.institutionId,
      sku: offer.sku,
      label: offer.label,
      usd: allowed,
      usd6: usd6.toString(),
      payTo,
      paymentRequestId: req.paymentRequestId,
      payerFlowId: req.payerFlowId,
      deliveryContentHash,
      orderId: `0x${randomBytes(32).toString("hex")}`,
      issuedAt: String(now),
      expiresAt: String(now + VENDOR_ORDER_TTL_SECONDS),
    };
    const signature = await account.signMessage({ message: { raw: vendorOrderDigest(this.o.scope, terms) } });
    const order = { terms, signature };
    if (!this.store.putOrder(req.paymentRequestId, fingerprint, order))
      return refuse("DUPLICATE_PAYMENT_REQUEST", "an order was already signed for this payment request");
    return order;
  }
}

export type VendorTransportIdentity = {
  /** The vendor process's own transport key (signs responses). Never a vendor agent key. */
  account: LocalAccount;
  /** The single coordinator identity this process accepts order requests from. */
  pinnedClient: Address;
  nonces: TransportNonceStore;
  maxSkewMs?: number;
};

const tokenEquals = (presented: string | undefined, expected: string) => {
  if (!presented) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Standalone vendor signing listener (loopback only). `/offers`, `/negotiate` and `/orders` require a request signed by the
 * pinned coordinator identity and every authenticated response is signed with the vendor transport key; that identity
 * confers no vendor authority (the desk's policy decides). `/admin/catalog` requires the vendor operator credential,
 * which only the vendor's own profile holds. There is no route that signs caller-supplied bytes.
 */
export async function startVendorSigner(
  desk: VendorDesk,
  o: {
    transport: VendorTransportIdentity;
    port: number;
    operatorToken?: string;
    loadedSecretNames: string[];
  },
) {
  const t = o.transport;
  if (sameAddress(t.account.address, t.pinnedClient))
    throw new Error("vendor transport key and coordinator identity must differ");
  for (const v of desk.vendors())
    if (sameAddress(t.account.address, desk.address(v) as Address))
      throw new Error("vendor transport key must not be a vendor agent key");
  const app = express();
  app.disable("x-powered-by");
  const authenticate = async (req: Request, res: Response, body: Uint8Array) => {
    const verdict = await verifyTransportRequest({
      headers: req.headers,
      method: req.method,
      path: req.path,
      body,
      audience: t.account.address,
      pinnedClient: t.pinnedClient,
      nonces: t.nonces,
      nowMs: Date.now(),
      maxSkewMs: t.maxSkewMs ?? DEFAULT_MAX_SKEW_MS,
    });
    if (!verdict.ok) {
      res.status(401).json({ error: "vendor signer transport authentication failed", code: verdict.code });
      return undefined;
    }
    return async (status: number, text: string) => {
      const signature = await t.account.signMessage({
        message: responseMessage({ client: verdict.client, nonce: verdict.nonce, status, body: text }),
      });
      res.status(status).type("application/json").set(TRANSPORT_HEADERS.responseSignature, signature).send(text);
    };
  };
  const handle =
    (fn: (body: unknown) => Promise<{ status: number; body: unknown }>) => async (req: Request, res: Response) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const send = await authenticate(req, res, raw);
      if (!send) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        return send(400, JSON.stringify({ status: "refused", code: "MALFORMED", detail: "request body is not JSON" }));
      }
      const out = await fn(parsed);
      return send(out.status, toJson(out.body));
    };
  app.get("/health", (_req, res) =>
    res.json({
      service: "vendor-signer",
      pid: process.pid,
      vendors: Object.fromEntries(desk.vendors().map((v) => [v, desk.address(v)])),
      signedOrders: desk.orderCount(),
      loadedSecretNames: o.loadedSecretNames,
      administration: o.operatorToken ? "operator-credential" : "disabled",
      transport: {
        protocol: "travelpass/vendor-signer-transport/v1",
        signerIdentity: t.account.address,
        pinnedCoordinator: t.pinnedClient,
      },
    }),
  );
  const raw = express.raw({ type: () => true, limit: "64kb" });
  app.post(
    "/offers",
    raw,
    handle(async (body) => {
      try {
        return { status: 200, body: { offers: await desk.quote(String((body as { vendor?: unknown })?.vendor)) } };
      } catch (error) {
        return { status: 409, body: { status: "refused", detail: (error as Error).message } };
      }
    }),
  );
  app.post(
    "/negotiate",
    raw,
    handle(async (body) => ({ status: 200, body: await desk.negotiate(body as NegotiationRequest) })),
  );
  app.post(
    "/orders",
    raw,
    handle(async (body) => {
      try {
        return { status: 200, body: { status: "signed", order: await desk.signOrder(body as VendorOrderRequest) } };
      } catch (error) {
        const code = error instanceof VendorSignerRefusedError ? error.code : "REFUSED";
        return { status: 409, body: { status: "refused", code, detail: (error as Error).message } };
      }
    }),
  );
  const operator = (action: (body: Record<string, unknown>) => void) => (req: Request, res: Response) => {
    const auth = req.headers.authorization;
    const presented = typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7) : undefined;
    if (!o.operatorToken) return res.status(403).json({ error: "vendor administration disabled" });
    if (!tokenEquals(presented, o.operatorToken))
      return res.status(401).json({ error: "vendor operator credential required" });
    try {
      action((req.body ?? {}) as Record<string, unknown>);
      return res.json({ ok: true });
    } catch (error) {
      return res.status(409).json({ error: (error as Error).message });
    }
  };
  const json = express.json({ limit: "256kb" });
  app.post(
    "/admin/catalog",
    json,
    operator((b) => desk.setCatalog(String(b.vendor), Array.isArray(b.offers) ? (b.offers as Offers) : null)),
  );
  app.post(
    "/admin/renege",
    json,
    operator((b) => desk.setReneges(String(b.vendor), b.on === true)),
  );
  app.post(
    "/admin/compromise",
    json,
    operator((b) => desk.markCompromised(String(b.vendor), String(b.payerFlowId))),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(o.port, "127.0.0.1", resolve));
  return {
    server,
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type RemoteVendorSignerConfig = {
  endpoint: string;
  /** Coordinator's vendor-channel transport identity (not a vendor key). */
  clientKey: Hex;
  /** Pinned vendor-signer transport identity; unsigned or foreign responses are discarded. */
  signerTransportAddress: Address;
};

/** Coordinator-side client. Holds a transport identity only; every returned order is verified by the caller. */
export class RemoteVendorSigner implements VendorSigner {
  readonly kind = "isolated-process" as const;
  private readonly client: LocalAccount;
  constructor(private readonly config: RemoteVendorSignerConfig) {
    const url = new URL(config.endpoint);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/")
      throw new Error("vendor signer endpoint must be an exact loopback HTTP origin");
    this.client = privateKeyToAccount(config.clientKey);
    if (sameAddress(this.client.address, config.signerTransportAddress))
      throw new Error("coordinator identity and vendor signer identity must differ");
  }
  private async post(
    path: "/offers" | "/negotiate" | "/orders",
    req: unknown,
  ): Promise<{ status: number; body: unknown }> {
    const url = new URL(path, this.config.endpoint);
    const body = toJson(req);
    const headers = await signTransportRequest(this.client, {
      audience: this.config.signerTransportAddress,
      method: "POST",
      path,
      body,
    });
    let response: Awaited<ReturnType<typeof transportFetch>>;
    try {
      response = await transportFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
        timeoutMs: 15_000,
      });
    } catch {
      throw new VendorSignerRefusedError("UNAVAILABLE", "vendor signer unavailable; no order signed");
    }
    const authentic = await verifyTransportResponse({
      signature: response.headers[TRANSPORT_HEADERS.responseSignature] as string | undefined,
      pinnedSigner: this.config.signerTransportAddress,
      client: this.client.address,
      nonce: headers[TRANSPORT_HEADERS.nonce] as string,
      status: response.status,
      body: response.body,
    });
    if (!authentic)
      throw new VendorSignerRefusedError(
        response.status === 401 ? "UNAUTHENTICATED" : "RESPONSE_UNAUTHENTICATED",
        "vendor signer response is not signed by the pinned vendor signer identity",
      );
    try {
      return { status: response.status, body: JSON.parse(response.body.toString("utf8")) };
    } catch {
      throw new VendorSignerRefusedError("RESPONSE_UNAUTHENTICATED", "vendor signer response is malformed");
    }
  }
  async quote(vendor: string): Promise<PublicOffer[]> {
    const r = await this.post("/offers", { vendor });
    const body = r.body as { offers?: PublicOffer[]; detail?: string };
    if (r.status !== 200 || !Array.isArray(body.offers))
      throw new VendorSignerRefusedError("REFUSED", body.detail ?? "vendor signer refused the catalogue request");
    return body.offers;
  }
  async negotiate(req: NegotiationRequest): Promise<NegotiationDecision> {
    const r = await this.post("/negotiate", req);
    if (r.status !== 200) return { decision: "rejected", error: "vendor signer refused the negotiation" };
    return r.body as NegotiationDecision;
  }
  async signOrder(req: VendorOrderRequest): Promise<SignedVendorOrder> {
    const r = await this.post("/orders", req);
    const body = r.body as { status?: string; order?: SignedVendorOrder; code?: string; detail?: string };
    if (r.status !== 200 || body.status !== "signed" || !body.order)
      throw new VendorSignerRefusedError(body.code ?? "REFUSED", body.detail ?? "vendor signer refused the order");
    return body.order;
  }
}

/** Vendor-operator client (catalogue, labelled S3 demo). Uses the operator credential from the vendor's own profile. */
export class VendorOperatorClient {
  constructor(
    private readonly endpoint: string,
    private readonly token: string,
  ) {}
  private async post(path: string, body: unknown) {
    const r = await fetch(new URL(path, this.endpoint), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`vendor operator action refused (HTTP ${r.status})`);
  }
  setCatalog(vendor: string, offers: Offers | null) {
    return this.post("/admin/catalog", { vendor, offers });
  }
  markCompromised(vendor: string, payerFlowId: string) {
    return this.post("/admin/compromise", { vendor, payerFlowId });
  }
  setReneges(vendor: string, on: boolean) {
    return this.post("/admin/renege", { vendor, on });
  }
}
