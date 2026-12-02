import { a2aRouter, buildAgentCard, type Incoming, type Reply } from "@travelpass/a2a";
import { explainVerdict } from "@travelpass/ai";
import type { Wallet } from "@travelpass/chain";
import { selectEffectivePolicy } from "@travelpass/config";
import {
  type Attestation,
  attestationDigest,
  attestationFromJson,
  attestationToJson,
  authorityHash,
  authorityScopeHash,
  BeneficiaryPartSchema,
  canonicalHash,
  checkAuthority,
  checkTravelRuleComplete,
  detectStructuring,
  type Envelope,
  institutionIdToBytes32,
  legalName,
  OriginatorPartSchema,
  openJson,
  parseUsd,
  recordIdFor,
  recoverAttestationSigner,
  type ScreeningReport,
  type SignedAgentAuthority,
  STRUCTURING_COUNT_WINDOW_MS,
  type StepUp,
  sameAddress,
  screen,
  screeningHash,
  sealJson,
  settlementTypedData,
  signAttestation,
  signPaymentConsent,
  stepUpApprovalDigest,
  travelRuleHash,
  verifyBeforeSign,
  verifyStepUp,
  x25519PublicKey,
} from "@travelpass/core";
import { type PreparedPayment, verifySettlement } from "@travelpass/hsp";
import type { Address, Hex } from "viem";
import { hashTypedData } from "viem";
import { preparedBinding } from "./authorization";
import {
  type DecisionBasis,
  decisionDigest,
  type InstitutionDecision,
  registryRefusal,
  signDecision,
  verifyInstitutionDecision,
} from "./decision-provenance";
import { authenticatedMetadata, verifyInstitutionMetadata } from "./institution-auth";
import type { InstitutionContext } from "./institution-context";
import { institutionPolicyHash } from "./institution-context";
import {
  type SignedVendorOrder,
  type VendorOrderTerms,
  vendorOrderDigest,
  verifySignedVendorOrder,
} from "./vendor-signer";
import {
  AGENTS,
  type AgentDef,
  BLOCKED_JURISDICTIONS,
  beneficiaryPart,
  INSTITUTION_AGENT_LIMIT_USD,
  INSTITUTIONS,
  type InstitutionDef,
  type InstitutionId,
  institutionUrl,
  originatorPart,
  PRINCIPALS,
  principalRef,
  WATCHLIST,
} from "./world";

export type Draft = {
  recordId: Hex;
  paymentRef: Hex;
  paymentRequestId: string;
  amountUsd6: string;
  asset: Address;
  settlementChainId: number;
  originatorAgent: Address;
  beneficiaryAgent: Address;
  originatorInstitution: InstitutionId;
  beneficiaryInstitution: InstitutionId;
  purpose: string;
};

type Session = {
  role: "originator" | "beneficiary";
  draft: Draft;
  originatorEnvelope: Envelope;
  beneficiaryEnvelope?: Envelope;
  originatorScreening?: ScreeningReport;
  beneficiaryScreening?: ScreeningReport;
  authority?: SignedAgentAuthority;
  stepUp?: StepUp | null;
  attestation?: ReturnType<typeof attestationToJson>;
  originatorSignature?: Hex;
  beneficiarySignature?: Hex;
  attestTx?: Hex;
  status: string;
};

export type Clearance =
  | {
      ok: true;
      attestation: Attestation;
      txHash: Hex;
      blockTime: Date;
      originatorSignature: Hex;
      beneficiarySignature: Hex;
      originatorScreening: ScreeningReport;
      beneficiaryScreening: ScreeningReport;
    }
  | {
      ok: false;
      reasonCode: string;
      by: InstitutionId;
      detail: string;
      report?: ScreeningReport;
      txHash?: Hex;
      decision?: InstitutionDecision;
    };

/**
 * Explainable, signed refusal record (F8): which institution decided, under which policy version and jurisdiction, as
 * which registered signer, for which record/flow and terms, on what basis. Produced and signed inside the deciding
 * institution's own process; the counterparty's record travels inside its authenticated A2A reply.
 */
export type { InstitutionDecision } from "./decision-provenance";

const evidence = (r: unknown) => canonicalHash(r);

/** An institution refused its exact-payment consent under its own policy: carries its signed decision (F8 veto). */
export class InstitutionVeto extends Error {
  constructor(
    message: string,
    readonly decision: InstitutionDecision,
  ) {
    super(message);
  }
}

export type VendorOrder = { vendor: string; payTo: Address; usd: string; hspFlowId: string };
/** The vendor order digest and verifier live with the vendor signing boundary (F7). */
export { vendorOrderDigest } from "./vendor-signer";

const REASON_CODE = /^[A-Z][A-Z0-9_]{2,31}$/;
/** Screening refusals that enforce the regulator's deny list are regulator interventions; the rest are screening. */
const screeningBasis = (code: string): DecisionBasis =>
  code.startsWith("DENYLIST_") ? "regulator:deny-list" : "screening";
/** The payment request id the vendor agent creates for a payer flow (`vendor.ts`): binds an order to exactly one flow. */
export const paymentRequestIdFor = (flowId: string) => `tp-pr-${flowId}`;

/**
 * One licensed institution's compliance node (SDD §8.4): sends/receives the Travel Rule exchange
 * over A2A, screens the counterparty, co-signs the EIP-712 attestation and anchors decisions on HSK.
 */
export class ComplianceNode {
  /** Institution-operator order entries (administrative route; no vendor signature, never refusal evidence). */
  private readonly orders = new Map<string, VendorOrder>();

  constructor(
    private readonly rt: InstitutionContext,
    readonly def: InstitutionDef,
  ) {}

  get url() {
    return this.rt.endpoints?.[this.def.id] ?? institutionUrl(this.rt.baseUrl, this.def.id);
  }
  get wallet(): Wallet {
    return this.rt.wallet;
  }
  private get account() {
    return this.rt.signer;
  }
  private get secret(): Hex {
    return this.rt.secret;
  }

  card() {
    return buildAgentCard({
      name: `${this.def.name} - compliance node`,
      description: "Travel Rule + Know-Your-Agent exchange between licensed institutions (fictional institution)",
      url: this.url,
      skills: [
        { id: "travel-rule", name: "Travel Rule exchange", description: "IVMS101 + signed agent mandate, encrypted" },
        { id: "co-sign", name: "Co-sign clearance", description: "EIP-712 attestation anchored on HSK Chain" },
      ],
      travelpassExtUri: this.rt.env.TRAVELPASS_EXT_URI,
      travelpass: {
        institutionId: this.def.id,
        agentAddress: this.account.address,
        registry: { chainId: this.rt.ledger.chainId, address: this.rt.ledger.deployment.registry },
        travelRuleThresholdUsd: "0",
        kya: true,
      },
    });
  }

  router() {
    return a2aRouter(this.card(), (i) => this.handle(i));
  }

  /**
   * Vendors tell their own institution about orders they created (used to check paymentRef). Accepted only when signed
   * by the named vendor agent's registered key, for a vendor that is this institution's customer; an order once noted
   * is never replaced (F3: the coordinator cannot inject or rewrite order facts).
   */
  async noteOrder(paymentRequestId: string, terms: VendorOrderTerms, signature: Hex, hspFlowId?: string) {
    if (typeof paymentRequestId !== "string" || !paymentRequestId || paymentRequestId.length > 128)
      throw new Error("invalid payment request id");
    if (hspFlowId !== undefined && (typeof hspFlowId !== "string" || hspFlowId.length > 128))
      throw new Error("invalid HSP flow id");
    const def = (AGENTS as Record<string, AgentDef | undefined>)[String(terms?.vendor)];
    if (def?.role !== "vendor" || def.institutionId !== this.def.id)
      throw new Error("order names no vendor agent of this institution");
    // F7: the order must be the registered vendor agent's own signed v2 order (vendor identity, sku, price, payee,
    // terms, validity window and order id); a modified, expired, foreign or substituted order is refused.
    const vendor = this.rt.address(def.keyRole);
    const verdict = await verifySignedVendorOrder(
      { terms, signature },
      {
        scope: { chainId: this.rt.ledger.chainId, registry: this.rt.ledger.deployment.registry },
        now: this.rt.now(),
        expectedVendorAgent: vendor,
      },
    );
    if (!verdict.ok) throw new Error(`vendor order refused: ${verdict.detail}`);
    const t = verdict.terms;
    if (t.institution !== this.def.id || t.paymentRequestId !== paymentRequestId)
      throw new Error("vendor order refused: signed for another institution or payment request");
    const registered = await this.rt.ledger.registry.getAgent(vendor);
    if (registered.status === "None" || registered.institutionId !== this.def.id)
      throw new Error("vendor agent is not registered under this institution");
    if (this.orders.has(paymentRequestId))
      throw new Error("vendor order refused: an operator order is already noted for this payment request");
    // Replay (durable, survives a restart inside the validity window): the order is bound to the record of the payer
    // flow it was signed for, and one order id, one payment request and one record are noted at most once, in one
    // atomic insert in this institution's own store. Re-noting the identical order for the same record (a retry) is
    // idempotent; a second HSP order, a different order or a different record is refused. The signed order is kept so
    // a counterparty institution can verify the vendor's own signature before attributing a refusal (F8).
    const scope = { chainId: this.rt.ledger.chainId, registry: this.rt.ledger.deployment.registry };
    try {
      this.rt.store.noteVendorOrder({
        orderId: t.orderId,
        institution: this.def.id,
        vendor: t.vendor,
        paymentRequestId,
        recordId: recordIdFor(t.payerFlowId),
        digest: vendorOrderDigest(scope, t),
        hspFlowId: hspFlowId ?? "",
        expiresMs: Number(t.expiresAt) * 1000,
        notedMs: this.rt.now().getTime(),
        signed: { terms: t, signature } satisfies SignedVendorOrder,
      });
    } catch (error) {
      throw new Error(`vendor order refused: ${(error as Error).message}`);
    }
  }
  /** The vendor-signed order noted for a payment request (durable), with the record it is bound to. */
  private signedOrder(paymentRequestId: string) {
    const row = this.rt.store.vendorOrder<SignedVendorOrder>(this.def.id, paymentRequestId);
    if (!row) return null;
    const { terms, signature } = row.signed;
    const order: VendorOrder = { vendor: terms.vendor, payTo: terms.payTo, usd: terms.usd, hspFlowId: row.hspFlowId };
    return { order, terms, signature, recordId: row.recordId as Hex, expiresMs: row.expiresMs };
  }
  /** Institution-operator order entry (administrative route only). Carries no vendor signature: never refusal evidence. */
  async noteOrderAsOperator(paymentRequestId: string, o: VendorOrder) {
    const def = (AGENTS as Record<string, AgentDef | undefined>)[o.vendor];
    if (!def || def.institutionId !== this.def.id) throw new Error("order names no vendor agent of this institution");
    if (this.signedOrder(paymentRequestId))
      throw new Error("a vendor-signed order is already noted for this payment request");
    this.recordOrder(paymentRequestId, o);
  }
  private recordOrder(paymentRequestId: string, o: VendorOrder) {
    const order: VendorOrder = { vendor: o.vendor, payTo: o.payTo, usd: o.usd, hspFlowId: o.hspFlowId };
    const existing = this.orders.get(paymentRequestId);
    if (existing && canonicalHash(existing) !== canonicalHash(order))
      throw new Error("a different order is already noted for this payment request");
    this.orders.set(paymentRequestId, order);
  }

  /** A vendor-signed order this institution received directly from its vendor agent, for a peer institution (F8). */
  private orderEvidence(paymentRequestId: string): { order: VendorOrderTerms; signature: Hex } | null {
    const signed = this.signedOrder(paymentRequestId);
    return signed ? { order: signed.terms, signature: signed.signature } : null;
  }

  /**
   * Fetches the vendor-signed order for a payment request from the vendor's own institution (over authenticated A2A, or
   * locally when it is this institution) and verifies the vendor agent's signature itself. The coordinator never
   * supplies the evidence, so it cannot alter the order facts the refusal is derived from.
   */
  private async fetchVendorOrder(paymentRequestId: string, vendorDef: AgentDef) {
    const inst = vendorDef.institutionId;
    let evidence: { order: VendorOrderTerms; signature: Hex } | null = null;
    if (inst === this.def.id) evidence = this.orderEvidence(paymentRequestId);
    else {
      const r = await this.sendTr(inst, "order-evidence", { paymentRequestId });
      const p = r.metadata["travelpass.tr.payload"] as { order?: VendorOrderTerms; signature?: Hex } | undefined;
      if (r.metadata["travelpass.tr.phase"] === "order-evidence" && p?.order && p.signature)
        evidence = { order: p.order, signature: p.signature };
    }
    if (!evidence) throw new Error("no vendor-signed order for this payment request at the vendor's institution");
    // F7: the evidence is the vendor signing role's v2 order, verified here against the registered vendor agent.
    const scope = { chainId: this.rt.ledger.chainId, registry: this.rt.ledger.deployment.registry };
    const verdict = await verifySignedVendorOrder(
      { terms: evidence.order, signature: evidence.signature },
      { scope, now: this.rt.now(), expectedVendorAgent: this.rt.address(vendorDef.keyRole) },
    );
    if (!verdict.ok) throw new Error(`vendor order evidence refused: ${verdict.detail}`);
    const order = verdict.terms;
    if (order.vendor !== vendorDef.id || order.institution !== inst || order.paymentRequestId !== paymentRequestId)
      throw new Error("order names a different vendor, institution or payment request");
    return { order, signature: evidence.signature, digest: vendorOrderDigest(scope, order) };
  }

  /** Keeps a counterparty's decision only if it verifies (registered signer, this record, the stated reason). */
  private async peerDecision(raw: unknown, peer: InstitutionId, recordId: Hex, reasonCode: string) {
    if (!raw || typeof raw !== "object") return {};
    const decision = raw as InstitutionDecision;
    try {
      const verified = await verifyInstitutionDecision(decision, {
        chainId: this.rt.ledger.chainId,
        ledger: this.rt.ledger.deployment.ledger,
        recordId,
        institution: peer,
        reasonCode,
        registeredSigner: await this.signerOf(peer),
      });
      return verified.ok ? { decision } : {};
    } catch {
      return {};
    }
  }

  /** Each process validates the exact HSP preparation under its own policy before signing transaction consent. */
  async consentPayment(recordId: Hex, prepared: PreparedPayment) {
    const s = this.session(recordId, "originator") ?? this.session(recordId, "beneficiary");
    if (!s?.authority || !s.attestation || !["cleared", "accepted"].includes(s.status))
      throw new Error("institution has no completed bilateral clearance for this record");
    const d = s.draft;
    if (prepared.paymentRequestId !== d.paymentRequestId)
      throw new Error("institution refuses a different prepared payment_request_id");
    if (!this.knownAuthorityIssuer(s.authority, d.originatorAgent))
      throw new Error("unrecognized principal authority issuer");
    const policy = this.effectivePolicy();
    // A refusal under this institution's own policy or registry view is its veto: signed here, bound to the record.
    const veto = async (code: string, basis: DecisionBasis, message: string) =>
      new InstitutionVeto(
        message,
        await this.decision(recordId, code, { terms: { draft: d, preparation: preparedBinding(prepared) }, basis }),
      );
    if (policy.allowedPurposes && !policy.allowedPurposes.includes(d.purpose))
      throw await veto("POLICY_PURPOSE", "policy", `institution policy ${policy.version} refuses purpose ${d.purpose}`);
    const originator = INSTITUTIONS[d.originatorInstitution];
    const beneficiary = INSTITUTIONS[d.beneficiaryInstitution];
    const [registeredOriginator, registeredBeneficiary] = await Promise.all([
      this.rt.ledger.registry.getInstitution(d.originatorInstitution),
      this.rt.ledger.registry.getInstitution(d.beneficiaryInstitution),
    ]);
    if (
      registeredOriginator?.jurisdiction !== originator.jurisdiction ||
      registeredBeneficiary?.jurisdiction !== beneficiary.jurisdiction
    )
      throw new Error("institution jurisdiction does not match registry");
    const active = await Promise.all([
      this.rt.ledger.registry.isAgentActive(d.originatorAgent),
      this.rt.ledger.registry.isAgentActive(d.beneficiaryAgent),
    ]);
    if (active.some((value) => !value))
      throw await veto("AGENT_FROZEN", "registry:agent-status", "institution refuses inactive payer or payee");
    if (![originator.jurisdiction, beneficiary.jurisdiction].every((j) => policy.allowedJurisdictions.includes(j)))
      throw await veto("JURISDICTION_BLOCKED", "policy", "institution policy refuses this amount or jurisdiction");
    if (BigInt(d.amountUsd6) > parseUsd(policy.maxPaymentUsd))
      throw await veto("POLICY_AMOUNT_EXCEEDED", "policy", "institution policy refuses this amount or jurisdiction");
    const authority = await checkAuthority(s.authority, {
      originatorAgent: d.originatorAgent,
      purpose: d.purpose,
      amountUsd6: BigInt(d.amountUsd6),
      asset: { chainId: d.settlementChainId, token: d.asset },
      counterpartyJurisdictions: [originator.jurisdiction, beneficiary.jurisdiction],
      now: this.rt.now(),
      stepUp: s.stepUp ?? null,
      recordId,
      beneficiaryAgent: d.beneficiaryAgent,
    });
    if (!authority.ok) throw new Error(`institution refuses authority: ${authority.detail}`);
    if (!this.claimStepUpNonce(s.stepUp)) throw new Error("institution refuses a reused step-up nonce");
    const { token, reader, chainId } = this.rt.settlement;
    const [name, version, balance] = await Promise.all([
      reader.name(),
      reader.version(),
      reader.balanceOf(d.originatorAgent),
    ]);
    const vbs = verifyBeforeSign({
      prepared,
      network: { chainId, tokenAddress: token.address, decimals: token.decimals, protocol: "eip3009" },
      allowlisted: token,
      protocol: "eip3009",
      expected: {
        vendorRegisteredAddress: d.beneficiaryAgent,
        attestationBeneficiaryAgent: d.beneficiaryAgent,
        payer: d.originatorAgent,
        orderUsd6: BigInt(d.amountUsd6),
        allowedUsd6: parseUsd(s.stepUp?.amountUsd ?? s.authority.authority.maxPerPaymentUsd),
      },
      slippageBps: policy.slippageBps,
      feeCeilingRaw: (parseUsd(policy.maxFeeUsd) * 10n ** BigInt(token.decimals)) / 1_000_000n,
      now: this.rt.now(),
      nonceUsed: () => false,
      onchain: { name, version, balance },
    });
    if (!vbs.ok) throw new Error(`institution refuses transaction: ${vbs.firstFailure?.id}`);
    const a = attestationFromJson(s.attestation);
    const record = await this.rt.ledger.ledger.getRecord(recordId);
    const digest = attestationDigest(a, this.rt.ledger.chainId, this.rt.ledger.deployment.ledger as Address);
    if (
      record.status !== "Cleared" ||
      record.attestationDigest !== digest ||
      a.expiresAt <= BigInt(Math.floor(this.rt.now().getTime() / 1000))
    )
      throw new Error("institution clearance is missing, different or expired");
    const consent = await signPaymentConsent(
      this.account,
      {
        recordId,
        preparationHash: preparedBinding(prepared),
        signingDigest: hashTypedData(prepared.eip712 as never),
        authorityHash: authorityHash(s.authority, s.stepUp ?? null),
        attestationDigest: digest,
        institutionId: institutionIdToBytes32(this.def.id),
        policyHash: institutionPolicyHash(policy),
        version: 2,
        scopeHash: authorityScopeHash({
          purpose: d.purpose,
          originatorJurisdiction: originator.jurisdiction,
          beneficiaryJurisdiction: beneficiary.jurisdiction,
        }),
        expiresAt: Math.min(
          Math.floor(prepared.quoteExpiresAt.getTime() / 1000),
          Number(a.expiresAt),
          Math.floor(this.rt.now().getTime() / 1000) + 60,
        ).toString(),
      },
      this.rt.ledger.chainId,
      this.rt.ledger.deployment.ledger as Address,
    );
    // Remember the institution-approved authorization independently of coordinator input.
    // A later settlement command must prove this exact debit on the settlement chain.
    const key = `payment-consent:${this.def.id}:${recordId.toLowerCase()}`;
    const old = this.rt.store.getKv<Record<string, unknown>[]>(key) ?? [];
    const witness = {
      binding: preparedBinding(prepared),
      payer: d.originatorAgent,
      payTo: prepared.payTo,
      value: prepared.tokenTotalRaw,
      nonce: String(prepared.eip712.message.nonce),
      chainId: this.rt.settlement.chainId,
      token: this.rt.settlement.token.address,
    };
    this.rt.store.setKv(key, [...old.filter((entry) => entry.binding !== witness.binding), witness]);
    return consent;
  }

  /** Sessions are kept per role, so a same-institution exchange (S5) keeps both sides apart. */
  private session(recordId: string, role: Session["role"] = "beneficiary"): Session | null {
    return this.rt.store.session<Session>(recordId, `${this.def.id}:${role}`);
  }
  private save(recordId: string, s: Session) {
    this.rt.store.saveSession(recordId, `${this.def.id}:${s.role}`, s);
  }

  private async recipientKey(id: InstitutionId | "REGULATOR"): Promise<Hex> {
    if (id === "REGULATOR") return this.rt.ledger.registry.regulatorEncryptionKey();
    const inst = await this.rt.ledger.registry.getInstitution(id);
    if (!inst) throw new Error(`institution ${id} not registered`);
    return inst.encryptionKey;
  }

  /** Counterparty + REGULATOR + this institution (deduplicated for same-institution exchanges). */
  private async recipients(counterparty: InstitutionId) {
    const out = [
      { kid: "REGULATOR", publicKey: await this.recipientKey("REGULATOR") },
      { kid: this.def.id, publicKey: x25519PublicKey(this.secret) as Hex },
    ];
    if (counterparty !== this.def.id)
      out.unshift({ kid: counterparty, publicKey: await this.recipientKey(counterparty) });
    return out;
  }

  private async signerOf(id: InstitutionId): Promise<Address> {
    const inst = await this.rt.ledger.registry.getInstitution(id);
    if (!inst) throw new Error(`institution ${id} not registered`);
    return inst.signer;
  }

  private agentDefByAddress(a: Address): AgentDef | undefined {
    return Object.values(AGENTS).find((d) => sameAddress(this.rt.address(d.keyRole), a));
  }

  /**
   * Single-use principal step-up nonce (F2), persisted in this institution's own store: a nonce authorizes exactly one
   * signed approval. The same approval may be re-checked (consent retries, both roles of a same-institution exchange).
   */
  private claimStepUpNonce(stepUp: StepUp | null | undefined): boolean {
    const approval = stepUp?.principalApproval?.approval;
    if (!approval) return true;
    const key = `step-up-nonce:${this.def.id}:${approval.nonce.toLowerCase()}`;
    const digest = stepUpApprovalDigest(approval);
    const prior = this.rt.store.getKv<{ digest: Hex; recordId: Hex }>(key);
    if (prior) return prior.digest === digest;
    this.rt.store.setKv(key, { digest, recordId: approval.recordId });
    return true;
  }

  private knownAuthorityIssuer(signed: SignedAgentAuthority, agent: Address) {
    const definition = this.agentDefByAddress(agent);
    if (!definition) return false;
    const principal = PRINCIPALS[definition.principalId];
    return (
      sameAddress(signed.authority.principalSigner, this.rt.address(principal.keyRole)) &&
      signed.authority.principalRef === principalRef(principal)
    );
  }

  async handle(i: Incoming): Promise<Reply> {
    const phase = i.metadata["travelpass.tr.phase"];
    const payload = i.metadata["travelpass.tr.payload"] as Record<string, unknown>;
    if (this.rt.authenticate) {
      try {
        const peer = await verifyInstitutionMetadata(this.rt, this.def.id, i.metadata);
        // A vendor-signed order is shared with any authenticated peer institution (it verifies the vendor's signature).
        const originator =
          phase === "order-evidence"
            ? peer
            : phase === "request"
              ? (payload.draft as Draft)?.originatorInstitution
              : this.session(String(payload.recordId))?.draft.originatorInstitution;
        if (peer !== originator) throw new Error("request peer is not this record's originator institution");
      } catch {
        return this.reject(String(payload?.recordId ?? "unavailable"), "TRAVEL_RULE_INVALID");
      }
    }
    if (phase === "order-evidence") {
      const evidence = this.orderEvidence(String(payload?.paymentRequestId));
      return evidence
        ? {
            state: "completed",
            metadata: { "travelpass.tr.phase": "order-evidence", "travelpass.tr.payload": evidence },
          }
        : { state: "rejected", metadata: { "travelpass.error": "no vendor-signed order for this payment request" } };
    }
    if (phase === "request") return this.onRequest(payload as { draft: Draft; originatorEnvelope: Envelope });
    if (phase === "confirm") return this.onConfirm(payload as never);
    if (phase === "abort") {
      const s = this.session(String(payload.recordId));
      if (s) this.save(String(payload.recordId), { ...s, status: `aborted:${String(payload.reasonCode)}` });
      return { state: "canceled", metadata: { "travelpass.tr.phase": "aborted" } };
    }
    return { state: "rejected", metadata: { "travelpass.error": `unknown phase ${String(phase)}` } };
  }

  /** The policy version in force now (fails closed on a gap or overlap in a versioned profile). */
  private effectivePolicy() {
    return this.rt.policies ? selectEffectivePolicy(this.rt.policies, this.rt.now()) : this.rt.policy;
  }

  /**
   * The institution's own signed decision (F8). Signed here, inside the institution process, with its registered signer;
   * binds the ledger deployment, record (and flow, when known), the exact terms, the evidence and the basis.
   */
  private async decision(
    recordId: string,
    reasonCode: string,
    o: { flowId?: string | null; terms?: unknown; evidenceHash?: Hex | null; basis: DecisionBasis },
  ): Promise<InstitutionDecision> {
    let policy = this.rt.policy;
    try {
      policy = this.effectivePolicy();
    } catch {
      /* no version in force: record against the base policy; the refusal itself is the decision */
    }
    return signDecision(this.account, {
      chainId: this.rt.ledger.chainId,
      ledger: this.rt.ledger.deployment.ledger,
      institution: this.def.id,
      jurisdiction: this.def.jurisdiction,
      policyVersion: policy.version,
      policyHash: institutionPolicyHash(policy),
      responsibleSigner: this.account.address,
      reasonCode,
      recordId,
      flowId: o.flowId ?? null,
      termsHash: o.terms === undefined ? null : canonicalHash(o.terms),
      evidenceHash: o.evidenceHash ?? null,
      basis: o.basis,
      decidedAt: this.rt.now().toISOString(),
    });
  }

  private async reject(
    recordId: string,
    reasonCode: string,
    report?: ScreeningReport,
    o: { terms?: unknown; basis?: DecisionBasis; decision?: InstitutionDecision } = {},
  ): Promise<Reply> {
    const decision =
      o.decision ??
      (await this.decision(recordId, reasonCode, {
        terms: o.terms,
        evidenceHash: report ? evidence(report) : null,
        basis: o.basis ?? (report ? "screening" : "travel-rule"),
      }));
    return {
      state: "failed",
      metadata: {
        "travelpass.tr.phase": "rejected",
        "travelpass.tr.payload": {
          recordId,
          reasonCode,
          decision,
          ...(report ? { beneficiaryScreening: report } : {}),
        },
      },
    };
  }

  /** Beneficiary side: open the originator part, verify the mandate, screen, answer. */
  private async onRequest(p: { draft: Draft; originatorEnvelope: Envelope }): Promise<Reply> {
    const d = p.draft;
    const self = this.def;
    const terms = { draft: d };
    if (d?.beneficiaryInstitution !== self.id) return this.reject(String(d?.recordId), "TRAVEL_RULE_INVALID");
    const benef = this.agentDefByAddress(d.beneficiaryAgent);
    const signed = this.signedOrder(d.paymentRequestId);
    const order = signed?.order ?? this.orders.get(d.paymentRequestId);
    if (!benef || benef.institutionId !== self.id)
      return this.reject(d.recordId, "AGENT_NOT_REGISTERED", undefined, { terms, basis: "registry:agent-status" });
    // A vendor-signed order backs only the record of the payer flow it was signed for (durable binding).
    if (signed && signed.recordId.toLowerCase() !== String(d.recordId).toLowerCase())
      return this.reject(d.recordId, "TRAVEL_RULE_INVALID", undefined, {
        terms: { ...terms, order: signed.order },
        basis: "vendor-signed-order",
      });
    if (signed && this.rt.now().getTime() >= signed.expiresMs)
      return this.reject(d.recordId, "EXPIRED", undefined, { terms, basis: "vendor-signed-order" });
    if (!order || !sameAddress(order.payTo, d.beneficiaryAgent) || parseUsd(order.usd) !== BigInt(d.amountUsd6)) {
      return this.reject(
        d.recordId,
        order && !sameAddress(order.payTo, d.beneficiaryAgent) ? "PAYEE_MISMATCH" : "AMOUNT_MISMATCH",
        undefined,
        { terms: { ...terms, order: order ?? null }, basis: "vendor-signed-order" },
      );
    }
    let part: ReturnType<typeof OriginatorPartSchema.parse>;
    try {
      part = OriginatorPartSchema.parse(openJson(p.originatorEnvelope, self.id, this.secret));
    } catch {
      return this.reject(d.recordId, "TRAVEL_RULE_INVALID", undefined, { terms });
    }
    const t = part.transfer;
    if (!this.knownAuthorityIssuer(part.authority, d.originatorAgent))
      return this.reject(d.recordId, "AUTHORITY_INVALID", undefined, { terms, basis: "authority" });
    if (
      t.amountUsd6 !== d.amountUsd6 ||
      !sameAddress(t.asset, d.asset) ||
      t.settlementChainId !== d.settlementChainId
    ) {
      return this.reject(d.recordId, "TRAVEL_RULE_INVALID", undefined, { terms });
    }
    const origInst = INSTITUTIONS[d.originatorInstitution];
    const jurisdictions = [origInst.jurisdiction, self.jurisdiction];
    let authority = await checkAuthority(part.authority, {
      originatorAgent: d.originatorAgent,
      purpose: d.purpose,
      amountUsd6: BigInt(d.amountUsd6),
      asset: { chainId: d.settlementChainId, token: d.asset },
      counterpartyJurisdictions: jurisdictions,
      now: this.rt.now(),
      stepUp: part.stepUp ?? null,
      recordId: d.recordId,
      beneficiaryAgent: d.beneficiaryAgent,
    });
    if (authority.ok && !this.claimStepUpNonce(part.stepUp))
      authority = { ok: false, code: "AUTHORITY_INVALID", detail: "step-up nonce was already used" };
    const person = part.originator.originatorPersons[0]?.legalPerson;
    const report = await screen(
      {
        recordId: d.recordId,
        screeningInstitutionId: self.id,
        subjectRole: "originator",
        subjectAgent: d.originatorAgent,
        subjectLegalName: legalName(person),
        subjectInstitutionId: origInst.id,
        subjectInstitutionRiskTier: origInst.riskTier,
        jurisdictions,
        blockedJurisdictions: BLOCKED_JURISDICTIONS,
        watchlist: WATCHLIST,
        amountUsd6: BigInt(d.amountUsd6),
        institutionLimitUsd6: parseUsd(INSTITUTION_AGENT_LIMIT_USD),
        travelRule: checkTravelRuleComplete(
          { kind: "originator", data: part },
          { krProfileRequired: origInst.jurisdiction === "KR" || self.jurisdiction === "KR" },
        ),
        authority: authority.ok
          ? { ok: true, detail: authority.detail }
          : { ok: false, code: authority.code, detail: authority.detail },
        kyc: { hasRecord: !!person?.customerIdentification },
        now: this.rt.now(),
      },
      this.rt.ledger.registry.view(),
    );
    report.explanation = explainVerdict(report);
    const session: Session = {
      role: "beneficiary",
      draft: d,
      originatorEnvelope: p.originatorEnvelope,
      beneficiaryScreening: report,
      authority: part.authority,
      stepUp: part.stepUp ?? null,
      status: report.verdict,
    };
    if (report.verdict !== "APPROVE") {
      const code = report.reasonCode ?? "SCREENING_REVIEW";
      const decision = await this.decision(d.recordId, code, {
        terms,
        evidenceHash: evidence(report),
        basis: screeningBasis(code),
      });
      let txHash: Hex | undefined;
      try {
        const tx = await this.rt.ledger.ledger.refuse(this.wallet, {
          recordId: d.recordId,
          originatorAgent: d.originatorAgent,
          beneficiaryAgent: d.beneficiaryAgent,
          refusingInstitution: self.id,
          reason: code,
          // The ledger record commits to this institution's signed decision (which commits to the screening report).
          evidenceHash: decisionDigest(decision),
        });
        txHash = tx.hash;
        this.rt.store.addChainTx({
          hash: tx.hash,
          chainId: this.rt.ledger.chainId,
          kind: "refuse",
          recordId: d.recordId,
        });
      } catch {
        /* recorded below without a tx */
      }
      this.save(d.recordId, { ...session, status: `rejected:${code}` });
      const r = await this.reject(d.recordId, code, report, { decision });
      (r.metadata["travelpass.tr.payload"] as Record<string, unknown>).refuseTx = txHash ?? null;
      return r;
    }
    const beneficiaryEnvelope = sealJson(
      beneficiaryPart({
        principal: PRINCIPALS[benef.principalId],
        institution: self,
        agentAddress: d.beneficiaryAgent,
      }),
      d.recordId,
      await this.recipients(origInst.id),
    );
    this.save(d.recordId, { ...session, beneficiaryEnvelope, status: "responded" });
    return {
      state: "input-required",
      metadata: {
        "travelpass.tr.phase": "response",
        "travelpass.tr.payload": { recordId: d.recordId, beneficiaryEnvelope, beneficiaryScreening: report },
      },
    };
  }

  /** Beneficiary side: recompute every hash and the digest, check the originator's signature, co-sign. */
  private async onConfirm(p: {
    recordId: Hex;
    attestation: unknown;
    originatorSignature: Hex;
    originatorScreening: ScreeningReport;
  }): Promise<Reply> {
    const s = this.session(p.recordId);
    if (s?.status !== "responded" || !s.beneficiaryEnvelope || !s.beneficiaryScreening || !s.authority) {
      return this.reject(p.recordId, "TRAVEL_RULE_INVALID");
    }
    const a = attestationFromJson(p.attestation);
    const d = s.draft;
    const checks: [boolean, string][] = [
      [a.travelRuleHash === travelRuleHash(s.originatorEnvelope, s.beneficiaryEnvelope), "travelRuleHash"],
      [a.screeningHash === screeningHash(p.originatorScreening, s.beneficiaryScreening), "screeningHash"],
      [a.authorityHash === authorityHash(s.authority, s.stepUp ?? null), "authorityHash"],
      [a.paymentRef === d.paymentRef && a.recordId === d.recordId, "paymentRef/recordId"],
      [a.amountUsd6 === BigInt(d.amountUsd6) && sameAddress(a.asset, d.asset), "amount/asset"],
      [a.settlementChainId === BigInt(d.settlementChainId), "settlement chain"],
      [
        sameAddress(a.originatorAgent, d.originatorAgent) && sameAddress(a.beneficiaryAgent, d.beneficiaryAgent),
        "agents",
      ],
      [
        a.originatorInstitution === institutionIdToBytes32(d.originatorInstitution) &&
          a.beneficiaryInstitution === institutionIdToBytes32(d.beneficiaryInstitution),
        "institutions",
      ],
      [Number(a.expiresAt) * 1000 > this.rt.now().getTime(), "not expired"],
      [p.originatorScreening.verdict === "APPROVE", "originator screening approved"],
    ];
    const failed = checks.find(([ok]) => !ok);
    if (failed) return this.reject(p.recordId, "TRAVEL_RULE_INVALID");
    const { chainId, deployment } = this.rt.ledger;
    const signer = await recoverAttestationSigner(a, p.originatorSignature, chainId, deployment.ledger as Address);
    if (!sameAddress(signer, await this.signerOf(d.originatorInstitution)))
      return this.reject(p.recordId, "TRAVEL_RULE_INVALID");
    const beneficiarySignature = await signAttestation(this.account, a, chainId, deployment.ledger as Address);
    this.save(p.recordId, {
      ...s,
      originatorScreening: p.originatorScreening,
      attestation: attestationToJson(a),
      originatorSignature: p.originatorSignature,
      beneficiarySignature,
      status: "accepted",
    });
    return {
      state: "completed",
      metadata: {
        "travelpass.tr.phase": "accepted",
        "travelpass.tr.payload": { recordId: p.recordId, beneficiarySignature },
      },
    };
  }

  /** Talks to the counterparty institution: over A2A, or in-process when it is this institution (S5). */
  private async sendTr(to: InstitutionId, phase: string, payload: unknown, taskId?: string) {
    const metadata = await authenticatedMetadata(this.rt, this.def.id, to, {
      "travelpass.tr.phase": phase,
      "travelpass.tr.payload": payload,
    });
    if (to === this.def.id) {
      const r = await this.handle({
        message: undefined as never,
        metadata,
        data: undefined,
        taskId: taskId ?? "",
        contextId: "",
      });
      return { state: r.state, metadata: r.metadata, taskId: taskId ?? "internal" };
    }
    const sent = await this.rt.a2a.send(this.rt.endpoints?.[to] ?? institutionUrl(this.rt.baseUrl, to), {
      metadata,
      ...(taskId ? { taskId } : {}),
    });
    return { state: sent.state, metadata: sent.metadata, taskId: sent.taskId };
  }

  /**
   * Originator side (SDD §4.1 steps 7–10): seal the originator part (IVMS101 + KR profile + signed
   * mandate), exchange with the beneficiary institution, screen the beneficiary, co-sign, attest on HSK.
   */
  /** Per payer-payee pair: the velocity read (structuring check) and its later write form one critical section. */
  private readonly clearLocks = new Map<string, Promise<unknown>>();

  /**
   * Concurrent clearances for the same payer and payee are serialized. Otherwise each would read the payment
   * history before any had recorded its own payment, and three concurrent sub-limit payments would all pass the
   * structuring check that refuses the third when they are sequential.
   */
  async clear(i: Parameters<ComplianceNode["clearSerialized"]>[0]): Promise<Clearance> {
    const key = `${i.draft.originatorAgent.toLowerCase()}>${i.draft.beneficiaryAgent.toLowerCase()}`;
    const prev = this.clearLocks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => this.clearSerialized(i));
    const tail = run.catch(() => undefined);
    this.clearLocks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.clearLocks.get(key) === tail) this.clearLocks.delete(key);
    }
  }

  private async clearSerialized(i: {
    flowId: string;
    draft: Draft;
    authority: SignedAgentAuthority;
    stepUp: StepUp | null;
    maxPerPaymentUsd6: bigint;
    onStep: (
      step: "TR_REQUESTED" | "TR_RESPONDED" | "SCREENED",
      detail: string,
      data?: Record<string, unknown>,
    ) => void;
  }): Promise<Clearance> {
    const d = i.draft;
    const self = this.def;
    const payer = this.agentDefByAddress(d.originatorAgent);
    if (!payer || payer.institutionId !== self.id)
      throw new Error("originator agent is not this institution's customer");
    // F8: every record this institution clears or refuses is bound to exactly one flow.
    if (typeof i.flowId !== "string" || d.recordId?.toLowerCase() !== recordIdFor(i.flowId).toLowerCase())
      throw new Error("record id is not derived from the reported flow");
    const terms = { draft: d };
    if (!this.knownAuthorityIssuer(i.authority, d.originatorAgent))
      return {
        ok: false,
        reasonCode: "AUTHORITY_INVALID",
        by: self.id,
        detail: "mandate issuer does not match the configured customer",
        decision: await this.decision(d.recordId, "AUTHORITY_INVALID", { flowId: i.flowId, terms, basis: "authority" }),
      };
    if (i.stepUp) {
      // The originator authenticates a coordinator-supplied step-up before sealing or committing it (F2).
      const step = await verifyStepUp(i.authority, i.stepUp, {
        recordId: d.recordId,
        payer: d.originatorAgent,
        payee: d.beneficiaryAgent,
        token: d.asset,
        settlementChainId: d.settlementChainId,
        amountUsd6: BigInt(d.amountUsd6),
        now: this.rt.now(),
      });
      const reused = step.ok && !this.claimStepUpNonce(i.stepUp);
      if (!step.ok || reused)
        return {
          ok: false,
          reasonCode: step.ok ? "AUTHORITY_INVALID" : step.code,
          by: self.id,
          detail: step.ok ? "step-up nonce was already used" : step.detail,
          decision: await this.decision(d.recordId, step.ok ? "AUTHORITY_INVALID" : step.code, {
            flowId: i.flowId,
            terms: { ...terms, stepUp: i.stepUp },
            basis: "authority",
          }),
        };
    }
    const benefInst = INSTITUTIONS[d.beneficiaryInstitution];
    const part = originatorPart({
      principal: PRINCIPALS[payer.principalId],
      institution: self,
      agentAddress: d.originatorAgent,
      authority: i.authority,
      stepUp: i.stepUp,
      amountUsd6: BigInt(d.amountUsd6),
      asset: d.asset,
      settlementChainId: d.settlementChainId,
      purpose: d.purpose,
    });
    const originatorEnvelope = sealJson(part, d.recordId, await this.recipients(benefInst.id));
    this.save(d.recordId, {
      role: "originator",
      draft: d,
      originatorEnvelope,
      authority: i.authority,
      stepUp: i.stepUp,
      status: "requested",
    });
    i.onStep(
      "TR_REQUESTED",
      `Sealed IVMS101 + KR profile + signed mandate for ${originatorEnvelope.recipients.map((r) => r.kid).join(", ")}`,
      {
        recipients: originatorEnvelope.recipients.map((r) => r.kid),
      },
    );

    const res = await this.sendTr(benefInst.id, "request", { draft: d, originatorEnvelope });
    const payload = res.metadata["travelpass.tr.payload"] as Record<string, unknown> | undefined;
    if (res.metadata["travelpass.tr.phase"] !== "response" || !payload) {
      const code = String(payload?.reasonCode ?? "TRAVEL_RULE_INVALID");
      this.save(d.recordId, { role: "originator", draft: d, originatorEnvelope, status: `rejected:${code}` });
      return {
        ok: false,
        reasonCode: code,
        by: benefInst.id,
        detail: `${benefInst.id} rejected the Travel Rule request`,
        ...(await this.peerDecision(payload?.decision, benefInst.id, d.recordId, code)),
        ...(payload?.beneficiaryScreening ? { report: payload.beneficiaryScreening as ScreeningReport } : {}),
        ...(payload?.refuseTx ? { txHash: payload.refuseTx as Hex } : {}),
      };
    }
    const beneficiaryEnvelope = payload.beneficiaryEnvelope as Envelope;
    const beneficiaryScreening = payload.beneficiaryScreening as ScreeningReport;
    i.onStep(
      "TR_RESPONDED",
      `${benefInst.id} verified the mandate and screened the originator: ${beneficiaryScreening.verdict}`,
      {
        beneficiaryScreening,
      },
    );

    const bpart = BeneficiaryPartSchema.parse(openJson(beneficiaryEnvelope, self.id, this.secret));
    if (!bpart.beneficiary.accountNumber.some((x) => sameAddress(x, d.beneficiaryAgent))) {
      throw new Error("beneficiary account does not match the payee");
    }
    const nowMs = this.rt.now().getTime();
    const history = this.rt.store.velocity(d.originatorAgent, d.beneficiaryAgent, nowMs - STRUCTURING_COUNT_WINDOW_MS);
    const report = await screen(
      {
        recordId: d.recordId,
        screeningInstitutionId: self.id,
        subjectRole: "beneficiary",
        subjectAgent: d.beneficiaryAgent,
        subjectLegalName: legalName(bpart.beneficiary.beneficiaryPersons[0]?.legalPerson),
        subjectInstitutionId: benefInst.id,
        subjectInstitutionRiskTier: benefInst.riskTier,
        jurisdictions: [self.jurisdiction, benefInst.jurisdiction],
        blockedJurisdictions: BLOCKED_JURISDICTIONS,
        watchlist: WATCHLIST,
        amountUsd6: BigInt(d.amountUsd6),
        institutionLimitUsd6: parseUsd(INSTITUTION_AGENT_LIMIT_USD),
        travelRule: checkTravelRuleComplete(
          { kind: "beneficiary", data: bpart },
          { krProfileRequired: self.jurisdiction === "KR" || benefInst.jurisdiction === "KR" },
        ),
        structuring: detectStructuring(history, { atMs: nowMs, amountUsd6: BigInt(d.amountUsd6) }, i.maxPerPaymentUsd6),
        kyc: { hasRecord: !!bpart.beneficiary.beneficiaryPersons[0]?.legalPerson.customerIdentification },
        now: this.rt.now(),
      },
      this.rt.ledger.registry.view(),
    );
    report.explanation = explainVerdict(report);
    i.onStep(
      "SCREENED",
      `${self.id} screened the beneficiary: ${report.verdict}${report.reasonCode ? ` (${report.reasonCode})` : ""}`,
      {
        originatorScreening: report,
      },
    );
    if (report.verdict !== "APPROVE") {
      const code = report.reasonCode ?? "SCREENING_REVIEW";
      await this.sendTr(benefInst.id, "abort", { recordId: d.recordId, reasonCode: code }, res.taskId).catch(
        () => undefined,
      );
      const decision = await this.decision(d.recordId, code, {
        flowId: i.flowId,
        terms,
        evidenceHash: evidence(report),
        basis: screeningBasis(code),
      });
      const tx = await this.refuseOnChain(i.flowId, d, code, decisionDigest(decision));
      this.save(d.recordId, {
        role: "originator",
        draft: d,
        originatorEnvelope,
        beneficiaryEnvelope,
        status: `refused:${code}`,
      });
      return {
        ok: false,
        reasonCode: code,
        by: self.id,
        detail: `${self.id} refused the beneficiary`,
        report,
        txHash: tx,
        decision,
      };
    }

    const a: Attestation = {
      recordId: d.recordId,
      originatorAgent: d.originatorAgent,
      beneficiaryAgent: d.beneficiaryAgent,
      originatorInstitution: institutionIdToBytes32(self.id),
      beneficiaryInstitution: institutionIdToBytes32(benefInst.id),
      settlementChainId: BigInt(d.settlementChainId),
      asset: d.asset,
      amountUsd6: BigInt(d.amountUsd6),
      paymentRef: d.paymentRef,
      travelRuleHash: travelRuleHash(originatorEnvelope, beneficiaryEnvelope),
      screeningHash: screeningHash(report, beneficiaryScreening),
      authorityHash: authorityHash(i.authority, i.stepUp),
      expiresAt: BigInt(Math.floor(nowMs / 1000) + 600),
    };
    const { chainId, deployment } = this.rt.ledger;
    const originatorSignature = await signAttestation(this.account, a, chainId, deployment.ledger as Address);
    const accepted = await this.sendTr(
      benefInst.id,
      "confirm",
      { recordId: d.recordId, attestation: attestationToJson(a), originatorSignature, originatorScreening: report },
      res.taskId,
    );
    const ap = accepted.metadata["travelpass.tr.payload"] as
      | { beneficiarySignature?: Hex; reasonCode?: string; decision?: InstitutionDecision }
      | undefined;
    if (accepted.metadata["travelpass.tr.phase"] !== "accepted" || !ap?.beneficiarySignature) {
      return {
        ok: false,
        reasonCode: ap?.reasonCode ?? "TRAVEL_RULE_INVALID",
        by: benefInst.id,
        detail: "co-signature refused",
        ...(await this.peerDecision(ap?.decision, benefInst.id, d.recordId, ap?.reasonCode ?? "TRAVEL_RULE_INVALID")),
      };
    }
    const recovered = await recoverAttestationSigner(a, ap.beneficiarySignature, chainId, deployment.ledger as Address);
    if (!sameAddress(recovered, await this.signerOf(benefInst.id)))
      throw new Error("beneficiary signature is not the registered signer");

    const tx = await this.rt.ledger.ledger.attest(this.wallet, a, originatorSignature, ap.beneficiarySignature);
    this.rt.store.addChainTx({ hash: tx.hash, chainId, kind: "attest", recordId: d.recordId, flowId: i.flowId });
    this.rt.store.addVelocity(d.originatorAgent, d.beneficiaryAgent, nowMs, BigInt(d.amountUsd6), d.recordId);
    this.save(d.recordId, {
      role: "originator",
      draft: d,
      originatorEnvelope,
      beneficiaryEnvelope,
      originatorScreening: report,
      beneficiaryScreening,
      authority: i.authority,
      stepUp: i.stepUp,
      attestation: attestationToJson(a),
      originatorSignature,
      beneficiarySignature: ap.beneficiarySignature,
      attestTx: tx.hash,
      status: "cleared",
    });
    return {
      ok: true,
      attestation: a,
      txHash: tx.hash,
      blockTime: tx.blockTimestamp,
      originatorSignature,
      beneficiarySignature: ap.beneficiarySignature,
      originatorScreening: report,
      beneficiaryScreening,
    };
  }

  /**
   * Pre-clearance terms refusal requested by the coordinator (orchestration). F8: the institution anchors and signs it
   * only as ITS OWN decision, re-derived from evidence it checks itself, never from the coordinator's say-so:
   *   - the record id is the flow's derived id, the payer is this institution's customer, the record is unused (None):
   *     a cleared, settled, voided or refused record is never rewritten (F3);
   *   - flow provenance: the vendor-signed order for this flow's payment request, fetched from the vendor's own
   *     institution and signature-checked here; the order binds the payee agent and is usable for one record only;
   *   - the reason is re-derived from the registry (deny list, regulator hold, freeze, institution status) and from the
   *     vendor-signed order (PAYEE_MISMATCH). A claimed reason that differs, or one the institution cannot derive at all
   *     (an HSP-only observation such as AMOUNT_MISMATCH), is refused: the coordinator records a cancellation instead.
   * The anchored ledger record's evidence hash is the digest of the returned signed decision.
   */
  async anchorRefusal(
    flowId: string,
    d: Pick<Draft, "recordId" | "originatorAgent" | "beneficiaryAgent">,
    code: string,
    claim?: { paymentRequestId: string },
  ): Promise<{ txHash: Hex; decision: InstitutionDecision }> {
    if (typeof code !== "string" || !REASON_CODE.test(code)) throw new Error("malformed reason code");
    if (typeof flowId !== "string" || d.recordId?.toLowerCase() !== recordIdFor(flowId).toLowerCase())
      throw new Error("record id is not derived from the reported flow");
    if (this.agentDefByAddress(d.originatorAgent)?.institutionId !== this.def.id)
      throw new Error("refusals are anchored only for this institution's own paying customer");
    const record = await this.rt.ledger.ledger.getRecord(d.recordId);
    if (record.status !== "None")
      throw new Error(
        "a terms refusal is anchored only for an unused record; a cleared record is voided, never refused",
      );
    const paymentRequestId = claim?.paymentRequestId;
    if (typeof paymentRequestId !== "string" || paymentRequestId !== paymentRequestIdFor(flowId))
      throw new Error("payment request is not this flow's");
    const vendorDef = this.agentDefByAddress(d.beneficiaryAgent);
    if (vendorDef?.role !== "vendor") throw new Error("beneficiary is not a configured vendor agent");
    const order = await this.fetchVendorOrder(paymentRequestId, vendorDef);
    // Re-derive the reason from the registry, then from the vendor-signed order (same precedence as the terms check).
    const agent = await this.rt.ledger.registry.getAgent(d.beneficiaryAgent);
    const [institution, hold] = await Promise.all([
      agent.institutionId ? this.rt.ledger.registry.getInstitution(agent.institutionId) : Promise.resolve(null),
      agent.status === "None" ? Promise.resolve(false) : this.rt.ledger.registry.regulatorHold(d.beneficiaryAgent),
    ]);
    const derived =
      registryRefusal(agent, institution?.status ?? null, hold) ??
      (sameAddress(order.order.payTo, d.beneficiaryAgent)
        ? null
        : { code: "PAYEE_MISMATCH", basis: "vendor-signed-order" as DecisionBasis });
    if (!derived) throw new Error(`institution cannot independently verify ${code}; record a coordinator cancellation`);
    if (derived.code !== code)
      throw new Error(`institution's own evidence gives ${derived.code}, not the reported ${code}`);
    // One vendor order is evidence for one record only: no replay of the same evidence against another flow.
    const usedKey = `refusal-evidence:${this.def.id}:${order.digest.toLowerCase()}`;
    const used = this.rt.store.getKv<{ recordId: Hex }>(usedKey);
    if (used && used.recordId.toLowerCase() !== d.recordId.toLowerCase())
      throw new Error("this vendor order was already evidence for another record");
    this.rt.store.setKv(usedKey, { recordId: d.recordId });
    const decision = await this.decision(d.recordId, code, {
      flowId,
      terms: {
        paymentRequestId,
        order: order.order,
        orderSignature: order.signature,
        originatorAgent: d.originatorAgent,
        beneficiaryAgent: d.beneficiaryAgent,
      },
      evidenceHash: order.digest,
      basis: derived.basis,
    });
    const txHash = await this.refuseOnChain(flowId, d, code, decisionDigest(decision));
    return { txHash, decision };
  }

  /** Institution-operator refusal (administrative route only): signed by the institution as an operator decision. */
  async anchorRefusalAsOperator(
    flowId: string,
    d: Pick<Draft, "recordId" | "originatorAgent" | "beneficiaryAgent">,
    code: string,
    evidenceHash?: Hex,
  ) {
    if (typeof code !== "string" || !REASON_CODE.test(code)) throw new Error("malformed reason code");
    const bound = typeof flowId === "string" && recordIdFor(flowId).toLowerCase() === d.recordId?.toLowerCase();
    const decision = await this.decision(d.recordId, code, {
      flowId: bound ? flowId : null,
      terms: { originatorAgent: d.originatorAgent, beneficiaryAgent: d.beneficiaryAgent },
      evidenceHash: evidenceHash ?? null,
      basis: "institution-operator",
    });
    return this.refuseOnChain(flowId, d, code, decisionDigest(decision));
  }

  /** Refuses to close a record whose consented EIP-3009 authorization has executed on the settlement chain. */
  private async assertNoExecutedPayment(recordId: Hex) {
    const consents =
      this.rt.store.getKv<{ payer: Address; nonce: Hex }[]>(
        `payment-consent:${this.def.id}:${recordId.toLowerCase()}`,
      ) ?? [];
    for (const c of consents)
      if (await this.rt.settlement.reader.authorizationState(c.payer, c.nonce))
        throw new Error(
          "a payment this institution consented to has executed; settle or recover, never void or refuse",
        );
  }

  private async refuseOnChain(
    flowId: string,
    d: Pick<Draft, "recordId" | "originatorAgent" | "beneficiaryAgent">,
    code: string,
    evidenceHash?: Hex,
  ) {
    const tx = await this.rt.ledger.ledger.refuse(this.wallet, {
      recordId: d.recordId,
      originatorAgent: d.originatorAgent,
      beneficiaryAgent: d.beneficiaryAgent,
      refusingInstitution: this.def.id,
      reason: code,
      ...(evidenceHash ? { evidenceHash } : {}),
    });
    this.rt.store.addChainTx({
      hash: tx.hash,
      chainId: this.rt.ledger.chainId,
      kind: "refuse",
      recordId: d.recordId,
      flowId,
    });
    return tx.hash;
  }

  /**
   * Receiving-institution countersignature for settle(): signs only a settlement that THIS institution consented to
   * and has independently verified on the settlement chain (receipt, exact raw amount, payer, payee, nonce).
   */
  async countersignSettlement(recordId: Hex, settlementTxHash: Hex, tokenTotalRaw: bigint, approvalsHash: Hex) {
    const record = await this.rt.ledger.ledger.getRecord(recordId);
    // getRecord already decodes institution ids to text.
    if (record.status !== "Cleared" || record.beneficiaryInstitution !== this.def.id)
      throw new Error("not a cleared record for which this institution is the beneficiary");
    const nonce = await this.verifiedSettlementNonce(recordId, settlementTxHash, tokenTotalRaw);
    const message = {
      recordId,
      settlementTxHash,
      tokenTotalRaw,
      authorizationNonce: nonce,
      approvalsHash,
      settlementChainId: record.settlementChainId,
      asset: record.asset,
    };
    const signature = await this.account.signTypedData(
      settlementTypedData(message, this.rt.ledger.chainId, this.rt.ledger.deployment.ledger as Address),
    );
    return { authorizationNonce: nonce, signature };
  }

  async settle(
    flowId: string,
    recordId: Hex,
    settlementTxHash: Hex,
    tokenTotalRaw: bigint,
    approvalsHash: Hex,
    countersign: { authorizationNonce: Hex; signature: Hex },
  ) {
    const nonce = await this.verifiedSettlementNonce(recordId, settlementTxHash, tokenTotalRaw);
    if (nonce.toLowerCase() !== countersign.authorizationNonce.toLowerCase())
      throw new Error("countersigned authorization differs from the one this institution verified");
    const tx = await this.rt.ledger.ledger.settle(
      this.wallet,
      recordId,
      settlementTxHash,
      tokenTotalRaw,
      approvalsHash,
      nonce,
      countersign.signature,
    );
    this.rt.store.addChainTx({ hash: tx.hash, chainId: this.rt.ledger.chainId, kind: "settle", recordId, flowId });
    return tx;
  }

  /** Verifies the settlement against this institution's own consent record; returns the paid EIP-3009 nonce. */
  private async verifiedSettlementNonce(recordId: Hex, settlementTxHash: Hex, tokenTotalRaw: bigint): Promise<Hex> {
    const consents =
      this.rt.store.getKv<
        {
          binding: Hex;
          payer: Address;
          payTo: Address;
          value: string;
          nonce: Hex;
          chainId: number;
          token: Address;
        }[]
      >(`payment-consent:${this.def.id}:${recordId.toLowerCase()}`) ?? [];
    const candidates = consents.filter(
      (consent) =>
        BigInt(consent.value) === tokenTotalRaw &&
        consent.chainId === this.rt.settlement.chainId &&
        sameAddress(consent.token, this.rt.settlement.token.address),
    );
    if (!candidates.length) throw new Error("settlement does not match this institution's authorized payment");
    let verified: Hex | null = null;
    for (const consent of candidates) {
      const check = await verifySettlement({
        pub: this.rt.settlement.pub,
        sources: this.rt.settlement.sources,
        expectedChainId: this.rt.settlement.chainId,
        ...(this.rt.settlement.corroboration ? { corroboration: this.rt.settlement.corroboration } : {}),
        token: consent.token,
        payer: consent.payer,
        payTo: consent.payTo,
        value: tokenTotalRaw,
        nonce: consent.nonce,
        txHash: settlementTxHash,
      });
      if (check.ok) {
        verified = consent.nonce;
        break;
      }
    }
    if (!verified) throw new Error("settlement transaction failed independent institutional verification");
    return verified;
  }

  /**
   * Coordinator-reported void (orchestration, e.g. the principal declined or the quote expired): executed only for a
   * Cleared record this institution cleared as originator for that flow, and only while no payment it consented to has
   * executed on the settlement chain. A paid record can only be settled or recovered (F3).
   */
  async voidRecord(flowId: string, recordId: Hex, reason: string) {
    if (typeof reason !== "string" || !REASON_CODE.test(reason)) throw new Error("malformed reason code");
    if (typeof flowId !== "string" || recordId?.toLowerCase() !== recordIdFor(flowId).toLowerCase())
      throw new Error("record id is not derived from the reported flow");
    const record = await this.rt.ledger.ledger.getRecord(recordId);
    if (record.status !== "Cleared" || record.originatorInstitution !== this.def.id)
      throw new Error("not a cleared record of which this institution is the originator");
    if (!this.session(recordId, "originator")) throw new Error("this institution did not clear this record");
    await this.assertNoExecutedPayment(recordId);
    return this.voidOnChain(flowId, recordId, reason);
  }

  /** Institution-operator void (administrative route only): no coordinator-facing preconditions. */
  async voidRecordAsOperator(flowId: string, recordId: Hex, reason: string) {
    return this.voidOnChain(flowId, recordId, reason);
  }

  private async voidOnChain(flowId: string, recordId: Hex, reason: string) {
    const tx = await this.rt.ledger.ledger.voidRecord(this.wallet, recordId, reason);
    this.rt.store.addChainTx({ hash: tx.hash, chainId: this.rt.ledger.chainId, kind: "void", recordId, flowId });
    return tx;
  }

  /** Freeze / unfreeze one of this institution's agents - effective for every institution at once. */
  async setAgentStatus(agent: Address, status: "Active" | "Frozen" | "Revoked", reason: string) {
    const tx = await this.rt.ledger.registry.setAgentStatus(this.wallet, agent, status, reason);
    this.rt.store.addChainTx({
      hash: tx.hash,
      chainId: this.rt.ledger.chainId,
      kind: `agent-${status.toLowerCase()}`,
      data: { agent, reason },
    });
    if (status === "Frozen" || status === "Revoked") {
      this.rt.store.setKv(`freeze:${agent.toLowerCase()}`, {
        txHash: tx.hash,
        blockTime: tx.blockTimestamp.toISOString(),
        by: this.def.id,
      });
    } else {
      this.rt.store.setKv(`freeze:${agent.toLowerCase()}`, null);
    }
    return tx;
  }

  async sessionFor(recordId: string, role: Session["role"] = "originator"): Promise<Session | null> {
    return this.session(recordId, role);
  }
}
