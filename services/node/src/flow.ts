import {
  acceptableCounter,
  evaluateSuppliers,
  NEGOTIATION_STRATEGY,
  type OfferIn,
  openingBid,
  planMandate,
  rankOffers,
  type SupplierOffer,
  wordRationale,
} from "@travelpass/ai";
import { chainInfo, explorerTxUrl } from "@travelpass/config";
import {
  type Approval,
  type ApprovalCommitment,
  type ApprovalKind,
  approvalsHash,
  attestationToJson,
  canonicalHash,
  evaluatePolicy,
  type FlowSnapshot,
  type FlowState,
  formatTokenRaw,
  formatUsd,
  hashAuthority,
  isReasonCode,
  isTerminal,
  krwIndicative,
  type PreparationProof,
  parseUsd,
  paymentRefFor,
  REASON_TEXT,
  type ReasonCode,
  recordIdFor,
  type SignedStepUpApproval,
  STEP_UP_TTL_SECONDS,
  type StepUp,
  type StepUpApproval,
  sameAddress,
  signStepUpApproval,
  transition,
  uuidv7,
  type VbsResult,
  verifyBeforeSign,
  verifyStepUp,
} from "@travelpass/core";
import {
  feeEvidenceAvailable,
  HspError,
  type PreparedPayment,
  pollPayment,
  type SettlementCheck,
  STATUS_REPORT,
  verifySettlement,
} from "@travelpass/hsp";
import { type Address, type Hex, toHex } from "viem";
import { AuthorizationError, AuthorizationGuard, type AuthorizationWitness, preparationProof } from "./authorization";
import {
  coordinatorCancellation,
  decisionKind,
  type InstitutionDecision,
  provenanceActor,
  type RefusalProvenance,
  verifyInstitutionDecision,
} from "./decision-provenance";
import { type Draft, InstitutionVeto } from "./institution";
import type { InstitutionService } from "./institution-remote";
import { type AuthorizationStatus, type PayerSigner, SignerRefused } from "./payer-signer";
import type { EmitInput, Runtime } from "./runtime";
import { PayerSignerRefusedError } from "./signer-server";
import type { Store } from "./store";
import type { VendorAgent } from "./vendor";
import { verifySignedVendorOrder } from "./vendor-signer";
import { AGENTS, type AgentId, agentUrl, INSTITUTIONS, type InstitutionId } from "./world";

export type Scenario = "S1" | "S2" | "S3" | "S5" | "S5b" | "INTENT" | "PROCURE";

/**
 * A vendor-agnostic procurement request (autonomous agent commerce). The agent discovers vendors from the HSK
 * registry, evaluates offers with a documented deterministic scoring engine, negotiates within bounds and proposes
 * one exact purchase. Every downstream deterministic control applies unchanged; autonomous requests never ask for
 * a step-up above the signed per-payment limit.
 */
export type ProcurementRequest = {
  purpose: "dataset" | "data-feed";
  category: string;
  budgetUsd: string;
  minCoveragePct: number;
  maxFreshnessDays: number;
  reference: string;
  /**
   * Labelled demo fault injection (programmatic only, never from HTTP): replaces the advisory layer's choice with
   * this offer id, simulating a compromised or prompt-injected agent, to show deterministic controls still decide.
   */
  faultInjection?: { advisorSelects: string };
  /**
   * Scoring weights derived DETERMINISTICALLY from an interpreted objective's priority (PRIORITY_WEIGHTS); set only by
   * the coordinator's objective entry point, never accepted from a client. Absent: the engine's default weights.
   */
  weights?: { price: number; quality: number };
  /** Provenance of a natural-language objective interpretation (model call or deterministic fallback). */
  objective?: ObjectiveProvenance;
};

/** What the model (or the deterministic fallback) produced for one natural-language objective. No credentials. */
export type ObjectiveProvenance = {
  text: string;
  source: "llm" | "deterministic";
  fallbackUsed: boolean;
  note: string;
  provider: string;
  requestedModel: string | null;
  responseModel: string | null;
  responseId: string | null;
  httpStatus: number | null;
  rawText: string | null;
  rawSha256: string | null;
  structured: Record<string, unknown>;
  validation: { ok: boolean; checks: string[]; reason: string | null };
  weights: { price: number; quality: number };
  at: string;
  durationMs: number;
};

/** What the agent decided and why (advisory record; deterministic controls are recorded separately). */
export type AutonomyRecord = {
  engine: string;
  negotiationStrategy: string;
  llm: { provider: string; wordingSource: "deterministic" | "llm" };
  discovery: {
    registryAgents: number;
    vendors: {
      vendor: string;
      address: Address;
      registryStatus: string;
      denyReason: string;
      active: boolean;
      registryCardUrlMatches: boolean;
      cardBound: boolean;
      offers: number;
    }[];
  };
  evaluation: ReturnType<typeof evaluateSuppliers>;
  decision: { offerId: string | null; source: "advisor" | "fault-injection"; rationale: { en: string; ko: string } };
  /** Present when the request came from a natural-language objective (see ObjectiveProvenance). */
  objective?: ObjectiveProvenance;
  /** The pick the same engine makes with its default weights, for comparison with the objective-weighted pick. */
  defaultWeightsPick?: string | null;
  negotiation: { round: number; bidUsd: string; reply: string; usd: string | null }[];
  agreedUsd: string | null;
  listUsd: string | null;
};

/**
 * An institution-supplied payment intent: a registered vendor agent, its catalogue SKU, the purpose and a price
 * ceiling. Pricing still comes from the vendor's own quote and HSP order; TravelPass refuses above the ceiling.
 */
export type PaymentIntent = {
  vendor: AgentId;
  sku: string;
  purpose: "dataset" | "data-feed";
  maxUsd: string;
  reference: string;
};

const SCENARIOS: Record<Scenario, { vendors: AgentId[]; purpose: string; sku?: string; goal: string }> = {
  S1: {
    vendors: ["kowloon"],
    purpose: "dataset",
    sku: "ev-battery-q4-2026",
    goal: "Buy the Asia EV battery supply-chain dataset (Q4 2026)",
  },
  // Pinned to the original SKU so the Korea-sourced Busan dataset (added for autonomous PROCURE) leaves S2 unchanged.
  S2: {
    vendors: ["kowloon", "shadow", "busan"],
    purpose: "dataset",
    sku: "ev-battery-q4-2026",
    goal: "Buy the cheapest Asia EV battery dataset",
  },
  S3: {
    vendors: ["kowloon"],
    purpose: "dataset",
    sku: "ev-battery-q4-2026",
    goal: "Buy the EV dataset (vendor agent compromised - demo)",
  },
  S5: {
    vendors: ["busan"],
    purpose: "data-feed",
    sku: "busan-congestion-monthly",
    goal: "Subscribe to the Busan port congestion feed (monthly)",
  },
  S5b: {
    vendors: ["busan"],
    purpose: "data-feed",
    sku: "busan-congestion-slice",
    goal: "Buy hourly Busan congestion slices",
  },
  INTENT: { vendors: [], purpose: "dataset", goal: "External institution payment intent" },
  PROCURE: { vendors: [], purpose: "dataset", goal: "Autonomous procurement request" },
};

type Title = { en: string; ko: string };
const T = (en: string, ko: string): Title => ({ en, ko });

export type FlowData = {
  scenario: Scenario;
  goal: string;
  groupId?: string;
  index?: number;
  vendors: AgentId[];
  intent?: PaymentIntent;
  procurement?: ProcurementRequest;
  autonomy?: AutonomyRecord;
  recordId: Hex;
  selected?: { vendor: AgentId; sku: string; label: string; usd: string; purpose: string };
  stepUp?: StepUp | null;
  order?: {
    flowId: string;
    paymentRequestId: string;
    paymentUrl: string;
    payTo: Address;
    usd: string;
    network: string;
    chainId: number;
    token: Address;
    coin: string;
    taskId: string;
    deliveryContentHash: Hex;
  };
  clearance?: { txHash: Hex; blockTime: string };
  /** Failure handling was itself interrupted; recovery finishes the flow from chain evidence. */
  interrupted?: { at: string; cause: string; handling?: string };
  /** F2: a void decided while the signed authorization could still execute; the recovery sweep applies it once dead. */
  pendingVoid?: { code: ReasonCode; detail: string; veto?: InstitutionDecision };
  authorization?: AuthorizationWitness & { submissionBinding?: Hex };
  publicPreparation?: PreparationProof;
  feeEstimate?: {
    responseHash: Hex;
    checkedAt: string;
    debitSource: "prepare_payment.token_total_raw";
    tokenTotalRaw: string;
  };
  prepared?: { tokenTotalRaw: string; quoteExpiresAt: string; nonce: Hex; payTo: Address; payer: Address };
  vbs?: VbsResult[];
  approvals: ApprovalCommitment[];
  payment?: {
    status: string;
    attributionVerified: boolean | null;
    txHash: Hex | null;
    network: string | null;
    toPayAddress: string | null;
    payerAddress: string | null;
    statusReason: string | null;
    pending: boolean;
  };
  verification?: SettlementCheck;
  txs: { kind: string; hash: Hex; chainId: number; url?: string }[];
  delivered?: unknown;
  /** Owner pre-sign approval consumed by the isolated payer signer; exported in the proof bundle. */
  ownerApproval?: { approval: import("@travelpass/core").OwnerApproval; signature: Hex };
  /** Receiving institution's settlement countersignature accepted by ComplianceLedger.settle() (T53). */
  settlementCountersign?: { authorizationNonce: Hex; approvalsHash: Hex; signature: Hex };
  /** Owner-authorized settlement-anchor recovery after a lost or failed settle() (anchor-recovery.ts). */
  anchorRecovery?: {
    at: string;
    settleTxHash: Hex | null;
    settlementTxHash: Hex;
    mode: "written" | "confirmed-after-lost-response";
  };
  /**
   * Opened by the buyer when a settled payment is not matched by a conforming delivery. Payment, delivery and
   * dispute are separate facts: no automatic refund or reversal exists; resolution is off-chain between parties.
   */
  dispute?: {
    status: "open";
    reason: "NOT_DELIVERED" | "DELIVERY_INTEGRITY";
    openedAt: string;
    openedBy: "procurement";
    recordId: Hex;
    paymentTxHash: Hex | null;
    expectedContentHash: Hex;
    receivedContentHash: Hex | null;
    resolution: "none-automatic";
  };
  timeToStopMs?: number;
  reason?: string;
  error?: string;
};

class Flow {
  snap: FlowSnapshot;
  constructor(
    private readonly rt: Runtime,
    readonly id: string,
    readonly createdAt: string,
    readonly data: FlowData,
  ) {
    this.snap = { state: "CREATED", history: [{ state: "CREATED", at: createdAt }] };
  }

  persist() {
    this.rt.store.upsertFlow({
      id: this.id,
      scenario: this.data.scenario,
      state: this.snap.state,
      reason: this.snap.reason ?? null,
      createdAt: this.createdAt,
      data: { ...this.data, history: this.snap.history },
    });
  }

  emit(title: Title, e: Partial<EmitInput> = {}) {
    this.rt.events.emit({ flowId: this.id, state: this.snap.state, actor: "procurement", title, ...e } as EmitInput);
  }

  go(to: FlowState, title: Title, e: Partial<EmitInput> & { reason?: string } = {}) {
    const { reason, ...rest } = e;
    this.snap = transition(this.snap, to, { at: this.rt.now(), ...(reason ? { reason } : {}) });
    if (reason) this.data.reason = reason;
    this.persist();
    this.emit(title, rest);
  }

  tx(kind: string, hash: Hex, chainId: number) {
    const url = explorerTxUrl(chainId, hash);
    this.data.txs.push({ kind, hash, chainId, ...(url ? { url } : {}) });
    return {
      kind: chainId === this.rt.ledger.chainId ? ("hsk-tx" as const) : ("settlement-tx" as const),
      chainId,
      txHash: hash,
      ...(url ? { url } : {}),
    };
  }
}

/** The Mirae procurement agent's flow runner (SDD §4.1, §4.3) - every step emits a FlowEvent. */
export class FlowRunner {
  private readonly running = new Map<string, Promise<void>>();
  private tokenMeta: { name: string; version: string } | null = null;

  constructor(
    private readonly rt: Runtime,
    private readonly nodes: Record<InstitutionId, InstitutionService>,
    private readonly vendors: Partial<Record<AgentId, VendorAgent>>,
    private readonly payerSigner: PayerSigner,
  ) {}

  /** Starts a scenario; S5b starts four slice purchases one after another (same group). */
  start(
    scenario: Scenario,
    opts: { goal?: string; intent?: PaymentIntent; procurement?: ProcurementRequest } = {},
  ): { flowId: string; groupId?: string; flowIds: string[] } {
    if ((scenario === "INTENT") !== !!opts.intent) throw new Error("INTENT flows require exactly one payment intent");
    if ((scenario === "PROCURE") !== !!opts.procurement)
      throw new Error("PROCURE flows require exactly one procurement request");
    if (scenario !== "S5b") {
      const flowId = this.launch(
        scenario,
        opts.goal,
        opts.intent ? { intent: opts.intent } : opts.procurement ? { procurement: opts.procurement } : {},
      );
      return { flowId, flowIds: [flowId] };
    }
    const groupId = uuidv7();
    const ids = Array.from({ length: 4 }, () => uuidv7());
    const chain = (async () => {
      for (let i = 0; i < ids.length; i++) {
        this.launch("S5b", opts.goal, { groupId, index: i + 1, flowId: ids[i] as string });
        await this.done(ids[i] as string);
      }
    })();
    this.running.set(groupId, chain);
    return { flowId: ids[0] as string, groupId, flowIds: ids };
  }

  /** True while this process is still executing the flow (its own settle path may anchor the record). */
  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  async done(id: string): Promise<void> {
    for (let i = 0; i < 200 && !this.running.has(id); i++) await new Promise((r) => setTimeout(r, 25));
    await this.running.get(id);
  }

  private launch(
    scenario: Scenario,
    goal?: string,
    g: {
      groupId?: string;
      index?: number;
      flowId?: string;
      intent?: PaymentIntent;
      procurement?: ProcurementRequest;
    } = {},
  ): string {
    const id = g.flowId ?? uuidv7();
    const cfg = SCENARIOS[scenario];
    const createdAt = this.rt.now().toISOString();
    const f = new Flow(this.rt, id, createdAt, {
      scenario,
      goal:
        goal ??
        (g.intent
          ? `${cfg.goal}: ${g.intent.reference}`
          : g.procurement
            ? `${cfg.goal}: buy a ${g.procurement.category} ${g.procurement.purpose} within ${g.procurement.budgetUsd} USD (${g.procurement.reference})`
            : cfg.goal),
      ...(g.groupId ? { groupId: g.groupId, index: g.index } : {}),
      vendors: g.intent ? [g.intent.vendor] : cfg.vendors,
      ...(g.intent ? { intent: g.intent } : {}),
      ...(g.procurement ? { procurement: g.procurement } : {}),
      recordId: recordIdFor(id),
      approvals: [],
      txs: [],
    });
    f.persist();
    f.emit(T(`Flow ${scenario} created`, `흐름 ${scenario} 생성`), { detail: f.data.goal, actor: "principal" });
    const p = this.rt.flowCtx
      .run({ flowId: id }, () => this.run(f))
      .catch((e: unknown) => this.failSafely(f, e))
      .finally(() => {
        try {
          this.rt.store.releaseBudget(id);
        } catch {
          // a failing store must not turn the end of a flow into an unhandled rejection
        }
        this.running.delete(id);
      });
    this.running.set(id, p);
    return id;
  }

  /**
   * Failure handling must never take the process down. If handling a failure itself fails (for example the originator
   * institution times out while the record is being voided), the flow is NOT terminal: it stays in its current state,
   * the interruption is recorded durably, and `recoverInterrupted` finishes it from independent chain evidence.
   */
  private async failSafely(f: Flow, e: unknown) {
    try {
      await this.fail(f, e);
    } catch (handling) {
      this.markInterrupted(f, e, handling);
    }
  }

  private markInterrupted(f: Flow, cause: unknown, handling?: unknown) {
    const text = (x: unknown) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x)).slice(0, 300);
    // Recorded once per flow: a sweep every minute must not rewrite the flow or spam its event log.
    if (f.data.interrupted && !handling) return;
    try {
      f.data.interrupted = {
        at: this.rt.now().toISOString(),
        cause: text(cause),
        ...(handling ? { handling: text(handling) } : {}),
      };
      f.persist();
      f.emit(T("Interrupted - will be reconciled from chain evidence", "중단됨 - 체인 증거로 정리 예정"), {
        detail: `${text(cause)}${handling ? ` | while handling it: ${text(handling)}` : ""}`,
        actor: "system",
      });
    } catch {
      // The store itself is failing: nothing more can be recorded now; the periodic recovery retries from the database.
    }
  }

  private recoveryTimer: ReturnType<typeof setInterval> | null = null;
  private recovering = false;

  /** Starts the durable recovery sweep (once shortly after start, then periodically). Returns the stop function. */
  startRecovery(intervalMs = 60_000, firstDelayMs = 5_000) {
    const tick = () => {
      void this.recoverInterrupted().catch(() => undefined);
    };
    const first = setTimeout(tick, firstDelayMs);
    first.unref();
    this.recoveryTimer = setInterval(tick, intervalMs);
    this.recoveryTimer.unref();
    return () => {
      clearTimeout(first);
      if (this.recoveryTimer) clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    };
  }

  private loadFlow(row: ReturnType<Store["getFlow"]> & object): Flow {
    const data = row.data as unknown as FlowData & { history?: FlowSnapshot["history"] };
    const f = new Flow(this.rt, row.id, row.createdAt, data);
    f.snap = {
      state: row.state as FlowState,
      ...(row.reason ? { reason: row.reason } : {}),
      history: data.history ?? [{ state: row.state as FlowState, at: row.createdAt }],
    };
    return f;
  }

  /**
   * Finishes flows that no live promise in this process is executing (the process restarted, or failure handling
   * threw). Only flows whose record is cleared but not yet submitted to HSP are acted on, and only on chain evidence:
   *  - the payer signer's independent audit says the authorization was never issued or can never execute -> void;
   *  - it was used on the settlement chain -> FAILED for the owner-gated anchor recovery (never voided, never repaid);
   *  - it is still usable -> wait for the next sweep (nothing is changed).
   * A flow already submitted to HSP is never touched here. Nothing signs, pays or replaces anything.
   */
  async recoverInterrupted(): Promise<{ id: string; action: string }[]> {
    if (this.recovering) return [];
    this.recovering = true;
    const out: { id: string; action: string }[] = [];
    try {
      for (const listed of this.rt.store.listFlows(200)) {
        if (isTerminal(listed.state as FlowState) || this.running.has(listed.id)) continue;
        // Act on the CURRENT row, never the listing snapshot: a flow may have finished since it was listed.
        const row = this.rt.store.getFlow(listed.id);
        if (!row || isTerminal(row.state as FlowState) || this.running.has(row.id)) continue;
        try {
          out.push({ id: row.id, action: await this.recoverOne(row) });
        } catch (error) {
          out.push({ id: row.id, action: "retry-later" });
          const f = this.loadFlow(row);
          if (!(f.data as { interrupted?: unknown }).interrupted) this.markInterrupted(f, "recovery pending", error);
        }
      }
    } finally {
      this.recovering = false;
    }
    return out;
  }

  private async recoverOne(row: NonNullable<ReturnType<Store["getFlow"]>>): Promise<string> {
    const f = this.loadFlow(row);
    const state = f.snap.state;
    if (!f.data.clearance) {
      f.go("FAILED", T("Interrupted before the record was cleared", "기록 청산 전 중단"), {
        reason: "FAILED",
        actor: "system",
        detail:
          "interrupted before the coordinator recorded a clearance; check the ledger for this record before any replacement",
      });
      return "failed-before-clearance";
    }
    const VOIDABLE_NOW: FlowState[] = [
      "PRECLEARED",
      "PAYMENT_PREPARED",
      "AWAITING_SIGN_APPROVAL",
      "SIGNED",
      "AWAITING_SUBMIT_APPROVAL",
    ];
    if (!VOIDABLE_NOW.includes(state)) {
      this.markInterrupted(f, `interrupted in ${state}`, undefined);
      return "left-for-owner-reconciliation";
    }
    const nonce = f.data.prepared?.nonce;
    let status: AuthorizationStatus | "no-authorization" = "no-authorization";
    if (nonce) {
      if (!this.payerSigner.authorizationStatus) return "waiting-no-chain-evidence";
      status = await this.payerSigner.authorizationStatus(nonce);
    }
    // The evidence read took time: act only if the flow is exactly as it was loaded and still not executing here.
    const now = this.rt.store.getFlow(f.id);
    if (!now || now.state !== state || this.running.has(f.id)) return "skipped-flow-changed";
    if (status === "live") return "waiting-authorization-still-usable";
    if (status === "used") {
      this.failAuthorizationUsed(f);
      return "failed-authorization-used";
    }
    const detail =
      status === "dead"
        ? "interrupted; quote expired after signing: the authorization is proven expired unused by the settlement chain; no replacement authorization issued"
        : "interrupted before any signature was issued; no authorization exists";
    const pending = f.data.pendingVoid;
    if (pending)
      await this.voidFlow(
        f,
        pending.code,
        `${pending.detail}; voided once the settlement chain showed the authorization ${status === "dead" ? "expired unused" : "was never issued"}`,
        pending.veto,
      );
    else await this.voidFlow(f, "EXPIRED", detail);
    return status === "dead" ? "voided-authorization-expired-unused" : "voided-no-authorization";
  }

  private async fail(f: Flow, e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    f.data.error = msg;
    if (isTerminal(f.snap.state)) return;
    if (e instanceof AuthorizationError) {
      if (f.data.clearance) await this.voidAfterEvidence(f, e.code, e.message, e.veto);
      else await this.refuse(f, e.code, e.message, false);
      return;
    }
    const reason = e instanceof HspError ? "HSP_FAILED" : "FAILED";
    try {
      f.go("FAILED", T(`Failed: ${msg}`, `실패: ${msg}`), { reason, actor: "system", detail: msg });
    } catch {
      f.persist();
    }
  }

  private vendorAddress(id: AgentId): Address {
    return this.rt.address(AGENTS[id].keyRole);
  }

  private async notifyVendor(f: Flow, metadata: Record<string, unknown>) {
    const v = f.data.selected?.vendor;
    if (!v || !f.data.order) return undefined;
    return this.rt.a2a
      .send(agentUrl(this.rt.baseUrl, v), { metadata, taskId: f.data.order.taskId })
      .catch(() => undefined);
  }

  /** Accepts an institution's decision only if it verifies against the registry signer, this record and flow (F8). */
  private async verifiedDecision(
    f: Flow,
    decision: InstitutionDecision | null | undefined,
    institution: string,
    reasonCode?: string,
  ): Promise<InstitutionDecision | null> {
    if (!decision) return null;
    try {
      const inst = await this.rt.ledger.registry.getInstitution(institution);
      if (!inst) return null;
      const result = await verifyInstitutionDecision(decision, {
        chainId: this.rt.ledger.chainId,
        ledger: this.rt.ledger.deployment.ledger,
        recordId: f.data.recordId,
        ...(decision.flowId !== null ? { flowId: f.id } : {}),
        institution,
        ...(reasonCode ? { reasonCode } : {}),
        registeredSigner: inst.signer,
      });
      return result.ok ? decision : null;
    } catch {
      return null;
    }
  }

  /**
   * Ends a flow before payment. F8: the refusal is attributed to an institution only when that institution produced and
   * signed it from its own evidence (`anchorRefusal` re-derives the reason). A reason only the coordinator observed (an
   * HSP order field, a post-clearance preparation check, a budget) is a COORDINATOR CANCELLATION: labelled as such, not
   * institution-attributed and never anchored as an institutional refusal. After clearance it voids the record.
   */
  private async refuse(
    f: Flow,
    code: ReasonCode | string,
    detail: string,
    anchor: boolean,
    extra: Record<string, unknown> = {},
  ) {
    if (f.data.clearance) {
      // Post-clearance coordinator observation (e.g. a verify-before-sign failure): cancel and void the cleared record.
      if (isReasonCode(code)) return this.voidFlow(f, code, detail, undefined, extra);
    }
    const hangang = this.nodes["HANGANG-KR"];
    let proof: EmitInput["proof"] | undefined;
    let provenance: RefusalProvenance = coordinatorCancellation(code);
    if (anchor && f.data.selected && f.data.order) {
      try {
        const r = await hangang.anchorRefusal(
          f.id,
          {
            recordId: f.data.recordId,
            originatorAgent: this.rt.address("agentProcurement"),
            beneficiaryAgent: this.vendorAddress(f.data.selected.vendor),
          },
          code,
          { paymentRequestId: f.data.order.paymentRequestId },
        );
        proof = f.tx("refuse", r.txHash, this.rt.ledger.chainId);
        const decision = await this.verifiedDecision(f, r.decision, "HANGANG-KR", code);
        provenance = decision
          ? { kind: decisionKind(decision), institution: "HANGANG-KR", decision, anchored: true }
          : { kind: "institutional-refusal", institution: "HANGANG-KR", decision: null, anchored: true };
      } catch (error) {
        provenance = coordinatorCancellation(
          code,
          `HANGANG-KR did not attribute this refusal to itself: ${(error as Error).message}`,
        );
      }
    }
    await this.notifyVendor(f, {
      "travelpass.status": "refused",
      "travelpass.reasonCode": code,
      "x402.payment.status": "payment-rejected",
    });
    const text = REASON_TEXT[code as ReasonCode] ?? { en: code, ko: code };
    const title =
      provenance.kind === "coordinator-cancellation"
        ? T(`Cancelled by the coordinator - ${text.en}`, `코디네이터 취소 - ${text.ko}`)
        : provenance.kind === "regulator-intervention"
          ? T(
              `Refused - regulator intervention enforced by ${provenance.institution} - ${text.en}`,
              `거절 - 규제기관 조치 (${provenance.institution} 집행) - ${text.ko}`,
            )
          : T(`Refused by ${provenance.institution} - ${text.en}`, `${provenance.institution} 거절 - ${text.ko}`);
    f.go("REFUSED", title, {
      reason: code,
      actor: provenanceActor(provenance),
      detail,
      ...(proof ? { proof } : {}),
      data: {
        reasonCode: code,
        provenance,
        ...(provenance.kind !== "coordinator-cancellation" && provenance.decision
          ? { decision: provenance.decision }
          : {}),
        ...extra,
      },
    });
  }

  private failAuthorizationUsed(f: Flow) {
    f.go("FAILED", T("Interrupted after the authorization executed", "승인 실행 후 중단"), {
      reason: "FAILED",
      actor: "system",
      detail:
        "interrupted; the signed authorization executed on the settlement chain: not voided, owner-gated anchor recovery required",
    });
  }

  /**
   * F2 (independent review, 2 Dec): the live path keeps the recovery sweep's invariant. A cleared record whose payment
   * may have been signed is voided only when the signer's settlement-chain audit says its authorization can no longer
   * execute (`never-issued` or `dead`). `used` fails the flow for owner reconciliation. `live`, or an audit that cannot
   * be read, leaves the flow open and marked, with the intended void kept, and the sweep applies that void once the chain
   * proves the authorization dead. A signer without chain evidence (the in-process sandbox signer) voids at once.
   */
  private async voidAfterEvidence(f: Flow, code: ReasonCode, detail: string, veto?: InstitutionDecision) {
    const nonce = f.data.prepared?.nonce;
    if (!nonce || !this.payerSigner.authorizationStatus) return this.voidFlow(f, code, detail, veto);
    let status: AuthorizationStatus;
    try {
      status = await this.payerSigner.authorizationStatus(nonce);
    } catch (error) {
      f.data.pendingVoid = { code, detail, ...(veto ? { veto } : {}) };
      f.persist();
      this.markInterrupted(f, `${code}: ${detail}`, error);
      return;
    }
    if (status === "never-issued" || status === "dead") return this.voidFlow(f, code, detail, veto);
    if (status === "used") return this.failAuthorizationUsed(f);
    f.data.pendingVoid = { code, detail, ...(veto ? { veto } : {}) };
    f.persist();
    this.markInterrupted(
      f,
      `${code}: ${detail}; the signed authorization could still execute until validBefore, so the record stays open until the settlement chain proves it dead`,
    );
  }

  /**
   * Voids a cleared record. The void is a coordinator cancellation that the originator institution executes (the ledger
   * records it under the originator), unless a verified institutional veto caused it: then that institution is named.
   */
  private async voidFlow(
    f: Flow,
    code: ReasonCode,
    detail: string,
    veto?: InstitutionDecision,
    extra: Record<string, unknown> = {},
  ) {
    const tx = await this.voidOnLedger(f, code);
    const proof = f.tx("void", tx.hash, this.rt.ledger.chainId);
    await this.notifyVendor(f, {
      "travelpass.status": "refused",
      "travelpass.reasonCode": code,
      "x402.payment.status": "payment-rejected",
    });
    const decision = veto ? await this.verifiedDecision(f, veto, veto.institution) : null;
    const provenance: RefusalProvenance = decision
      ? { kind: decisionKind(decision), institution: decision.institution, decision, anchored: false, veto: true }
      : coordinatorCancellation(code, undefined, "HANGANG-KR");
    const text = REASON_TEXT[code];
    const title = decision
      ? T(
          `Voided - ${decision.institution} vetoed the exact payment (${decision.reasonCode})`,
          `무효 - ${decision.institution}가 결제를 거부 (${decision.reasonCode})`,
        )
      : T(`Voided - cancelled by the coordinator - ${text.en}`, `무효 - 코디네이터 취소 - ${text.ko}`);
    f.go("VOIDED", title, {
      reason: code,
      actor: provenanceActor(provenance),
      detail,
      proof,
      data: { reasonCode: code, provenance, ...(decision ? { decision } : {}), ...extra },
    });
  }

  /**
   * Voids the record at the originator. A command that times out is not a failure to assume: the institution may
   * have completed it. So after any error the ledger itself is asked; a record already Voided is adopted with the
   * transaction found from the ledger's Voided event, and anything else is rethrown (never voided twice).
   */
  private async voidOnLedger(f: Flow, code: ReasonCode): Promise<{ hash: Hex }> {
    try {
      return await this.nodes["HANGANG-KR"].voidRecord(f.id, f.data.recordId, code);
    } catch (error) {
      const ledger = this.rt.ledger.ledger;
      let landed: { hash: Hex } | null = null;
      try {
        if ((await ledger.getRecord(f.data.recordId)).status === "Voided") {
          const receipt = f.data.clearance
            ? await ledger.pub.getTransactionReceipt({ hash: f.data.clearance.txHash })
            : null;
          landed = await ledger.findVoidTx(f.data.recordId, receipt?.blockNumber ?? 0n);
        }
      } catch {
        landed = null;
      }
      if (landed) return landed;
      throw error;
    }
  }

  private async onchainTokenMeta() {
    this.tokenMeta ??= {
      name: await this.rt.settlement.reader.name(),
      version: await this.rt.settlement.reader.version(),
    };
    return this.tokenMeta;
  }

  private async run(f: Flow): Promise<void> {
    const rt = this.rt;
    const intent = f.data.intent;
    const cfg = intent
      ? { vendors: [intent.vendor], purpose: intent.purpose, sku: intent.sku, goal: f.data.goal }
      : SCENARIOS[f.data.scenario];
    const mandate = rt.procurementMandate;
    const payer = rt.address("agentProcurement");
    const llm = {
      provider: rt.env.LLM_PROVIDER,
      ...(rt.env.LLM_MODEL ? { model: rt.env.LLM_MODEL } : {}),
      ...(rt.env.LLM_API_KEY ? { apiKey: rt.env.LLM_API_KEY } : {}),
    };

    // 1 - goal → advisory mandate draft (the principal-signed mandate is what counts)
    const plan = planMandate(f.data.goal);
    const planText = await wordRationale(llm, "plan", plan.draft, plan.rationale);
    f.emit(
      T(
        "AI drafted a mandate (advisory) - the signed mandate on file applies",
        "AI가 위임 초안을 작성(참고용) - 서명된 위임장이 적용됩니다",
      ),
      {
        actor: "AI",
        detail: planText.text.en,
        proof: { kind: "ai-rationale" },
        data: {
          draft: plan.draft,
          rationale: planText.text,
          source: planText.source,
          signedMandate: { ...mandate.authority, signature: mandate.signature },
        },
      },
    );

    const selection = f.data.procurement
      ? await this.autonomousSelection(f, f.data.procurement, llm)
      : await this.scriptedSelection(f, cfg, intent, llm);
    if (!selection) return;
    const { best, vendorId } = selection;
    const procurement = f.data.procurement;
    if (procurement && parseUsd(best.usd) > parseUsd(procurement.budgetUsd)) {
      await this.refuse(
        f,
        "AMOUNT_MISMATCH",
        `selected price ${best.usd} USD exceeds the procurement budget ${procurement.budgetUsd} USD`,
        false,
      );
      return;
    }

    // 4 - policy (mandate) and optional step-up
    if (!sameAddress(rt.procurementMandate.authority.principalSigner, rt.address("principalMirae"))) {
      await this.refuse(
        f,
        "AUTHORITY_INVALID",
        "mandate issuer is not the institution's configured customer signer",
        false,
      );
      return;
    }
    const amountUsd6 = parseUsd(best.usd);
    const policy = evaluatePolicy({
      authority: mandate.authority,
      amountUsd6,
      purpose: best.purpose,
      asset: { chainId: rt.settlement.chainId, token: rt.settlement.token.address },
      counterpartyJurisdictions: [
        INSTITUTIONS["HANGANG-KR"].jurisdiction,
        INSTITUTIONS[AGENTS[vendorId].institutionId].jurisdiction,
      ],
      spentTodayUsd6: rt.store.budgetUsed(payer, rt.now()),
      now: rt.now(),
    });
    if (policy.kind === "REFUSE") {
      await this.refuse(f, policy.code, policy.detail, false);
      return;
    }
    if (procurement && policy.kind === "STEP_UP_REQUIRED") {
      // An autonomous request never escalates above the principal's signed per-payment limit.
      await this.refuse(
        f,
        "MANDATE_EXCEEDED",
        `${policy.detail}: autonomous procurement does not request a step-up above the signed mandate`,
        false,
      );
      return;
    }
    f.data.stepUp = null;
    if (policy.kind === "STEP_UP_REQUIRED") {
      f.go("AWAITING_STEP_UP", T("Step-up approval required", "추가 승인 필요"), {
        detail: policy.detail,
        actor: "procurement",
      });
      // The exact EIP-712 approval the principal signs (F2): this mandate, record, limit, payer, payee, token, chain.
      // The elevated limit is the most this one payment may debit: the price plus the configured rate slippage and
      // fee ceiling, because the separate payer signer enforces the mandate against the fee-inclusive debit.
      const stepUpLimitUsd6 =
        (amountUsd6 * BigInt(10_000 + rt.env.HSP_MAX_RATE_SLIPPAGE_BPS) + 9_999n) / 10_000n +
        parseUsd(rt.env.HSP_MAX_FEE_USD);
      const stepUpApproval: StepUpApproval = {
        mandateHash: hashAuthority(mandate.authority),
        recordId: f.data.recordId,
        amountUsd6: stepUpLimitUsd6.toString(),
        payer,
        payee: this.vendorAddress(vendorId),
        token: rt.settlement.token.address,
        settlementChainId: rt.settlement.chainId,
        expiresAt: String(Math.floor(rt.now().getTime() / 1000) + STEP_UP_TTL_SECONDS),
        nonce: toHex(crypto.getRandomValues(new Uint8Array(32))),
      };
      const a = await this.approve(f, "step-up", {
        payTo: this.vendorAddress(vendorId),
        payer,
        tokenTotalRaw: "not quoted yet",
        tokenAmountHuman: "-",
        network: `${chainInfo(rt.settlement.chainId).label} (${rt.settlement.chainId})`,
        merchantName: rt.merchantName,
        usd: best.usd,
        checks: [
          {
            label: `Amount ${best.usd} USD exceeds the ${mandate.authority.maxPerPaymentUsd} USD per-payment limit (one-time step-up)`,
            ok: true,
          },
          {
            label: `Principal signs a one-time limit of ${formatUsd(stepUpLimitUsd6)} USD for this payment only (price plus rate and fee ceilings)`,
            ok: true,
          },
          { label: `Within the ${mandate.authority.dailyBudgetUsd} USD daily budget`, ok: true },
          { label: "Signed mandate valid (Mirae Robotics, fictional)", ok: true },
        ],
        stepUpApproval,
      });
      if (a.status !== "approved") {
        await this.refuse(f, "USER_DECLINED", "step-up declined", false);
        return;
      }
      // The principal's signature comes from the principal's own tooling with the decision. Only a process that
      // already holds the principal key (the single-process sandbox, which signs the mandate at startup) signs here;
      // the isolated coordinator holds no principal key and cannot fabricate a step-up.
      const principal = rt.accounts.principalMirae;
      let principalApproval: SignedStepUpApproval | null = null;
      if (a.principalSignature) {
        principalApproval = { approval: stepUpApproval, signature: a.principalSignature as Hex };
      } else if (principal) {
        principalApproval = await signStepUpApproval(principal, mandate, stepUpApproval);
      }
      const stepUp: StepUp = {
        approvalId: a.id,
        amountUsd: formatUsd(stepUpLimitUsd6),
        decidedAt: a.decidedAt ?? rt.now().toISOString(),
        decidedBy: a.decidedBy ?? "principal",
        ...(principalApproval ? { principalApproval } : {}),
      };
      const verified = principalApproval
        ? await verifyStepUp(mandate, stepUp, {
            recordId: f.data.recordId,
            payer,
            payee: this.vendorAddress(vendorId),
            token: rt.settlement.token.address,
            settlementChainId: rt.settlement.chainId,
            amountUsd6,
            now: rt.now(),
          })
        : null;
      if (!verified?.ok) {
        await this.refuse(
          f,
          "AUTHORITY_INVALID",
          verified
            ? `step-up refused: ${verified.detail}`
            : "step-up approved without the principal's signature; the coordinator holds no principal key",
          false,
        );
        return;
      }
      f.data.stepUp = stepUp;
    }

    // Reserve before any external order/approval can race another flow's budget check.
    try {
      rt.store.reserveBudget({
        flowId: f.id,
        recordId: f.data.recordId,
        payer,
        amountUsd6,
        dailyBudgetUsd6: parseUsd(mandate.authority.dailyBudgetUsd),
        now: rt.now(),
      });
    } catch (error) {
      await this.refuse(f, "MANDATE_EXCEEDED", (error as Error).message, false);
      return;
    }

    // 5 - terms: the vendor creates the HSP order (pay_to = its registered address)
    const vendorUrl = agentUrl(rt.baseUrl, vendorId);
    if (f.data.scenario === "S3") this.vendors[vendorId]?.compromisedFlows.add(f.id);
    const terms = await rt.a2a.send(vendorUrl, {
      metadata: {
        "travelpass.intent": {
          sku: best.sku,
          maxUsd: ((cap: string) => (intent && parseUsd(intent.maxUsd) < parseUsd(cap) ? intent.maxUsd : cap))(
            f.data.stepUp ? f.data.stepUp.amountUsd : mandate.authority.maxPerPaymentUsd,
          ),
          payerFlowId: f.id,
        },
      },
    });
    const ho = terms.metadata["hsp.order"] as Record<string, unknown> | undefined;
    if (terms.state !== "input-required" || !ho) {
      // Keep the vendor's own reason (an HSP transport error, a signer refusal...): a bare state hid the 2 Dec 07:52 cause.
      const why = terms.metadata["travelpass.error"];
      throw new Error(
        `vendor did not return HSP terms (${terms.state})${typeof why === "string" && why ? `: ${why.slice(0, 300)}` : ""}`,
      );
    }
    if (
      ho.sku !== best.sku ||
      typeof ho.deliveryContentHash !== "string" ||
      !/^0x[0-9a-f]{64}$/i.test(ho.deliveryContentHash)
    ) {
      throw new Error("Vendor did not provide a valid commitment to the selected fictional artifact");
    }
    f.data.order = {
      flowId: String(ho.flowId),
      paymentRequestId: String(ho.paymentRequestId),
      paymentUrl: String(ho.paymentUrl),
      payTo: ho.payTo as Address,
      usd: String(ho.usd),
      network: String(ho.network),
      chainId: Number(ho.chainId),
      token: ho.token as Address,
      coin: String(ho.coin),
      taskId: terms.taskId,
      deliveryContentHash: String(ho.deliveryContentHash) as Hex,
    };
    f.go(
      "TERMS_RECEIVED",
      T(`HSP order received from ${AGENTS[vendorId].name}`, `${AGENTS[vendorId].name}로부터 HSP 주문 수신`),
      {
        actor: vendorId,
        proof: { kind: "hsp-payment", paymentRequestId: f.data.order.paymentRequestId, flowIdHsp: f.data.order.flowId },
        data: { order: f.data.order, x402: terms.metadata["x402.payment.status"] },
      },
    );

    // 6 - terms verification: registry (revocation / deny list), payee, HSP's own copy of the order
    const vendorAddr = this.vendorAddress(vendorId);
    const agent = await rt.ledger.registry.getAgent(vendorAddr);
    if (!agent.active) {
      const inst = agent.institutionId ? await rt.ledger.registry.getInstitution(agent.institutionId) : null;
      const code: ReasonCode =
        agent.status === "None"
          ? "AGENT_NOT_REGISTERED"
          : agent.denyReason
            ? "DENYLIST_BENEFICIARY"
            : agent.status !== "Active"
              ? "AGENT_FROZEN"
              : inst?.status !== "Active"
                ? "INSTITUTION_INACTIVE"
                : "AGENT_FROZEN";
      const extra: Record<string, unknown> = { agentStatus: agent.status, denyReason: agent.denyReason || null };
      let detail = `${AGENTS[vendorId].name} is not active on HSK (${agent.status}${agent.denyReason ? `, deny list: ${agent.denyReason}` : ""})`;
      if (code === "AGENT_FROZEN") {
        const fz = rt.store.getKv<{ txHash: Hex; blockTime: string; by: string }>(`freeze:${vendorAddr.toLowerCase()}`);
        if (fz) {
          f.data.timeToStopMs = rt.now().getTime() - Date.parse(fz.blockTime);
          extra.timeToStopMs = f.data.timeToStopMs;
          extra.freezeTx = fz.txHash;
          detail += ` - stopped ${(f.data.timeToStopMs / 1000).toFixed(1)} s after ${fz.by}'s freeze transaction`;
        }
      }
      await this.refuse(f, code, detail, true, extra);
      return;
    }
    if (!sameAddress(f.data.order.payTo, vendorAddr)) {
      await this.refuse(
        f,
        "PAYEE_MISMATCH",
        `HSP order pays ${f.data.order.payTo}, but ${AGENTS[vendorId].name} is registered as ${vendorAddr}`,
        true,
      );
      return;
    }
    const hspOrder = await rt.hsp.getOrder(f.data.order.flowId);
    // F7: the vendor's own signed order (registered vendor agent) must bind exactly these terms.
    const vendorOrder = await verifySignedVendorOrder(terms.metadata["travelpass.vendorOrder"], {
      scope: { chainId: rt.ledger.chainId, registry: rt.ledger.deployment.registry },
      now: rt.now(),
      expectedVendorAgent: vendorAddr,
    });
    const vt = vendorOrder.ok ? vendorOrder.terms : undefined;
    const placed = f.data.order;
    const vendorChecks: [boolean, ReasonCode, string][] = [
      [
        vendorOrder.ok,
        "TRAVEL_RULE_INVALID",
        `order signed by the registered vendor agent${vendorOrder.ok ? "" : ` (${vendorOrder.detail})`}`,
      ],
      [
        !!vt && BigInt(vt.usd6) === amountUsd6 && parseUsd(hspOrder.totalUsd) === BigInt(vt.usd6),
        "AMOUNT_MISMATCH",
        "vendor-signed price equals the offer and HSP's order",
      ],
      [!!vt && sameAddress(vt.payTo, hspOrder.payTo), "PAYEE_MISMATCH", "vendor-signed payee equals HSP's order"],
      [
        !!vt &&
          vt.paymentRequestId === placed.paymentRequestId &&
          vt.paymentRequestId === hspOrder.paymentRequestId &&
          vt.sku === best.sku &&
          vt.payerFlowId === f.id &&
          vt.deliveryContentHash.toLowerCase() === placed.deliveryContentHash.toLowerCase(),
        "TRAVEL_RULE_INVALID",
        "vendor-signed terms (payment request, sku, payer flow, delivery commitment)",
      ],
    ];
    const checks: [boolean, ReasonCode, string][] = [
      [sameAddress(hspOrder.payTo, vendorAddr), "PAYEE_MISMATCH", "HSP order payee"],
      [parseUsd(hspOrder.totalUsd) === amountUsd6, "AMOUNT_MISMATCH", "HSP order amount equals the offer"],
      [hspOrder.merchantName === rt.merchantName, "TRAVEL_RULE_INVALID", "merchant_name is our team name"],
      [hspOrder.networks.some((n) => n.chainId === rt.settlement.chainId), "CHAIN_MISMATCH", "settlement network"],
      [
        hspOrder.networks.some((n) => !n.tokenAddress || sameAddress(n.tokenAddress, rt.settlement.token.address)),
        "TOKEN_MISMATCH",
        "pinned token",
      ],
      [!sameAddress(payer, hspOrder.payTo), "PAYEE_MISMATCH", "payer ≠ pay_to"],
      ...vendorChecks,
    ];
    const bad = checks.find(([ok]) => !ok);
    if (bad) {
      await this.refuse(f, bad[1], `terms check failed: ${bad[2]}`, true);
      return;
    }
    f.go(
      "TERMS_VERIFIED",
      T(
        "Terms verified: vendor active on HSK, payee and amount match HSP's order",
        "조건 확인: HSK 등록 활성, 수취인·금액이 HSP 주문과 일치",
      ),
      {
        data: { checks: checks.map(([ok, , label]) => ({ label, ok })) },
      },
    );

    // 7–10 - Travel Rule + KYA exchange between institutions, co-signed pre-clearance on HSK
    const benefInst = AGENTS[vendorId].institutionId;
    const draft: Draft = {
      recordId: f.data.recordId,
      paymentRef: paymentRefFor(f.data.order.paymentRequestId),
      paymentRequestId: f.data.order.paymentRequestId,
      amountUsd6: amountUsd6.toString(),
      asset: rt.settlement.token.address,
      settlementChainId: rt.settlement.chainId,
      originatorAgent: payer,
      beneficiaryAgent: vendorAddr,
      originatorInstitution: "HANGANG-KR",
      beneficiaryInstitution: benefInst,
      purpose: best.purpose,
    };
    const clearance = await this.nodes["HANGANG-KR"].clear({
      flowId: f.id,
      draft,
      authority: mandate,
      stepUp: f.data.stepUp ?? null,
      maxPerPaymentUsd6: parseUsd(mandate.authority.maxPerPaymentUsd),
      onStep: (step, detail, data) => {
        const titles: Record<typeof step, Title> = {
          TR_REQUESTED: T("Travel Rule + signed mandate sent (encrypted)", "트래블룰 + 서명된 위임장 전송(암호화)"),
          TR_RESPONDED: T(
            `${benefInst} verified the mandate and screened the originator`,
            `${benefInst}가 위임장을 검증하고 송금인을 심사`,
          ),
          SCREENED: T("Hangang screened the beneficiary", "한강이 수취인을 심사"),
        };
        f.go(step, titles[step], {
          actor: step === "TR_RESPONDED" ? benefInst : "HANGANG-KR",
          detail,
          ...(data ? { data } : {}),
        });
      },
    });
    if (!clearance.ok) {
      const extra: Record<string, unknown> = { by: clearance.by };
      if (clearance.report) extra.report = clearance.report;
      // F8: the refusing institution is named with its own signed decision, verified against the registry signer.
      const decision = await this.verifiedDecision(f, clearance.decision, clearance.by, clearance.reasonCode);
      if (decision) extra.decision = decision;
      const provenance: RefusalProvenance = {
        kind: decision ? decisionKind(decision) : "institutional-refusal",
        institution: clearance.by,
        decision,
        anchored: !!clearance.txHash,
      };
      extra.provenance = provenance;
      let proof: EmitInput["proof"] | undefined;
      if (clearance.txHash) proof = f.tx("refuse", clearance.txHash, rt.ledger.chainId);
      await this.notifyVendor(f, {
        "travelpass.status": "refused",
        "travelpass.reasonCode": clearance.reasonCode,
        "x402.payment.status": "payment-rejected",
      });
      const text = REASON_TEXT[clearance.reasonCode as ReasonCode] ?? {
        en: clearance.reasonCode,
        ko: clearance.reasonCode,
      };
      f.go("REFUSED", T(`Refused by ${clearance.by} - ${text.en}`, `${clearance.by} 거절 - ${text.ko}`), {
        reason: clearance.reasonCode,
        actor: provenanceActor(provenance),
        detail: clearance.detail,
        ...(proof ? { proof } : {}),
        data: extra,
      });
      return;
    }
    f.data.clearance = { txHash: clearance.txHash, blockTime: clearance.blockTime.toISOString() };
    f.go("PRECLEARED", T("Pre-cleared on HSK Chain (co-signed attestation)", "HSK 체인 사전 승인(공동 서명 증명)"), {
      actor: "HSK",
      proof: f.tx("attest", clearance.txHash, rt.ledger.chainId),
      data: { recordId: f.data.recordId },
    });
    await this.notifyVendor(f, {
      "travelpass.status": "tr-cleared",
      "travelpass.recordId": f.data.recordId,
      "travelpass.ledgerTx": clearance.txHash,
    });

    const authorization = new AuthorizationGuard(rt, {
      flowId: f.id,
      draft,
      authority: structuredClone(mandate),
      stepUp: f.data.stepUp ?? null,
      attestation: clearance.attestation,
      originatorSignature: clearance.originatorSignature,
      beneficiarySignature: clearance.beneficiarySignature,
      identity: () => ({ order: f.data.order, selected: f.data.selected, stepUp: f.data.stepUp ?? null }),
    });

    // 11–15 - HSP prepare → VBS → approval #1 → sign → finalize → approval #2 → submit
    const cfgHsp = await rt.hsp.getChainConfig();
    const tokenCfg = cfgHsp.tokens.find(
      (t) => t.chainId === rt.settlement.chainId && sameAddress(t.address, rt.settlement.token.address),
    );
    if (!tokenCfg) throw new Error("HSP chain config lacks the pinned settlement token");
    const gasFeeAdvanced = hspOrder.gasFeeAdvanced[rt.settlement.chainId] ?? false;
    const feeRaw = gasFeeAdvanced
      ? null
      : (parseUsd(rt.env.HSP_MAX_FEE_USD) * 10n ** BigInt(tokenCfg.decimals)) / 1_000_000n;
    let submitted = false;
    let prepared: PreparedPayment | null = null;
    for (let attempt = 0; attempt < 3 && !submitted; attempt++) {
      if (f.snap.state !== "PRECLEARED" && f.snap.state !== "PAYMENT_PREPARED") {
        f.go(
          "PAYMENT_PREPARED",
          T(
            "Quote expired - preparing a fresh quote (never reuse a signature)",
            "견적 만료 - 새 견적 준비(서명 재사용 금지)",
          ),
          { actor: "HSP" },
        );
      }
      prepared = await rt.hsp.preparePayment({ flowId: f.data.order.flowId, payer, protocol: tokenCfg.protocol });
      const meta = await this.onchainTokenMeta();
      const nonce = String(prepared.eip712.message.nonce ?? "") as Hex;
      const vbs = verifyBeforeSign({
        prepared,
        network: {
          chainId: rt.settlement.chainId,
          tokenAddress: tokenCfg.address,
          decimals: tokenCfg.decimals,
          protocol: tokenCfg.protocol,
        },
        allowlisted: {
          address: rt.settlement.token.address,
          decimals: rt.settlement.token.decimals,
          protocols: rt.settlement.token.protocols,
        },
        protocol: tokenCfg.protocol,
        expected: {
          vendorRegisteredAddress: vendorAddr,
          attestationBeneficiaryAgent: clearance.attestation.beneficiaryAgent,
          payer,
          orderUsd6: amountUsd6,
          allowedUsd6: f.data.stepUp ? parseUsd(f.data.stepUp.amountUsd) : parseUsd(mandate.authority.maxPerPaymentUsd),
        },
        slippageBps: rt.env.HSP_MAX_RATE_SLIPPAGE_BPS,
        feeCeilingRaw: feeRaw,
        now: rt.now(),
        nonceUsed: (n) => rt.store.nonceUsed(n),
        onchain: { ...meta, balance: await rt.settlement.reader.balanceOf(payer) },
      });
      f.data.vbs = vbs.results;
      f.data.prepared = {
        tokenTotalRaw: prepared.tokenTotalRaw,
        quoteExpiresAt: prepared.quoteExpiresAt.toISOString(),
        nonce,
        payTo: prepared.payTo,
        payer: prepared.payer,
      };
      if (f.snap.state === "PRECLEARED") {
        f.go(
          "PAYMENT_PREPARED",
          T(
            `HSP quote locked: ${prepared.tokenTotalRaw} raw units`,
            `HSP 견적 고정: ${prepared.tokenTotalRaw} 원시 단위`,
          ),
          {
            actor: "HSP",
            data: { prepared: f.data.prepared, vbs: vbs.results, gasFeeAdvanced },
          },
        );
      } else {
        f.emit(
          T(`New HSP quote: ${prepared.tokenTotalRaw} raw units`, `새 HSP 견적: ${prepared.tokenTotalRaw} 원시 단위`),
          { actor: "HSP", data: { prepared: f.data.prepared, vbs: vbs.results } },
        );
      }
      if (!vbs.ok) {
        const ff = vbs.firstFailure as VbsResult;
        await this.refuse(
          f,
          ff.code ?? "TRAVEL_RULE_INVALID",
          `verify-before-sign ${ff.id} failed: ${ff.detail}`,
          true,
          { vbs: vbs.results },
        );
        return;
      }
      try {
        const fee = await rt.hsp.estimateFee({
          paymentRequestId: f.data.order.paymentRequestId,
          merchantName: rt.merchantName,
          paymentPayload: prepared.paymentPayload,
        });
        if (!feeEvidenceAvailable(fee)) throw new Error("fee service returned no structured estimate");
        // Reserve the exact signing total. Do not guess fee fields or double-count an estimate.
        f.data.feeEstimate = {
          responseHash: canonicalHash({ json: JSON.stringify(fee) }),
          checkedAt: rt.now().toISOString(),
          debitSource: "prepare_payment.token_total_raw",
          tokenTotalRaw: prepared.tokenTotalRaw,
        };
      } catch {
        throw new AuthorizationError(
          "FEE_UNAVAILABLE",
          "HSP fee estimation unavailable; no controlled token signature will be issued",
        );
      }
      f.data.authorization = await authorization.bind(prepared);
      f.data.publicPreparation = preparationProof(prepared);
      const collectConsents = async () => {
        if (!prepared || !authorization.witness)
          throw new AuthorizationError("TRAVEL_RULE_INVALID", "missing preparation");
        await authorization.check(prepared, authorization.witness.binding);
        try {
          const consents = await Promise.all(
            [...new Set([draft.originatorInstitution, draft.beneficiaryInstitution])].map((id) =>
              this.nodes[id].consentPayment(f.data.recordId, prepared as PreparedPayment),
            ),
          );
          await authorization.acceptConsents(consents);
        } catch (error) {
          if (error instanceof AuthorizationError) throw error;
          throw new AuthorizationError(
            "TRAVEL_RULE_INVALID",
            `institution refused exact transaction consent: ${(error as Error).message}`,
            // A veto names the institution only through its own signed decision (verified again in voidFlow).
            error instanceof InstitutionVeto ? error.decision : undefined,
          );
        }
      };
      await collectConsents();
      f.go("AWAITING_SIGN_APPROVAL", T("Waiting for your approval before signing", "서명 전 승인 대기"), {
        actor: "principal",
      });
      const a1 = await this.approve(
        f,
        "pre-sign",
        this.shown(
          f,
          prepared,
          vbs.results,
          clearance.originatorScreening.verdict,
          clearance.beneficiaryScreening.verdict,
          true,
        ),
      );
      if (a1.status === "expired" || prepared.quoteExpiresAt.getTime() <= rt.now().getTime()) {
        // No signature has been issued yet, so a fresh quote of the same order is safe.
        continue;
      }
      if (a1.status !== "approved") {
        await this.voidFlow(f, "USER_DECLINED", "declined before signing");
        return;
      }
      await collectConsents();
      await authorization.claim("sign", prepared);
      let signature: Hex;
      try {
        const signed = await this.payerSigner.sign(
          {
            prepared,
            attestation: attestationToJson(clearance.attestation),
            originatorSignature: clearance.originatorSignature,
            beneficiarySignature: clearance.beneficiarySignature,
            authority: structuredClone(mandate),
            stepUp: f.data.stepUp ?? null,
            consents: authorization.witness?.consents ?? [],
            purpose: draft.purpose,
          },
          { timeoutMs: Math.max(1_000, prepared.quoteExpiresAt.getTime() - rt.now().getTime()) },
        );
        signature = signed.signature;
        if (signed.ownerApproval) f.data.ownerApproval = signed.ownerApproval;
      } catch (error) {
        if (error instanceof PayerSignerRefusedError || error instanceof SignerRefused)
          throw new AuthorizationError(
            error.code === "BUDGET_EXCEEDED" ? "MANDATE_EXCEEDED" : "TRAVEL_RULE_INVALID",
            `payer signer refused (${error.code}): ${error.message}`,
          );
        throw error;
      }
      f.go("SIGNED", T("Signed the returned EIP-712 authorization exactly", "반환된 EIP-712 승인에 그대로 서명"), {
        data: { signature: `${signature.slice(0, 18)}…`, signer: this.payerSigner.kind },
      });
      let mandateJson: unknown;
      try {
        mandateJson = (
          await rt.hsp.finalizePayment({
            signature,
            paymentPayload: prepared.paymentPayload,
            paymentMandateContents: prepared.paymentMandateContents,
            cartHash: prepared.cartHash,
          })
        ).paymentMandateJson;
      } catch (e) {
        if (e instanceof HspError && e.code === "30043") {
          await this.voidAfterEvidence(
            f,
            "EXPIRED",
            "quote expired after signing; authorization retained for reconciliation, never replaced",
          );
          return;
        }
        throw e;
      }
      const submissionBinding = canonicalHash({ json: JSON.stringify(mandateJson) });
      f.data.authorization.submissionBinding = submissionBinding;
      f.go("AWAITING_SUBMIT_APPROVAL", T("Waiting for your approval before submitting", "제출 전 승인 대기"), {
        actor: "principal",
      });
      const a2 = await this.approve(
        f,
        "pre-submit",
        this.shown(
          f,
          prepared,
          vbs.results,
          clearance.originatorScreening.verdict,
          clearance.beneficiaryScreening.verdict,
          true,
        ),
      );
      if (a2.status === "expired" || prepared.quoteExpiresAt.getTime() <= rt.now().getTime()) {
        await this.voidAfterEvidence(f, "EXPIRED", "quote expired after signing; no replacement authorization issued");
        return;
      }
      if (a2.status !== "approved") {
        await this.voidAfterEvidence(f, "USER_DECLINED", "declined before submitting");
        return;
      }
      if (canonicalHash({ json: JSON.stringify(mandateJson) }) !== submissionBinding)
        throw new AuthorizationError("TRAVEL_RULE_INVALID", "finalized HSP mandate changed during submission approval");
      await collectConsents();
      await authorization.claim("submit", prepared);
      f.go(
        "SUBMITTING",
        T(
          "Submitting to HSP (state saved first - never submit twice)",
          "HSP에 제출 중(상태 먼저 저장 - 이중 제출 금지)",
        ),
        { actor: "procurement" },
      );
      const sub = await rt.hsp.submitPayment({ paymentMandateJson: mandateJson });
      f.go("SUBMITTED", T(`HSP: ${sub.status} (not final)`, `HSP: ${sub.status} (최종 아님)`), {
        actor: "HSP",
        proof: { kind: "hsp-payment", paymentRequestId: f.data.order.paymentRequestId, flowIdHsp: f.data.order.flowId },
      });
      submitted = true;
    }
    if (!submitted || !prepared) {
      await this.voidFlow(f, "EXPIRED", "quote expired three times");
      return;
    }

    // 16–17 - poll (15 s live, as the guide says); success only with our own on-chain verification
    const pollS = Math.round(rt.pollMs / 100) / 10;
    f.go("CONFIRMING", T(`Polling HSP every ${pollS} s`, `${pollS}초마다 HSP 조회`), { actor: "HSP" });
    const order = f.data.order;
    const p = prepared;
    const verify = () =>
      verifySettlement({
        pub: rt.settlement.pub,
        sources: rt.settlement.sources,
        expectedChainId: rt.settlement.chainId,
        ...(rt.settlement.corroboration ? { corroboration: rt.settlement.corroboration } : {}),
        token: rt.settlement.token.address,
        payer,
        payTo: p.payTo,
        value: BigInt(p.tokenTotalRaw),
        nonce: String(p.eip712.message.nonce) as Hex,
        txHash: f.data.payment?.txHash ?? null,
      });
    let lastStatus = "";
    const outcome = await pollPayment({
      client: rt.hsp,
      flowId: order.flowId,
      paymentRequestId: order.paymentRequestId,
      expectedMerchantName: rt.merchantName,
      intervalMs: rt.pollMs,
      pendingAfterMs: rt.pendingAfterMs,
      onUpdate: (u) => {
        if (u.kind === "status") {
          const s = u.status;
          f.data.payment = {
            status: s.status,
            attributionVerified: s.attributionVerified,
            txHash: s.txHash,
            network: s.network,
            toPayAddress: s.toPayAddress,
            payerAddress: s.payerAddress,
            statusReason: s.statusReason,
            pending: f.snap.state === "PENDING_CONFIRMATION",
          };
          rt.store.saveHspPayment(f.id, {
            ...order,
            hspFlowId: order.flowId,
            flowId: f.id,
            scenario: f.data.scenario,
            merchantName: rt.merchantName,
            ...f.data.payment,
            tokenTotalRaw: p.tokenTotalRaw,
            at: u.at,
          });
          if (s.status !== lastStatus) {
            lastStatus = s.status;
            f.emit(T(`HSP status: ${s.status}`, `HSP 상태: ${s.status}`), {
              actor: "HSP",
              detail: STATUS_REPORT[s.status]?.en ?? "status shown as returned",
              data: { status: s.status, attributionVerified: s.attributionVerified },
            });
          }
        } else {
          f.emit(T(`HSP query error ${u.code}`, `HSP 조회 오류 ${u.code}`), { actor: "HSP", detail: u.message });
        }
      },
      onPending: () =>
        f.go(
          "PENDING_CONFIRMATION",
          T("Pending confirmation (10 min) - still polling", "확인 대기(10분) - 계속 조회"),
          {
            actor: "HSP",
            detail: `flow_id ${order.flowId} · payment_request_id ${order.paymentRequestId}`,
          },
        ),
      verifyOnChain: async () => (await verify()).ok,
    });
    if (outcome.kind === "failed") {
      // The chain, not the gateway status, decides. A gateway "failed" with the exact payment on-chain must not void
      // the clearance: keep the record Cleared so the owner-gated anchor recovery can bind the real settlement.
      const onchain = await verify().catch(() => null);
      if (onchain?.ok) {
        f.data.verification = onchain;
        rt.store.settleBudget(f.id, rt.now());
        f.go(
          "FAILED",
          T(
            "HSP reported payment-failed, but the exact payment is on-chain - kept for anchor recovery",
            "HSP는 실패를 보고했으나 정확한 결제가 온체인에 있음 - 기록 복구 대기",
          ),
          { reason: "HSP_STATUS_CONFLICT", actor: "procurement", detail: `on-chain ${onchain.txHash ?? "verified"}` },
        );
        return;
      }
      await this.nodes["HANGANG-KR"]
        .voidRecord(f.id, f.data.recordId, "HSP_FAILED")
        .then((tx) => f.tx("void", tx.hash, rt.ledger.chainId))
        .catch(() => undefined);
      f.go("FAILED", T(`HSP reported payment-failed: ${outcome.reason}`, `HSP 결제 실패: ${outcome.reason}`), {
        reason: "HSP_FAILED",
        actor: "HSP",
      });
      return;
    }
    if (outcome.kind === "unresolved") {
      f.go("FAILED", T("Unresolved after 60 min - ids kept for recovery", "60분 후 미해결 - 복구용 ID 보관"), {
        reason: "HSP_UNRESOLVED",
        actor: "HSP",
        detail: `flow_id ${order.flowId} · payment_request_id ${order.paymentRequestId}`,
      });
      return;
    }
    let check = await verify();
    for (let i = 0; i < 30 && !check.ok; i++) {
      await new Promise((r) => setTimeout(r, Math.min(rt.pollMs, 2_000)));
      check = await verify();
    }
    f.data.verification = check;
    if (!check.ok || !check.txHash) {
      f.go(
        "FAILED",
        T(
          "HSP reported success but TravelPass could not verify it on-chain",
          "HSP는 성공을 보고했으나 온체인 검증 실패",
        ),
        {
          reason: "SETTLEMENT_UNVERIFIED",
          actor: "procurement",
          detail: check.detail,
        },
      );
      return;
    }
    const st = outcome.kind === "success" ? outcome.status.status : "verified on-chain (HSP query unavailable)";
    f.go(
      "PAYMENT_CONFIRMED",
      T(`HSP reported ${st} ✓ · verified by TravelPass on-chain ✓`, `HSP 보고 ${st} ✓ · TravelPass 온체인 검증 ✓`),
      {
        actor: "HSP",
        detail: STATUS_REPORT[st]?.en ?? check.detail,
        proof: f.tx("settlement", check.txHash, rt.settlement.chainId),
        data: {
          hspReported: st,
          attributionVerified: f.data.payment?.attributionVerified ?? null,
          verification: check,
        },
      },
    );

    // The payment is verified even if the later audit-chain transaction fails: never release its budget.
    rt.store.settleBudget(f.id, rt.now());
    // 18 - settle the record on HSK (tokenTotalRaw + approvalsHash). The receiving institution first verifies
    // the settlement on the settlement chain itself and countersigns; the ledger rejects a one-sided assertion.
    const settlementApprovals = approvalsHash(f.data.approvals);
    const countersign = await this.nodes[draft.beneficiaryInstitution].countersignSettlement(
      f.data.recordId,
      check.txHash,
      BigInt(p.tokenTotalRaw),
      settlementApprovals,
    );
    const settle = await this.nodes["HANGANG-KR"].settle(
      f.id,
      f.data.recordId,
      check.txHash,
      BigInt(p.tokenTotalRaw),
      settlementApprovals,
      countersign,
    );
    f.data.settlementCountersign = { ...countersign, approvalsHash: settlementApprovals };
    f.go("SETTLED", T("Settlement anchored on HSK Chain", "HSK 체인에 결제 기록"), {
      actor: "HSK",
      proof: f.tx("settle", settle.hash, rt.ledger.chainId),
    });

    // 19 - delivery over A2A (vendor checks HSP attribution + status and the HSK record)
    const del = await rt.a2a.send(vendorUrl, {
      taskId: order.taskId,
      metadata: {
        "x402.payment.status": "payment-submitted",
        "hsp.payment": { flowId: order.flowId, paymentRequestId: order.paymentRequestId },
        "travelpass.recordId": f.data.recordId,
      },
    });
    const openDispute = (reason: "NOT_DELIVERED" | "DELIVERY_INTEGRITY", received: unknown) => {
      let receivedContentHash: Hex | null = null;
      try {
        const content = (received as { content?: unknown } | undefined)?.content;
        if (content !== undefined) receivedContentHash = canonicalHash(content);
      } catch {
        receivedContentHash = null;
      }
      f.data.dispute = {
        status: "open",
        reason,
        openedAt: rt.now().toISOString(),
        openedBy: "procurement",
        recordId: f.data.recordId,
        paymentTxHash: f.data.payment?.txHash ?? null,
        expectedContentHash: order.deliveryContentHash,
        receivedContentHash,
        resolution: "none-automatic",
      };
      return f.data.dispute;
    };
    if (del.state !== "completed") {
      const dispute = openDispute("NOT_DELIVERED", undefined);
      f.go(
        "FAILED",
        T(`Vendor did not deliver (${String(del.metadata["travelpass.reasonCode"] ?? del.state)})`, "판매자 미전달"),
        {
          reason: "NOT_DELIVERED",
          actor: vendorId,
          data: { paymentCompleted: true, deliveryStatus: "not-delivered", disputeStatus: "open", dispute },
        },
      );
      return;
    }
    const artifact = rt.a2a.artifactData(del.task)[0];
    let deliveryReceipt: ReturnType<typeof verifyDelivery>;
    try {
      deliveryReceipt = verifyDelivery(artifact, {
        sku: f.data.selected!.sku,
        payerFlowId: f.id,
        paymentRequestId: order.paymentRequestId,
        contentHash: order.deliveryContentHash,
      });
    } catch {
      const dispute = openDispute("DELIVERY_INTEGRITY", artifact);
      f.go("FAILED", T("Paid, but delivery integrity validation failed", "결제 완료, 전달 무결성 검증 실패"), {
        reason: "NOT_DELIVERED",
        actor: vendorId,
        data: { paymentCompleted: true, deliveryStatus: "integrity-failed", disputeStatus: "open", dispute },
      });
      return;
    }
    f.data.delivered = artifact;
    f.go(
      "DELIVERED",
      T(`${AGENTS[vendorId].name} delivered the dataset`, `${AGENTS[vendorId].name} 데이터 전달 완료`),
      {
        actor: vendorId,
        proof: { kind: "a2a-message" },
        data: {
          receipts: del.metadata["x402.payment.receipts"],
          artifact: f.data.delivered,
          deliveryReceipt,
          disputeStatus: "not-assessed",
        },
      },
    );
    f.go("DONE", T("Done", "완료"), { actor: "procurement" });
  }

  /** Scripted scenarios and payment intents: fixed vendor list, cheapest eligible offer (unchanged behaviour). */
  private async scriptedSelection(
    f: Flow,
    cfg: { vendors: AgentId[]; purpose: string; sku?: string },
    intent: PaymentIntent | undefined,
    llm: Parameters<typeof wordRationale>[0],
  ): Promise<{ best: OfferIn; vendorId: AgentId } | null> {
    const rt = this.rt;
    const mandate = rt.procurementMandate;
    // 2 - discovery over A2A (Agent Cards + quotes)
    const offers: OfferIn[] = [];
    for (const v of cfg.vendors) {
      const url = agentUrl(rt.baseUrl, v);
      const card = await rt.a2a.card(url);
      const q = await rt.a2a.send(url, { metadata: { "travelpass.quoteRequest": { purpose: cfg.purpose } } });
      for (const o of (q.metadata["travelpass.offers"] as (OfferIn & { vendor: AgentId; jurisdiction: string })[]) ??
        []) {
        if (cfg.sku && o.sku !== cfg.sku) continue;
        // An offer is bound to the vendor endpoint that was queried, never to a vendor id the reply claims:
        // a reply naming another vendor (or an id containing the separator) is dropped, not re-routed.
        if (o.vendor !== v || typeof o.sku !== "string" || o.sku.includes(":")) continue;
        offers.push({
          id: `${v}:${o.sku}`,
          vendorName: card.name,
          sku: o.sku,
          label: o.label,
          usd: o.usd,
          purpose: o.purpose,
          jurisdiction: o.jurisdiction,
        });
      }
    }
    f.go(
      "DISCOVERED",
      T(
        `Discovered ${cfg.vendors.length} vendor agent(s) over A2A`,
        `A2A로 판매 에이전트 ${cfg.vendors.length}곳 탐색`,
      ),
      {
        proof: { kind: "a2a-message" },
        data: { offers },
      },
    );

    // 3 - ranking (deterministic; AI may only reword) - compliance is NOT part of ranking
    const rank = rankOffers(offers, mandate.authority);
    const rankText = await wordRationale(llm, "rank", rank.eligible, rank.rationale);
    const bestId = rank.orderedIds[0];
    const best = offers.find((o) => o.id === bestId);
    if (!best) {
      await this.refuse(f, "MANDATE_EXCEEDED", "no offer fits the mandate's purposes and jurisdictions", false);
      return null;
    }
    const vendorId = best.id.split(":")[0] as AgentId;
    if (intent && (vendorId !== intent.vendor || parseUsd(best.usd) > parseUsd(intent.maxUsd))) {
      await this.refuse(
        f,
        "AMOUNT_MISMATCH",
        `vendor quote ${best.usd} USD exceeds the institution's intent ceiling ${intent.maxUsd} USD`,
        false,
      );
      return null;
    }
    f.data.selected = { vendor: vendorId, sku: best.sku, label: best.label, usd: best.usd, purpose: best.purpose };
    f.go(
      "OFFER_SELECTED",
      T(`Selected ${best.vendorName} - ${best.usd} USD`, `${best.vendorName} 선택 - ${best.usd} USD`),
      {
        actor: "AI",
        detail: rankText.text.en,
        proof: { kind: "ai-rationale" },
        data: { orderedIds: rank.orderedIds, rationale: rankText.text, source: rankText.source },
      },
    );
    return { best, vendorId };
  }

  /**
   * Autonomous procurement (advisory layer): registry discovery, Agent Card binding, quotes, deterministic scoring
   * and bounded negotiation. Its output is one proposed offer at one exact price; it never touches approval,
   * consent, signing or verdict code, and every deterministic control in run() still applies to the proposal.
   */
  private async autonomousSelection(
    f: Flow,
    request: ProcurementRequest,
    llm: Parameters<typeof wordRationale>[0],
  ): Promise<{ best: OfferIn; vendorId: AgentId } | null> {
    const rt = this.rt;
    const mandate = rt.procurementMandate;
    // 2a - discovery from the on-chain directory: institutions → registered agents → Agent Card URLs.
    const registryAgents: Address[] = [];
    for (const inst of await rt.ledger.registry.institutionIds())
      registryAgents.push(...(await rt.ledger.registry.agentsOf(inst)));
    const vendorIds = (Object.keys(AGENTS) as AgentId[]).filter((id) => AGENTS[id].role === "vendor");
    const discovery: AutonomyRecord["discovery"]["vendors"] = [];
    const offers: (SupplierOffer & { listUsd: string })[] = [];
    const extUri = rt.env.TRAVELPASS_EXT_URI;
    for (const addr of registryAgents) {
      // Only agents this coordinator can reach over its own A2A directory are candidates.
      const id = vendorIds.find((v) => sameAddress(this.vendorAddress(v), addr));
      if (!id) continue;
      const reg = await rt.ledger.registry.getAgent(addr);
      const url = agentUrl(rt.baseUrl, id);
      const card = await rt.a2a.card(url);
      const ext = (
        (card as { capabilities?: { extensions?: { uri: string; params?: unknown }[] } }).capabilities?.extensions ?? []
      ).find((e) => e.uri === extUri)?.params as
        | { agentAddress?: string; registry?: { chainId?: number; address?: string } }
        | undefined;
      const cardBound =
        !!ext?.agentAddress &&
        sameAddress(ext.agentAddress as Address, addr) &&
        ext.registry?.chainId === rt.ledger.chainId &&
        sameAddress((ext.registry?.address ?? "0x") as Address, rt.ledger.deployment.registry as Address);
      const q = await rt.a2a.send(url, { metadata: { "travelpass.quoteRequest": { purpose: request.purpose } } });
      let n = 0;
      for (const o of (q.metadata["travelpass.offers"] as Record<string, unknown>[] | undefined) ?? []) {
        if (o.vendor !== id || typeof o.sku !== "string" || o.sku.includes(":") || typeof o.usd !== "string") continue;
        n++;
        offers.push({
          id: `${id}:${o.sku}`,
          vendorName: card.name,
          sku: o.sku,
          label: String(o.label ?? ""),
          usd: o.usd,
          listUsd: o.usd,
          purpose: String(o.purpose ?? ""),
          jurisdiction: String(o.jurisdiction ?? ""),
          category: o.category,
          quality: o.quality,
          registry: { active: reg.active, status: reg.status, denyReason: reg.denyReason },
          cardBound,
        });
      }
      discovery.push({
        vendor: id,
        address: addr,
        registryStatus: reg.status,
        denyReason: reg.denyReason,
        active: reg.active,
        registryCardUrlMatches: reg.agentCardUrl === url,
        cardBound,
        offers: n,
      });
    }
    f.go(
      "DISCOVERED",
      T(
        `Discovered ${discovery.length} vendor agent(s) from the HSK registry; ${offers.length} offer(s) over A2A`,
        `HSK 레지스트리에서 판매 에이전트 ${discovery.length}곳 탐색, A2A 제안 ${offers.length}건`,
      ),
      { proof: { kind: "a2a-message" }, data: { discovery, offers } },
    );

    // 3 - deterministic evaluation (advisory); an optional LLM may only reword the rationale.
    // Weights come only from PRIORITY_WEIGHTS via the objective entry point (never from a client); the mandate,
    // budget ceiling and every later deterministic control are unchanged by them.
    const evaluation = evaluateSuppliers(offers, request, mandate.authority, request.weights);
    const defaultWeightsPick = request.weights
      ? (evaluateSuppliers(offers, request, mandate.authority).orderedIds[0] ?? null)
      : undefined;
    const worded = await wordRationale(llm, "rank", evaluation.candidates, evaluation.rationale);
    const fault = request.faultInjection?.advisorSelects;
    const chosenId = fault ?? evaluation.orderedIds[0] ?? null;
    const record: AutonomyRecord = {
      engine: evaluation.engine,
      negotiationStrategy: NEGOTIATION_STRATEGY,
      llm: { provider: rt.env.LLM_PROVIDER, wordingSource: worded.source },
      discovery: { registryAgents: registryAgents.length, vendors: discovery },
      evaluation,
      decision: {
        offerId: chosenId,
        source: fault ? "fault-injection" : "advisor",
        rationale: fault
          ? {
              en: `FAULT INJECTION (labelled demo): the advisory choice was replaced by ${fault}. Deterministic controls decide.`,
              ko: `오류 주입(데모 표시): 참고용 선택이 ${fault}(으)로 대체됨. 결정적 통제가 판단합니다.`,
            }
          : worded.text,
      },
      negotiation: [],
      agreedUsd: null,
      listUsd: null,
      ...(request.objective ? { objective: request.objective } : {}),
      ...(defaultWeightsPick !== undefined ? { defaultWeightsPick } : {}),
    };
    f.data.autonomy = record;
    const chosen = offers.find((o) => o.id === chosenId);
    if (!chosen) {
      await this.refuse(f, "MANDATE_EXCEEDED", evaluation.rationale.en, false, { autonomy: record });
      return null;
    }
    const vendorId = chosen.id.split(":")[0] as AgentId;
    record.listUsd = chosen.listUsd;

    // 3b - bounded negotiation over A2A (skipped for a fault-injected choice: it is bought at list price).
    let agreed: string | null = null;
    if (!fault) {
      const url = agentUrl(rt.baseUrl, vendorId);
      let bid = openingBid(chosen.listUsd, evaluation.ceilingUsd);
      for (let round = 1; round <= 2 && bid && !agreed; round++) {
        const r = await rt.a2a.send(url, {
          metadata: { "travelpass.negotiate": { sku: chosen.sku, proposedUsd: bid, payerFlowId: f.id } },
        });
        const reply = r.metadata["travelpass.negotiation"] as { decision?: unknown; usd?: unknown } | undefined;
        const usd = typeof reply?.usd === "string" ? reply.usd : null;
        record.negotiation.push({ round, bidUsd: bid, reply: String(reply?.decision ?? r.state), usd });
        if (reply?.decision === "accept" && usd === bid) agreed = bid;
        else if (usd && acceptableCounter(usd, chosen.listUsd, evaluation.ceilingUsd)) bid = usd;
        else bid = null;
      }
    }
    record.agreedUsd = agreed;
    const best: OfferIn = { ...chosen, usd: agreed ?? chosen.listUsd };
    f.data.selected = { vendor: vendorId, sku: best.sku, label: best.label, usd: best.usd, purpose: best.purpose };
    f.go(
      "OFFER_SELECTED",
      T(
        `Agent proposed ${best.vendorName} - ${best.usd} USD${agreed && agreed !== chosen.listUsd ? ` (negotiated from ${chosen.listUsd})` : ""}`,
        `에이전트 제안: ${best.vendorName} - ${best.usd} USD`,
      ),
      {
        actor: "AI",
        detail: record.decision.rationale.en,
        proof: { kind: "ai-rationale" },
        data: { autonomy: record, source: worded.source },
      },
    );
    return { best, vendorId };
  }

  private shown(
    f: Flow,
    p: PreparedPayment,
    vbs: VbsResult[],
    originatorVerdict: string,
    beneficiaryVerdict: string,
    cleared: boolean,
  ): Approval["shown"] {
    const rt = this.rt;
    const sel = f.data.selected as NonNullable<FlowData["selected"]>;
    const benefInst = INSTITUTIONS[AGENTS[sel.vendor].institutionId];
    const t = rt.settlement.token;
    const krw = krwIndicative(parseUsd(sel.usd), rt.env.FX_USD_KRW_FALLBACK);
    return {
      payTo: p.payTo,
      payer: p.payer,
      tokenTotalRaw: p.tokenTotalRaw,
      tokenAmountHuman: formatTokenRaw(p.tokenTotalRaw, t.decimals, t.symbol),
      network: `${chainInfo(rt.settlement.chainId).label} (${rt.settlement.chainId})`,
      merchantName: rt.merchantName,
      usd: formatUsd(parseUsd(sel.usd)),
      ...(krw ? { krwIndicative: `${krw} (indicative)` } : {}),
      quoteExpiresAt: p.quoteExpiresAt.toISOString(),
      paymentBinding: f.data.authorization?.binding,
      checks: [
        { label: "Mandate valid - signed by the principal (Mirae Robotics, fictional)", ok: true },
        { label: "Travel Rule exchanged (IVMS101 + KR profile + mandate, encrypted)", ok: true },
        { label: `Screened by ${benefInst.name} - ${beneficiaryVerdict}`, ok: beneficiaryVerdict === "APPROVE" },
        {
          label: `Screened by Hangang Custody (fictional) - ${originatorVerdict}`,
          ok: originatorVerdict === "APPROVE",
        },
        { label: "Pre-cleared on HSK Chain", ok: cleared },
        ...vbs.map((r) => ({ label: `${r.id} ${r.label}`, ok: r.ok })),
      ],
    };
  }

  private async approve(f: Flow, kind: ApprovalKind, shown: Approval["shown"]): Promise<Approval> {
    const p = this.rt.approvals.request(f.id, f.snap.state, kind, shown);
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (shown.quoteExpiresAt) {
      const ms = Date.parse(shown.quoteExpiresAt) - this.rt.now().getTime();
      const pending = this.rt.store.approvals({ flowId: f.id, status: "pending" }).at(-1);
      if (pending) {
        timer = setTimeout(
          () => {
            try {
              this.rt.approvals.decide(pending.id, "expired", "system (quote expired)");
            } catch {
              /* already decided */
            }
          },
          Math.max(0, Math.min(ms, 2 ** 31 - 1)),
        );
      }
    }
    const a = await p;
    if (timer) clearTimeout(timer);
    if (a.status === "approved" && canonicalHash(a.shown) !== canonicalHash(shown))
      throw new AuthorizationError(
        "TRAVEL_RULE_INVALID",
        "approval no longer describes the exact displayed transaction",
      );
    if (a.status === "approved" || a.status === "declined") {
      f.data.approvals.push({
        approvalId: a.id,
        kind,
        decidedAt: a.decidedAt ?? this.rt.now().toISOString(),
        decision: a.status,
        shown: {
          payTo: shown.payTo,
          payer: shown.payer,
          tokenTotalRaw: shown.tokenTotalRaw,
          ...(shown.paymentBinding ? { paymentBinding: shown.paymentBinding } : {}),
        },
      });
      f.persist();
    }
    f.emit(T(`Approval ${a.status} (${kind})`, `승인 ${a.status} (${kind})`), {
      actor: "principal",
      proof: { kind: "approval" },
      data: { approvalId: a.id, status: a.status, by: a.decidedBy ?? null },
    });
    return a;
  }
}

import { verifyDelivery } from "./delivery";
