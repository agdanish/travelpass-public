import { concat, type Hex, keccak256, stringToBytes } from "viem";
import type { SignedAgentAuthority, StepUp } from "./authority";
import { canonicalHash } from "./canonical";
import type { Envelope } from "./envelope";

/** SDD §4.4 / §6.5 commitments. */
export const recordIdFor = (flowId: string): Hex => keccak256(stringToBytes(`travelpass:record:${flowId}`));

export const paymentRefFor = (paymentRequestId: string): Hex => keccak256(stringToBytes(paymentRequestId));

export const travelRuleHash = (originatorEnvelope: Envelope, beneficiaryEnvelope: Envelope): Hex =>
  keccak256(concat([canonicalHash(originatorEnvelope), canonicalHash(beneficiaryEnvelope)]));

/** originatorScreening = originator institution's report on the beneficiary; and vice versa. */
export const screeningHash = (originatorScreening: unknown, beneficiaryScreening: unknown): Hex =>
  keccak256(concat([canonicalHash(originatorScreening), canonicalHash(beneficiaryScreening)]));

export const authorityHash = (signed: SignedAgentAuthority, stepUp: StepUp | null): Hex =>
  canonicalHash({ authority: signed.authority, signature: signed.signature, stepUp: stepUp ?? null });

export type ApprovalCommitment = {
  approvalId: string;
  kind: "step-up" | "pre-sign" | "pre-submit";
  decidedAt: string;
  decision: "approved" | "declined";
  shown: { payTo: string; payer: string; tokenTotalRaw: string; paymentBinding?: string };
};

export const approvalsHash = (approvals: ApprovalCommitment[]): Hex => canonicalHash(approvals);
