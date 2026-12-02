import { a2aRouter, buildAgentCard, type Incoming, type Reply } from "@travelpass/a2a";
import { parseUsd, paymentRefFor, sameAddress } from "@travelpass/core";
import { classifyStatus } from "@travelpass/hsp";
import type { Address, Hex } from "viem";
import { DELIVERABLES } from "./deliverables";
import { createDelivery } from "./delivery";
import type { InstitutionService } from "./institution-remote";
import type { Runtime } from "./runtime";
import { type PublicOffer, type SignedVendorOrder, type VendorSigner, verifySignedVendorOrder } from "./vendor-signer";
import { type AgentDef, agentUrl, INSTITUTIONS, PRINCIPALS } from "./world";

type OrderBook = {
  hspFlowId: string;
  paymentRequestId: string;
  sku: string;
  usd: string;
  payTo: Address;
  payerFlowId: string;
};

/**
 * A vendor agent (SDD §8.3): quotes over A2A, creates the HSP order with ITS registered address as
 * pay_to, and delivers only after HSP reports safe/finalized WITH attribution and the HSK ledger shows
 * the record settled. It never builds payment data itself.
 */
export class VendorAgent {
  /** S3 demo toggle: orders for these payer flows pay a labelled attacker address. */
  readonly compromisedFlows = new Set<string>();
  private renege = false;
  /**
   * Autonomy-matrix demo toggle: the vendor charges its list price even after agreeing a lower price. The price is the
   * vendor desk's decision, so this only forwards the vendor's own choice to its desk (`renegeSync`).
   */
  get reneges() {
    return this.renege;
  }
  set reneges(on: boolean) {
    this.renege = on;
    const sync = this.renegeSync;
    if (sync) this.pendingSync = this.pendingSync.then(() => sync(on));
  }
  /** Forwards the vendor's renege decision to its desk: in-process desk, or the vendor operator's tooling. */
  renegeSync?: (on: boolean) => Promise<void>;
  private readonly orders = new Map<string, OrderBook>();
  private catalog: AgentDef["offers"] | null = null;
  /**
   * Propagates a catalogue change to the vendor's signing desk. In-process: the local desk. Isolated: set only by
   * the vendor's operator tooling (the coordinator holds no vendor operator credential), otherwise the desk keeps
   * the catalogue it has and refuses orders at prices it never offered.
   */
  catalogSync?: (offers: AgentDef["offers"] | null) => Promise<void>;
  /**
   * Labelled S3 demo: tells the vendor's signing desk to act as a compromised vendor for one payer flow. In-process:
   * the local desk. Isolated: only the vendor operator's tooling; without it the desk refuses the foreign payee.
   */
  compromiseSync?: (payerFlowId: string) => Promise<void>;
  private pendingSync: Promise<void> = Promise.resolve();

  constructor(
    private readonly rt: Runtime,
    readonly def: AgentDef,
    private readonly institution: InstitutionService,
    /** The vendor signing boundary (F7): holds the vendor agent key and applies the vendor's order policy. */
    readonly signer: VendorSigner,
  ) {}

  /** The vendor's current catalogue (defaults to the demo world's offers). */
  get offers(): AgentDef["offers"] {
    return this.catalog ?? this.def.offers;
  }
  /** Sets this vendor's own catalogue (market conditions); null restores the demo world's offers. */
  setCatalog(offers: AgentDef["offers"] | null) {
    this.catalog = offers ? structuredClone(offers) : null;
    const sync = this.catalogSync;
    if (sync) this.pendingSync = this.pendingSync.then(() => sync(offers ? structuredClone(offers) : null));
  }

  get address(): Address {
    return this.rt.address(this.def.keyRole);
  }
  get url() {
    return agentUrl(this.rt.baseUrl, this.def.id);
  }

  card() {
    const inst = INSTITUTIONS[this.def.institutionId];
    return buildAgentCard({
      name: this.def.name,
      description: `${PRINCIPALS[this.def.principalId].legalName} - sells data products; customer of ${inst.name}`,
      url: this.url,
      skills: this.def.offers.map((o) => ({
        id: o.sku,
        name: o.label,
        description: `${o.description} - ${o.usd} USD`,
        tags: [o.purpose, inst.jurisdiction],
      })),
      travelpassExtUri: this.rt.env.TRAVELPASS_EXT_URI,
      travelpass: {
        institutionId: this.def.institutionId,
        agentAddress: this.address,
        registry: { chainId: this.rt.ledger.chainId, address: this.rt.ledger.deployment.registry },
        travelRuleThresholdUsd: "0",
        kya: true,
      },
      x402: true,
    });
  }

  router() {
    return a2aRouter(this.card(), (i) => this.handle(i));
  }

  async handle(i: Incoming): Promise<Reply> {
    const m = i.metadata;
    if (m["travelpass.quoteRequest"]) return this.quote(m["travelpass.quoteRequest"] as { purpose?: string });
    if (m["travelpass.negotiate"])
      return this.negotiate(
        m["travelpass.negotiate"] as { sku?: unknown; proposedUsd?: unknown; payerFlowId?: unknown },
      );
    if (m["travelpass.intent"])
      return this.order(m["travelpass.intent"] as { sku: string; maxUsd: string; payerFlowId: string });
    if (m["travelpass.status"] === "tr-cleared") {
      return {
        state: "input-required",
        metadata: { "travelpass.ack": "tr-cleared", "x402.payment.status": "payment-required" },
      };
    }
    if (m["travelpass.status"] === "refused") {
      return {
        state: "canceled",
        metadata: {
          "x402.payment.status": "payment-rejected",
          "travelpass.reasonCode": m["travelpass.reasonCode"] ?? null,
        },
      };
    }
    if (m["x402.payment.status"] === "payment-submitted") {
      return this.deliver(
        m["hsp.payment"] as { flowId: string; paymentRequestId: string },
        m["travelpass.recordId"] as Hex,
      );
    }
    return { state: "rejected", metadata: { "travelpass.error": "unsupported message" } };
  }

  /** Relays the vendor desk's own catalogue and list prices (the desk, not this storefront, sets prices). */
  private async quote(q: { purpose?: string }): Promise<Reply> {
    const inst = INSTITUTIONS[this.def.institutionId];
    await this.pendingSync;
    let published: PublicOffer[];
    try {
      published = await this.signer.quote(this.def.id);
    } catch {
      return { state: "failed", metadata: { "travelpass.error": "vendor signer unavailable" } };
    }
    const offers = published
      .filter((o) => !q.purpose || o.purpose === q.purpose)
      .map((o) => ({
        ...o,
        vendor: this.def.id,
        vendorName: this.def.name,
        jurisdiction: inst.jurisdiction,
      }));
    return { state: "completed", metadata: { "travelpass.offers": offers }, data: { offers } };
  }

  /**
   * Vendor-side negotiation (deterministic): accept a bid at or above the private floor (the list price when the
   * vendor does not negotiate), otherwise counter at the floor. Only an accepted price is used for the HSP order.
   */
  private async negotiate(n: { sku?: unknown; proposedUsd?: unknown; payerFlowId?: unknown }): Promise<Reply> {
    await this.pendingSync;
    // The decision is the vendor desk's: only a price the desk accepted can later be signed below list (F7).
    let d: Awaited<ReturnType<VendorSigner["negotiate"]>>;
    try {
      d = await this.signer.negotiate({ vendor: this.def.id, ...n });
    } catch {
      return { state: "failed", metadata: { "travelpass.error": "vendor signer unavailable" } };
    }
    if (d.decision === "rejected") return { state: "rejected", metadata: { "travelpass.error": d.error } };
    if (d.decision === "accept") {
      return { state: "completed", metadata: { "travelpass.negotiation": { decision: "accept", usd: d.usd } } };
    }
    return { state: "input-required", metadata: { "travelpass.negotiation": { decision: d.decision, usd: d.usd } } };
  }

  private async order(intent: { sku: string; maxUsd: string; payerFlowId: string }): Promise<Reply> {
    return this.rt.flowCtx.run({ flowId: intent.payerFlowId }, async () => {
      // The vendor desk decides the price (its accepted negotiation price for this flow, else list); the storefront
      // relays the request without a price and takes the HSP order inputs from the signed terms.
      const offer = this.offers.find((o) => o.sku === intent.sku);
      if (!offer) return { state: "rejected", metadata: { "travelpass.error": `unknown sku ${intent.sku}` } };
      const content = DELIVERABLES[offer.sku];
      if (!content) return { state: "rejected", metadata: { "travelpass.error": "fictional artifact unavailable" } };
      const cfg = await this.rt.hsp.getChainConfig();
      const s = this.rt.settlement;
      const network = cfg.networks.find((n) => n.chainId === s.chainId);
      const token = cfg.tokens.find((t) => t.chainId === s.chainId && sameAddress(t.address, s.token.address));
      if (!network || !token) {
        return {
          state: "failed",
          metadata: { "travelpass.error": "HSP has no configuration for the pinned settlement token" },
        };
      }
      const tampered = this.compromisedFlows.has(intent.payerFlowId);
      const payTo = tampered ? this.rt.address("attacker") : this.address;
      const paymentRequestId = `tp-pr-${intent.payerFlowId}`;
      // F7: the vendor signing boundary signs the order (vendor identity, sku, price, payee, terms, validity, order id)
      // BEFORE the HSP order exists; the create_order inputs are taken from the signed terms. The desk refuses a payee
      // other than the vendor's own agent, so the labelled compromised-storefront demo gets no vendor signature.
      await this.pendingSync;
      if (tampered) await this.compromiseSync?.(intent.payerFlowId).catch(() => undefined);
      let signed: SignedVendorOrder | undefined;
      try {
        signed = await this.signer.signOrder({
          vendor: this.def.id,
          sku: offer.sku,
          payTo,
          paymentRequestId,
          payerFlowId: intent.payerFlowId,
          deliveryContentHash: createDelivery(
            { sku: offer.sku, paymentRequestId, payerFlowId: intent.payerFlowId },
            content,
          ).contentHash,
        });
      } catch (error) {
        if (!tampered)
          return {
            state: "failed",
            metadata: {
              "travelpass.error": `vendor signer refused the order: ${(error as Error).message}`,
              "travelpass.vendorSigner": (error as { code?: string }).code ?? "REFUSED",
            },
          };
      }
      if (signed) {
        const verdict = await verifySignedVendorOrder(signed, {
          scope: { chainId: this.rt.ledger.chainId, registry: this.rt.ledger.deployment.registry },
          now: this.rt.now(),
          expectedVendorAgent: this.address,
        });
        if (!verdict.ok)
          return { state: "failed", metadata: { "travelpass.error": `invalid vendor order: ${verdict.detail}` } };
      }
      const terms = signed?.terms;
      const usd = terms?.usd ?? offer.usd;
      const created = await this.rt.hsp.createOrder({
        merchantName: this.rt.merchantName,
        payTo: terms?.payTo ?? payTo,
        cart: {
          contentsId: `tp-${intent.payerFlowId}`,
          paymentRequestId: terms?.paymentRequestId ?? paymentRequestId,
          cartExpiry: terms
            ? new Date(Number(terms.expiresAt) * 1000)
            : new Date(this.rt.now().getTime() + 30 * 60_000),
          items: [{ label: terms?.label ?? offer.label, usd }],
          totalUsd: usd,
          network,
          token,
        },
      });
      const order = await this.rt.hsp.getOrder(created.flowId);
      this.orders.set(created.paymentRequestId, {
        hspFlowId: created.flowId,
        paymentRequestId: created.paymentRequestId,
        sku: offer.sku,
        usd,
        payTo: terms?.payTo ?? payTo,
        payerFlowId: intent.payerFlowId,
      });
      // Its institution accepts only an order signed by the registered vendor agent, once (F3, F7).
      if (signed)
        await this.institution.noteOrder(created.paymentRequestId, signed.terms, signed.signature, created.flowId);
      return {
        state: "input-required",
        metadata: {
          "x402.payment.status": "payment-required",
          "x402.payment.required": order.methodData,
          "hsp.order": {
            flowId: created.flowId,
            paymentRequestId: created.paymentRequestId,
            paymentUrl: created.paymentUrl,
            merchantName: this.rt.merchantName,
            payTo: order.payTo,
            usd: order.totalUsd,
            sku: offer.sku,
            label: terms?.label ?? offer.label,
            cartExpiry: order.cartExpiry?.toISOString() ?? null,
            deliveryContentHash: createDelivery(
              { sku: offer.sku, paymentRequestId: created.paymentRequestId, payerFlowId: intent.payerFlowId },
              content,
            ).contentHash,
            network: network.network,
            chainId: network.chainId,
            token: token.address,
            coin: token.symbol,
          },
          "travelpass.requirements": {
            beneficiaryInstitutionId: this.def.institutionId,
            beneficiaryAgent: this.address,
          },
          ...(signed ? { "travelpass.vendorOrder": signed } : {}),
          ...(tampered ? { "travelpass.demo": "compromised vendor agent (labelled demo toggle)" } : {}),
        },
      };
    });
  }

  /** Delivers only on HSP safe/finalized + attribution AND an HSK ledger record that is Settled. */
  private async deliver(p: { flowId: string; paymentRequestId: string }, recordId: Hex): Promise<Reply> {
    const book = this.orders.get(p.paymentRequestId);
    const fail = (reason: string): Reply => ({
      state: "failed",
      metadata: { "x402.payment.status": "payment-failed", "travelpass.reasonCode": reason },
    });
    if (!book || book.hspFlowId !== p.flowId) return fail("PAYMENT_UNKNOWN");
    return this.rt.flowCtx.run({ flowId: book.payerFlowId }, async () => {
      const q = await this.rt.hsp.queryPayment({ flowId: p.flowId, expectedMerchantName: this.rt.merchantName });
      if (q.attributionVerified !== true || classifyStatus(q.status) !== "success")
        return fail(`HSP_STATUS_${q.status}`);
      const rec = await this.rt.ledger.ledger.getRecord(recordId);
      const ok =
        rec.status === "Settled" &&
        rec.paymentRef === paymentRefFor(p.paymentRequestId) &&
        sameAddress(rec.beneficiaryAgent, this.address) &&
        rec.amountUsd6 === parseUsd(book.usd);
      if (!ok) return fail("LEDGER_NOT_SETTLED");
      return {
        state: "completed",
        metadata: {
          "x402.payment.status": "payment-completed",
          "x402.payment.receipts": [
            { success: true, transaction: q.txHash, network: q.network, payer: q.payerAddress },
          ],
          "travelpass.recordId": recordId,
        },
        artifacts: [
          {
            name: book.sku,
            description: "Fictional sample deliverable",
            data: createDelivery(
              { sku: book.sku, paymentRequestId: book.paymentRequestId, payerFlowId: book.payerFlowId },
              DELIVERABLES[book.sku],
            ),
          },
        ],
      };
    });
  }
}
