import { type Address, type Hex, hashTypedData, type LocalAccount, recoverTypedDataAddress } from "viem";
import { z } from "zod";
import { parseUsd } from "./money";
import { addressSchema, hex32, isoString, sameAddress, signatureSchema, usdString } from "./util";

/** SDD §6.4 - the principal-signed mandate that travels inside the Travel Rule envelope (KYA extension). */
export const AgentAuthoritySchema = z.object({
  v: z.literal(1),
  mandateId: z.string().min(1),
  principalRef: hex32,
  principalSigner: addressSchema,
  agent: addressSchema,
  purposes: z.array(z.string().min(1)).min(1),
  maxPerPaymentUsd: usdString,
  dailyBudgetUsd: usdString,
  assets: z.array(z.object({ chainId: z.number().int().positive(), token: addressSchema })).min(1),
  allowedJurisdictions: z.array(z.string().length(2)).min(1),
  humanPresence: z.enum(["required", "not-required"]),
  validFrom: isoString,
  expiresAt: isoString,
  /**
   * F5: the principal commits that every payment under this mandate needs the owner's pre-sign approval from this
   * address (isolated payer signer). It is signed (a distinct EIP-712 `AgentAuthority` type with the extra field) and,
   * through `authorityHash`, committed by both clearance signatures, both payment consents and the ledger attestation,
   * so a proof bundle cannot drop or swap the approval undetected. Absent on mandates without that commitment.
   */
  ownerApprover: addressSchema.optional(),
});
export type AgentAuthority = z.infer<typeof AgentAuthoritySchema>;

export const SignedAgentAuthoritySchema = z.object({ authority: AgentAuthoritySchema, signature: signatureSchema });
export type SignedAgentAuthority = z.infer<typeof SignedAgentAuthoritySchema>;

/**
 * The exact payment a principal lifts the per-payment limit for (F2). Signed by the mandate's principal signer with
 * EIP-712, so a coordinator cannot fabricate or widen it: it binds the mandate (its EIP-712 hash), the clearance record,
 * the elevated limit, payer, payee, token, settlement chain, an expiry and a single-use nonce.
 */
export const StepUpApprovalSchema = z
  .object({
    mandateHash: hex32,
    recordId: hex32,
    amountUsd6: z.string().regex(/^[1-9]\d*$/),
    payer: addressSchema,
    payee: addressSchema,
    token: addressSchema,
    settlementChainId: z.number().int().positive(),
    expiresAt: z.string().regex(/^\d+$/),
    nonce: hex32,
  })
  .strict();
export type StepUpApproval = z.infer<typeof StepUpApprovalSchema>;
export const SignedStepUpApprovalSchema = z
  .object({ approval: StepUpApprovalSchema, signature: signatureSchema })
  .strict();
export type SignedStepUpApproval = z.infer<typeof SignedStepUpApprovalSchema>;

/**
 * The historical step-up record (S5) as committed before principal signatures existed. Proof bundles v2-v4 keep
 * this exact (non-strict) shape so they verify exactly as before.
 */
export const LegacyStepUpSchema = z.object({
  approvalId: z.string(),
  amountUsd: usdString,
  decidedAt: isoString,
  decidedBy: z.string(),
});
/** A one-time step-up approval (S5), folded into `authorityHash`. New step-ups carry the principal's signature. */
export const StepUpSchema = LegacyStepUpSchema.extend({ principalApproval: SignedStepUpApprovalSchema.optional() });
export type StepUp = z.infer<typeof StepUpSchema>;
/** A step-up whose principal signature is present (proof bundle v5). */
export const SignedStepUpSchema = LegacyStepUpSchema.extend({ principalApproval: SignedStepUpApprovalSchema }).strict();

export const AUTHORITY_DOMAIN = { name: "TravelPass AgentAuthority", version: "1" } as const;

export const AUTHORITY_TYPES = {
  Asset: [
    { name: "chainId", type: "uint256" },
    { name: "token", type: "address" },
  ],
  AgentAuthority: [
    { name: "v", type: "uint8" },
    { name: "mandateId", type: "string" },
    { name: "principalRef", type: "bytes32" },
    { name: "principalSigner", type: "address" },
    { name: "agent", type: "address" },
    { name: "purposes", type: "string[]" },
    { name: "maxPerPaymentUsd", type: "string" },
    { name: "dailyBudgetUsd", type: "string" },
    { name: "assets", type: "Asset[]" },
    { name: "allowedJurisdictions", type: "string[]" },
    { name: "humanPresence", type: "string" },
    { name: "validFrom", type: "string" },
    { name: "expiresAt", type: "string" },
  ],
} as const;

/** Mandate type that commits to an owner pre-sign approver (F5). Its type hash differs, so neither form passes as the other. */
export const AUTHORITY_TYPES_WITH_OWNER_APPROVER = {
  Asset: AUTHORITY_TYPES.Asset,
  AgentAuthority: [...AUTHORITY_TYPES.AgentAuthority, { name: "ownerApprover", type: "address" }],
} as const;

export function authorityTypedData(a: AgentAuthority) {
  return {
    domain: AUTHORITY_DOMAIN,
    types: a.ownerApprover === undefined ? AUTHORITY_TYPES : AUTHORITY_TYPES_WITH_OWNER_APPROVER,
    primaryType: "AgentAuthority" as const,
    message: {
      ...a,
      assets: a.assets.map((x) => ({ chainId: BigInt(x.chainId), token: x.token })),
    },
  };
}

export function hashAuthority(a: AgentAuthority): Hex {
  return hashTypedData(authorityTypedData(AgentAuthoritySchema.parse(a)));
}

export async function signAuthority(account: LocalAccount, a: AgentAuthority): Promise<SignedAgentAuthority> {
  const authority = AgentAuthoritySchema.parse(a);
  if (!sameAddress(account.address, authority.principalSigner)) {
    throw new Error("Only the principal signer may sign the mandate");
  }
  const signature = await account.signTypedData(authorityTypedData(authority));
  return { authority, signature };
}

export async function recoverAuthoritySigner(s: SignedAgentAuthority): Promise<Address> {
  return recoverTypedDataAddress({ ...authorityTypedData(s.authority), signature: s.signature });
}

export const STEP_UP_DOMAIN = { name: "TravelPass StepUpApproval", version: "1" } as const;
export const STEP_UP_TYPES = {
  StepUpApproval: [
    { name: "mandateHash", type: "bytes32" },
    { name: "recordId", type: "bytes32" },
    { name: "amountUsd6", type: "uint256" },
    { name: "payer", type: "address" },
    { name: "payee", type: "address" },
    { name: "token", type: "address" },
    { name: "settlementChainId", type: "uint256" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;
/** Default validity of a principal step-up signature: it covers clearance, consent and signing of one payment. */
export const STEP_UP_TTL_SECONDS = 3600;

export function stepUpTypedData(a: StepUpApproval) {
  const p = StepUpApprovalSchema.parse(a);
  return {
    domain: STEP_UP_DOMAIN,
    types: STEP_UP_TYPES,
    primaryType: "StepUpApproval" as const,
    message: {
      ...p,
      amountUsd6: BigInt(p.amountUsd6),
      settlementChainId: BigInt(p.settlementChainId),
      expiresAt: BigInt(p.expiresAt),
    },
  };
}
/** Digest of the signed step-up; nonce stores record it so one nonce can never authorize a different approval. */
export const stepUpApprovalDigest = (a: StepUpApproval): Hex => hashTypedData(stepUpTypedData(a));

export async function signStepUpApproval(
  account: LocalAccount,
  mandate: SignedAgentAuthority,
  a: StepUpApproval,
): Promise<SignedStepUpApproval> {
  if (!sameAddress(account.address, mandate.authority.principalSigner))
    throw new Error("Only the mandate's principal signer may sign a step-up");
  const approval = StepUpApprovalSchema.parse(a);
  return { approval, signature: await account.signTypedData(stepUpTypedData(approval)) };
}

/** The exact payment a step-up must cover. `now` omitted: historical verification without a freshness claim. */
export type StepUpBinding = {
  recordId: Hex;
  payer: Address;
  payee: Address;
  token: Address;
  settlementChainId: number;
  amountUsd6: bigint;
  now?: Date;
};
export type StepUpCheck =
  | { ok: true; digest: Hex; nonce: Hex; limitUsd6: bigint }
  | { ok: false; code: "AUTHORITY_INVALID" | "MANDATE_EXCEEDED"; detail: string };

/**
 * Authenticates a step-up: the principal's signature over the exact payment binding. Stateless; callers that accept
 * it for spending (institutions, payer signer) also record the nonce so it can never be reused for another approval.
 */
export async function verifyStepUp(
  mandate: SignedAgentAuthority,
  stepUp: StepUp | null | undefined,
  b: StepUpBinding,
): Promise<StepUpCheck> {
  const bad = (detail: string): StepUpCheck => ({ ok: false, code: "AUTHORITY_INVALID", detail });
  if (!stepUp) return bad("no step-up");
  const parsedStep = StepUpSchema.safeParse(stepUp);
  if (!parsedStep.success || !parsedStep.data.principalApproval)
    return bad("step-up is not signed by the principal (unauthenticated step-up refused)");
  const parsedMandate = SignedAgentAuthoritySchema.safeParse(mandate);
  if (!parsedMandate.success) return bad("mandate is malformed");
  const { approval, signature } = parsedStep.data.principalApproval;
  let signer: Address;
  try {
    signer = await recoverTypedDataAddress({ ...stepUpTypedData(approval), signature });
  } catch {
    return bad("step-up signature cannot be recovered");
  }
  if (!sameAddress(signer, parsedMandate.data.authority.principalSigner))
    return bad("step-up is not signed by the mandate's principal");
  if (approval.mandateHash !== hashAuthority(parsedMandate.data.authority))
    return bad("step-up was signed for a different mandate");
  const limit = BigInt(approval.amountUsd6);
  if (parseUsd(parsedStep.data.amountUsd) !== limit)
    return bad("recorded step-up amount differs from the signed limit");
  if (
    approval.recordId.toLowerCase() !== b.recordId.toLowerCase() ||
    !sameAddress(approval.payer, b.payer) ||
    !sameAddress(approval.payee, b.payee) ||
    !sameAddress(approval.token, b.token) ||
    approval.settlementChainId !== b.settlementChainId
  )
    return bad("step-up was signed for a different payment (record, payer, payee, token or chain)");
  if (b.now) {
    const t = b.now.getTime();
    if (!Number.isFinite(t) || BigInt(approval.expiresAt) <= BigInt(Math.floor(t / 1000)))
      return bad("step-up approval has expired");
  }
  if (limit < b.amountUsd6)
    return { ok: false, code: "MANDATE_EXCEEDED", detail: "amount is above the principal-signed step-up limit" };
  return { ok: true, digest: stepUpApprovalDigest(approval), nonce: approval.nonce, limitUsd6: limit };
}

export type AuthorityContext = {
  originatorAgent: Address;
  purpose: string;
  amountUsd6: bigint;
  asset: { chainId: number; token: Address };
  counterpartyJurisdictions: string[];
  now: Date;
  spentTodayUsd6?: bigint;
  stepUp?: StepUp | null;
  /** Clearance record and payee a step-up must be bound to; required whenever a step-up is presented. */
  recordId?: Hex;
  beneficiaryAgent?: Address;
};

export type AuthorityCheck =
  | { ok: true; detail: string }
  | { ok: false; code: "AUTHORITY_INVALID" | "MANDATE_EXCEEDED"; detail: string };

/**
 * Beneficiary-side (and originator self-) verification of a mandate (SDD §6.4). The registry
 * revocation check (isAgentActive) is a separate screening check.
 */
export async function checkAuthority(s: SignedAgentAuthority, ctx: AuthorityContext): Promise<AuthorityCheck> {
  const parsed = SignedAgentAuthoritySchema.safeParse(s);
  if (!parsed.success) return { ok: false, code: "AUTHORITY_INVALID", detail: "mandate is malformed" };
  const a = parsed.data.authority;
  let signer: Address;
  try {
    signer = await recoverAuthoritySigner(parsed.data);
  } catch {
    return { ok: false, code: "AUTHORITY_INVALID", detail: "mandate signature cannot be recovered" };
  }
  if (!sameAddress(signer, a.principalSigner)) {
    return { ok: false, code: "AUTHORITY_INVALID", detail: "mandate signature does not recover to the principal" };
  }
  if (!sameAddress(a.agent, ctx.originatorAgent)) {
    return { ok: false, code: "AUTHORITY_INVALID", detail: "mandate was issued to a different agent" };
  }
  const t = ctx.now.getTime();
  if (!Number.isFinite(t)) return { ok: false, code: "AUTHORITY_INVALID", detail: "authorization clock is invalid" };
  if (ctx.amountUsd6 <= 0n || (ctx.spentTodayUsd6 ?? 0n) < 0n) {
    return { ok: false, code: "AUTHORITY_INVALID", detail: "authorization amount or budget is invalid" };
  }
  if (t < Date.parse(a.validFrom)) return { ok: false, code: "AUTHORITY_INVALID", detail: "mandate is not yet valid" };
  if (t >= Date.parse(a.expiresAt)) return { ok: false, code: "AUTHORITY_INVALID", detail: "mandate has expired" };
  if (!a.purposes.includes(ctx.purpose)) {
    return { ok: false, code: "MANDATE_EXCEEDED", detail: `purpose "${ctx.purpose}" is not in the mandate` };
  }
  if (!a.assets.some((x) => x.chainId === ctx.asset.chainId && sameAddress(x.token, ctx.asset.token))) {
    return { ok: false, code: "MANDATE_EXCEEDED", detail: "settlement asset is not in the mandate" };
  }
  const blocked = ctx.counterpartyJurisdictions.filter((j) => !a.allowedJurisdictions.includes(j));
  if (blocked.length) {
    return { ok: false, code: "MANDATE_EXCEEDED", detail: `jurisdiction ${blocked.join(", ")} is not in the mandate` };
  }
  const max = parseUsd(a.maxPerPaymentUsd);
  if (ctx.stepUp) {
    // Any presented step-up must be the principal's signature over this exact payment (F2).
    if (!ctx.recordId || !ctx.beneficiaryAgent)
      return { ok: false, code: "AUTHORITY_INVALID", detail: "step-up cannot be verified without the payment binding" };
    const step = await verifyStepUp(parsed.data, ctx.stepUp, {
      recordId: ctx.recordId,
      payer: ctx.originatorAgent,
      payee: ctx.beneficiaryAgent,
      token: ctx.asset.token,
      settlementChainId: ctx.asset.chainId,
      amountUsd6: ctx.amountUsd6,
      now: ctx.now,
    });
    if (!step.ok) return step;
  } else if (ctx.amountUsd6 > max) {
    return { ok: false, code: "MANDATE_EXCEEDED", detail: "amount is above the per-payment limit without a step-up" };
  }
  if ((ctx.spentTodayUsd6 ?? 0n) + ctx.amountUsd6 > parseUsd(a.dailyBudgetUsd)) {
    return { ok: false, code: "MANDATE_EXCEEDED", detail: "daily budget would be exceeded" };
  }
  return {
    ok: true,
    detail:
      ctx.amountUsd6 > max ? "mandate valid with principal-signed step-up" : "mandate valid; signed by the principal",
  };
}
