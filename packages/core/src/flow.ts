import type { StepUpApproval } from "./authority";
import type { ReasonCode } from "./reasons";

/** SDD §6.8 - explicit transition table; illegal transitions throw. */
export const FLOW_STATES = [
  "CREATED",
  "DISCOVERED",
  "OFFER_SELECTED",
  "AWAITING_STEP_UP",
  "TERMS_RECEIVED",
  "TERMS_VERIFIED",
  "TR_REQUESTED",
  "TR_RESPONDED",
  "SCREENED",
  "PRECLEARED",
  "PAYMENT_PREPARED",
  "AWAITING_SIGN_APPROVAL",
  "SIGNED",
  "AWAITING_SUBMIT_APPROVAL",
  "SUBMITTING",
  "SUBMITTED",
  "CONFIRMING",
  "PENDING_CONFIRMATION",
  "PAYMENT_CONFIRMED",
  "SETTLED",
  "DELIVERED",
  "DONE",
  "REFUSED",
  "VOIDED",
  "FAILED",
] as const;
export type FlowState = (typeof FLOW_STATES)[number];

export const TERMINAL_STATES: readonly FlowState[] = ["DONE", "REFUSED", "VOIDED", "FAILED"];

const PRE_PAYMENT: readonly FlowState[] = [
  "CREATED",
  "DISCOVERED",
  "OFFER_SELECTED",
  "AWAITING_STEP_UP",
  "TERMS_RECEIVED",
  "TERMS_VERIFIED",
  "TR_REQUESTED",
  "TR_RESPONDED",
  "SCREENED",
  "PRECLEARED",
  "PAYMENT_PREPARED",
  "AWAITING_SIGN_APPROVAL",
  "SIGNED",
  "AWAITING_SUBMIT_APPROVAL",
];

/** States after pre-clearance but before submission: an anchored record can be voided. */
const VOIDABLE: readonly FlowState[] = [
  "PRECLEARED",
  "PAYMENT_PREPARED",
  "AWAITING_SIGN_APPROVAL",
  "SIGNED",
  "AWAITING_SUBMIT_APPROVAL",
];

const FORWARD: Partial<Record<FlowState, readonly FlowState[]>> = {
  CREATED: ["DISCOVERED"],
  DISCOVERED: ["OFFER_SELECTED"],
  OFFER_SELECTED: ["AWAITING_STEP_UP", "TERMS_RECEIVED"],
  AWAITING_STEP_UP: ["TERMS_RECEIVED"],
  TERMS_RECEIVED: ["TERMS_VERIFIED"],
  TERMS_VERIFIED: ["TR_REQUESTED"],
  TR_REQUESTED: ["TR_RESPONDED"],
  TR_RESPONDED: ["SCREENED"],
  SCREENED: ["PRECLEARED"],
  PRECLEARED: ["PAYMENT_PREPARED"],
  PAYMENT_PREPARED: ["AWAITING_SIGN_APPROVAL", "PAYMENT_PREPARED"],
  // re-prepare after quote expiry / HSP error 30043 - never reuse a signature
  AWAITING_SIGN_APPROVAL: ["SIGNED", "PAYMENT_PREPARED"],
  SIGNED: ["AWAITING_SUBMIT_APPROVAL", "PAYMENT_PREPARED"],
  AWAITING_SUBMIT_APPROVAL: ["SUBMITTING", "PAYMENT_PREPARED"],
  SUBMITTING: ["SUBMITTED"],
  SUBMITTED: ["CONFIRMING", "PAYMENT_CONFIRMED"],
  CONFIRMING: ["PENDING_CONFIRMATION", "PAYMENT_CONFIRMED"],
  PENDING_CONFIRMATION: ["PAYMENT_CONFIRMED"],
  PAYMENT_CONFIRMED: ["SETTLED"],
  SETTLED: ["DELIVERED"],
  DELIVERED: ["DONE"],
};

export class IllegalTransitionError extends Error {
  override name = "IllegalTransitionError";
  constructor(
    readonly from: FlowState,
    readonly to: FlowState,
  ) {
    super(`Illegal flow transition ${from} → ${to}`);
  }
}

export function canTransition(from: FlowState, to: FlowState): boolean {
  if (TERMINAL_STATES.includes(from)) return false;
  if (to === "FAILED") return true;
  if (to === "REFUSED") return PRE_PAYMENT.includes(from);
  if (to === "VOIDED") return VOIDABLE.includes(from);
  return FORWARD[from]?.includes(to) ?? false;
}

export type FlowSnapshot = {
  state: FlowState;
  reason?: ReasonCode | string;
  history: { state: FlowState; at: string }[];
};

/** Pure reducer: returns the next snapshot or throws IllegalTransitionError. */
export function transition(
  flow: FlowSnapshot,
  to: FlowState,
  opts: { at?: Date; reason?: ReasonCode | string } = {},
): FlowSnapshot {
  if (!canTransition(flow.state, to)) throw new IllegalTransitionError(flow.state, to);
  const at = (opts.at ?? new Date()).toISOString();
  const next: FlowSnapshot = { state: to, history: [...flow.history, { state: to, at }] };
  if (opts.reason !== undefined) next.reason = opts.reason;
  return next;
}

export const isTerminal = (s: FlowState) => TERMINAL_STATES.includes(s);

// ---------------------------------------------------------------- events & approvals (SDD §9.2, §6.9)

export type Actor =
  | "procurement"
  | "kowloon"
  | "shadow"
  | "busan"
  | "HANGANG-KR"
  | "HARBOUR-HK"
  | "HSP"
  | "HSK"
  | "principal"
  | "regulator"
  /** The orchestrating coordinator: a cancellation it reports is never attributed to an institution (F8). */
  | "coordinator"
  | "AI"
  | "system";

export type ProofKind = "hsk-tx" | "settlement-tx" | "hsp-payment" | "a2a-message" | "approval" | "ai-rationale";

export type FlowEvent = {
  flowId: string;
  seq: number;
  at: string;
  state: FlowState;
  actor: Actor;
  title: { en: string; ko: string };
  detail?: string;
  proof?: {
    kind: ProofKind;
    chainId?: number;
    txHash?: `0x${string}`;
    url?: string;
    paymentRequestId?: string;
    flowIdHsp?: string;
  };
  data?: Record<string, unknown>;
};

export type ApprovalKind = "step-up" | "pre-sign" | "pre-submit";
export type ApprovalStatus = "pending" | "approved" | "declined" | "expired";

export type Approval = {
  id: string;
  flowId: string;
  kind: ApprovalKind;
  shown: {
    payTo: string;
    payer: string;
    tokenTotalRaw: string;
    tokenAmountHuman: string;
    network: string;
    merchantName: string;
    usd: string;
    krwIndicative?: string;
    checks: { label: string; ok: boolean }[];
    quoteExpiresAt?: string;
    paymentBinding?: string;
    /** Step-up only: the exact EIP-712 approval the principal signs to lift the per-payment limit (F2). */
    stepUpApproval?: StepUpApproval;
  };
  status: ApprovalStatus;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  /** Step-up only: the principal's EIP-712 signature over `shown.stepUpApproval`, supplied by principal tooling. */
  principalSignature?: string;
};
