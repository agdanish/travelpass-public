import { findPinnedToken } from "@travelpass/config/addresses";
import { hashTypedData } from "viem";
import { z } from "zod";
import {
  AttestationJsonSchema,
  attestationDigest,
  attestationFromJson,
  recoverAttestationSigner,
  recoverSettlementSigner,
} from "./attestation";
import {
  LegacyStepUpSchema,
  recoverAuthoritySigner,
  SignedAgentAuthoritySchema,
  SignedStepUpSchema,
  verifyStepUp,
} from "./authority";
import { canonicalHash } from "./canonical";
import {
  AuthorityScopeSchema,
  authorityScopeHash,
  recoverPaymentConsentSigner,
  SignedPaymentConsentSchema,
} from "./consent";
import { authorityHash } from "./hashes";
import { parseUsd } from "./money";
import { recoverOwnerApprovalSigner, SignedOwnerApprovalSchema } from "./owner-approval";
import { validEip3009SigningSchema } from "./policy";
import { addressSchema, hex32, sameAddress, signatureSchema } from "./util";

/** No wallet payment signature, opaque HSP mandate, identity plaintext or encrypted identity is exported. */
export const PreparationProofSchema = z.object({
  eip712: z.object({
    domain: z.record(z.string(), z.unknown()),
    types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
    primaryType: z.string(),
    message: z.record(z.string(), z.unknown()),
  }),
  quoteExpiresAt: z.iso.datetime(),
  tokenTotalRaw: z.string().regex(/^\d+$/),
  payTo: addressSchema,
  payer: addressSchema,
  cartHash: z.string().min(1),
  paymentPayloadHash: hex32,
  paymentMandateContentsHash: hex32,
});
export type PreparationProof = z.infer<typeof PreparationProofSchema>;
const ProofBundleCommonSchema = z
  .object({
    mode: z.enum(["sandbox", "HSP QA"]),
    generatedAt: z.iso.datetime(),
    ledger: z.object({
      chainId: z.number().int().positive(),
      registry: addressSchema,
      address: addressSchema,
      observedBlock: z.string().regex(/^\d+$/),
    }),
    authority: SignedAgentAuthoritySchema,
    stepUp: LegacyStepUpSchema.nullable(),
    attestation: AttestationJsonSchema,
    originatorSignature: signatureSchema,
    beneficiarySignature: signatureSchema,
    institutions: z
      .array(z.object({ id: hex32, signer: addressSchema }))
      .min(1)
      .max(2),
    preparation: PreparationProofSchema,
    consents: z.array(SignedPaymentConsentSchema).min(1).max(2),
    settlement: z.object({ chainId: z.number().int().positive(), txHash: hex32 }),
    /** Owner's EIP-712 pre-sign approval consumed by the isolated payer signer (absent in single-process mode). */
    ownerApproval: SignedOwnerApprovalSchema.optional(),
  })
  .strict();
const ProofBundleV2BodySchema = ProofBundleCommonSchema.extend({ v: z.literal(2) }).strict();
const ProofBundleV3BodySchema = ProofBundleCommonSchema.extend({
  v: z.literal(3),
  authorityScope: AuthorityScopeSchema,
}).strict();
/**
 * The receiving institution's EIP-712 settlement countersignature that ComplianceLedger.settle() verified (T53).
 * Record, tx hash, raw amount, chain and asset are taken from the rest of the bundle, so they cannot diverge.
 */
export const SettlementCountersignatureSchema = z
  .object({ authorizationNonce: hex32, approvalsHash: hex32, signature: signatureSchema })
  .strict();
const ProofBundleV4BodySchema = ProofBundleCommonSchema.extend({
  v: z.literal(4),
  authorityScope: AuthorityScopeSchema,
  settlementCountersignature: SettlementCountersignatureSchema,
}).strict();
/**
 * v5 = v4 plus a principal-signed step-up (F2): the EIP-712 StepUpApproval binding mandate, record, elevated limit,
 * payer, payee, token, chain, expiry and nonce. Emitted only for step-up payments; v2-v4 keep the legacy step-up.
 */
const ProofBundleV5BodySchema = ProofBundleV4BodySchema.extend({
  v: z.literal(5),
  stepUp: SignedStepUpSchema,
}).strict();
export const ProofBundleBodySchema = z.discriminatedUnion("v", [
  ProofBundleV2BodySchema,
  ProofBundleV3BodySchema,
  ProofBundleV4BodySchema,
  ProofBundleV5BodySchema,
]);
export const ProofBundleSchema = z.discriminatedUnion("v", [
  ProofBundleV2BodySchema.extend({ integrityHash: hex32 }).strict(),
  ProofBundleV3BodySchema.extend({ integrityHash: hex32 }).strict(),
  ProofBundleV4BodySchema.extend({ integrityHash: hex32 }).strict(),
  ProofBundleV5BodySchema.extend({ integrityHash: hex32 }).strict(),
]);
export type ProofBundle = z.infer<typeof ProofBundleSchema>;
export function sealProofBundle(body: z.infer<typeof ProofBundleBodySchema>): ProofBundle {
  const parsed = ProofBundleBodySchema.parse(body);
  return { ...parsed, integrityHash: canonicalHash(parsed) };
}
export type ProofCheck = { id: string; ok: boolean; detail: string };
/** Necessary nominal-amount checks only: recorded step-up is not independently authenticated here. */
export function nominalAuthorityLimitCheck(
  nominalUsd6: bigint,
  authority: { maxPerPaymentUsd: string; dailyBudgetUsd: string },
  stepUp: { amountUsd: string } | null,
): boolean {
  return (
    nominalUsd6 <= parseUsd(authority.dailyBudgetUsd) &&
    (nominalUsd6 <= parseUsd(authority.maxPerPaymentUsd) ||
      (stepUp !== null && nominalUsd6 <= parseUsd(stepUp.amountUsd)))
  );
}

/** Necessary single-debit cap only, under the pinned USD-stablecoin face-value convention.
 * Null means asset denomination is unknown; this never proves prior spend or fee completeness. */
export function singleDebitBudgetCheck(input: {
  chainId: number;
  asset: string;
  tokenTotalRaw: string;
  nominalUsd6: bigint;
  dailyBudgetUsd: string;
}): boolean | null {
  const token = findPinnedToken(input.chainId, input.asset);
  if (!token?.settlement || !["USDC", "USDT"].includes(token.symbol)) return null;
  const scale = 10n ** BigInt(token.decimals);
  const rawUsd6 = (BigInt(input.tokenTotalRaw) * 1_000_000n + scale - 1n) / scale;
  const debit = rawUsd6 > input.nominalUsd6 ? rawUsd6 : input.nominalUsd6;
  return debit <= parseUsd(input.dailyBudgetUsd);
}
export type ProofLimitation = { id: string; status: "unavailable"; detail: string };
/** Bundles before v4 predate the receiving institution's settlement countersignature (T53). */
const LEGACY_SETTLEMENT_LIMITATION: ProofLimitation = {
  id: "settlement-countersignature",
  status: "unavailable",
  detail:
    "This bundle predates the receiving institution's settlement countersignature; the ledger settlement is the originating institution's assertion, corroborated only by the settlement receipt.",
};
/** Historical v2 files are kept verifiable; unknown fields are ignored and disclosed rather than failing them. */
const UNSIGNED_CONTENT_LIMITATION: ProofLimitation = {
  id: "unsigned-content",
  status: "unavailable",
  detail: "This file contains fields outside the verified schema; they were ignored and are not evidence.",
};
/** Version 2 does not carry signed, independently verifiable evidence for these assertions. */
export const V2_AUTHORITY_LIMITATIONS: readonly ProofLimitation[] = [
  {
    id: "authority-purpose-jurisdiction",
    status: "unavailable",
    detail: "The payment purpose and counterparty jurisdiction are not independently bound in this bundle.",
  },
  {
    id: "authority-budget",
    status: "unavailable",
    detail: "The cumulative daily spend and fee-inclusive budget compliance cannot be independently established.",
  },
  {
    id: "step-up-authorization",
    status: "unavailable",
    detail:
      "Any recorded step-up is committed by the institutions but is not independently authenticated as a principal approval.",
  },
];
const V3_OFFLINE_LIMITATIONS: readonly ProofLimitation[] = [
  {
    id: "authority-purpose-factual",
    status: "unavailable",
    detail:
      "The signed purpose is an institutional declaration, not independent evidence of the actual service purpose.",
  },
  {
    id: "authority-jurisdiction-registry",
    status: "unavailable",
    detail: "Signed jurisdiction claims have not been matched against an independently trusted historical registry.",
  },
  ...V2_AUTHORITY_LIMITATIONS.filter((x) => x.id !== "authority-purpose-jurisdiction"),
];
/**
 * F5: when no principal-signed mandate commits to an owner approver, nothing signed says whether the payment needed the
 * owner's pre-sign approval, so an omitted approval is undetectable and a carried approval's signer is unanchored.
 * Only the verifier's own anchor (`--owner-approver <address>` or `--no-owner-approval`) lifts this.
 */
export const OWNER_APPROVAL_REQUIREMENT_LIMITATION: ProofLimitation = {
  id: "owner-approval-requirement",
  status: "unavailable",
  detail:
    "No principal-signed commitment states whether this payment required the owner's pre-sign approval: an omitted approval cannot be detected and a carried approval's signer is not anchored. The RPC verifier needs --owner-approver <address> or --no-owner-approval.",
};
/**
 * Headline result. `failed`: a check failed. `partial`: every listed check passed but some trust input was not
 * independently anchored (always the case offline, and online when the owner-approval requirement is unanchored).
 * `full`: every listed check passed against the verifier's independent anchors; listed limitations still apply.
 */
export type ProofAssurance = "full" | "partial" | "failed";
/** Where the owner pre-sign approval requirement comes from (F5). Never from an address the bundle merely declares. */
export type OwnerApprovalRequirement =
  | { source: "principal-signed-mandate"; approver: `0x${string}`; present: boolean }
  | { source: "not-committed"; present: boolean };
/** Offline cryptographic consistency. Trusted registry identities and settlement receipts require independent RPC reads. */
export async function verifyProofBundle(raw: unknown): Promise<{
  ok: boolean;
  assurance: "partial" | "failed";
  scope: string;
  completeAuthorityVerification: false;
  ownerApproval?: OwnerApprovalRequirement;
  limitations: readonly ProofLimitation[];
  checks: ProofCheck[];
  bundle?: ProofBundle;
}> {
  const checks: ProofCheck[] = [];
  const add = (id: string, ok: boolean, detail: string) => checks.push({ id, ok, detail });
  let extraContent = false;
  try {
    const b = ProofBundleSchema.parse(raw);
    const { integrityHash, ...body } = b;
    add(
      "integrity",
      canonicalHash(body) === integrityHash,
      "Canonical bundle hash (integrity, not an identity trust anchor)",
    );
    // Unsigned additions anywhere in the file must not ride along as if verified (schemas drop unknown keys).
    const { integrityHash: _rawIntegrity, ...rawBody } = raw as Record<string, unknown>;
    extraContent = canonicalHash(rawBody) !== canonicalHash(body);
    if (b.v !== 2)
      add("strict-content", !extraContent, "No unsigned or unknown fields beyond the verified bundle schema");
    // Version consistency: the exporter emits v2 only for pre-scope consents; a scoped consent in a v2 bundle means
    // the authority-scope binding was stripped by a downgrade.
    add(
      "version-consistency",
      b.v === 2
        ? b.consents.every((c) => !("version" in c) || c.version !== 2)
        : b.consents.every((c) => "version" in c && c.version === 2),
      "Bundle version matches the consent format (no downgrade that hides a signed scope)",
    );
    add(
      "principal-signature",
      sameAddress(await recoverAuthoritySigner(b.authority), b.authority.authority.principalSigner),
      "Principal-signed delegated authority",
    );
    const a = attestationFromJson(b.attestation);
    const ah = authorityHash(b.authority, b.stepUp);
    add(
      "authority-binding",
      ah === a.authorityHash &&
        sameAddress(a.originatorAgent, b.authority.authority.agent) &&
        b.authority.authority.assets.some(
          (asset) => asset.chainId === Number(a.settlementChainId) && sameAddress(asset.token, a.asset),
        ),
      "Clearance commits to this authority and settlement asset",
    );
    add(
      "authority-nominal-limits",
      nominalAuthorityLimitCheck(a.amountUsd6, b.authority.authority, b.stepUp),
      "Nominal amount is within daily limit and within per-payment limit or recorded step-up; neither total debit nor step-up authenticity is established",
    );
    if (b.v === 5) {
      // Historical check (no freshness claim): the online verifier bounds the expiry by the observation block.
      const step = await verifyStepUp(b.authority, b.stepUp, {
        recordId: a.recordId,
        payer: a.originatorAgent,
        payee: a.beneficiaryAgent,
        token: a.asset,
        settlementChainId: Number(a.settlementChainId),
        amountUsd6: a.amountUsd6,
      });
      add(
        "step-up-authorization",
        step.ok,
        step.ok
          ? "Step-up is the mandate principal's EIP-712 signature over this record, payer, payee, token, chain and a limit covering the amount"
          : `Step-up is not authenticated: ${step.detail}`,
      );
    }
    if (b.v === 3 || b.v === 4 || b.v === 5) {
      const scope = b.authorityScope;
      add(
        "authority-scope",
        b.authority.authority.purposes.includes(scope.purpose) &&
          [scope.originatorJurisdiction, scope.beneficiaryJurisdiction].every((j) =>
            b.authority.authority.allowedJurisdictions.includes(j),
          ) &&
          b.consents.every((c) => "version" in c && c.version === 2 && c.scopeHash === authorityScopeHash(scope)),
        "Both institutions commit to the same purpose and jurisdictions; compare jurisdictions with the registry",
      );
    }
    const originator = b.institutions.find((i) => i.id === a.originatorInstitution);
    const beneficiary = b.institutions.find((i) => i.id === a.beneficiaryInstitution);
    const ids = [...new Set([a.originatorInstitution, a.beneficiaryInstitution])];
    add(
      "institution-identities",
      b.institutions.length === ids.length && ids.every((id) => b.institutions.filter((i) => i.id === id).length === 1),
      "One public signer per distinct institution; confirm against the registry",
    );
    add(
      "bilateral-clearance",
      !!originator &&
        !!beneficiary &&
        sameAddress(
          await recoverAttestationSigner(a, b.originatorSignature, b.ledger.chainId, b.ledger.address),
          originator.signer,
        ) &&
        sameAddress(
          await recoverAttestationSigner(a, b.beneficiarySignature, b.ledger.chainId, b.ledger.address),
          beneficiary.signer,
        ),
      "Both clearance signatures recover to the supplied institution identities",
    );
    const p = b.preparation;
    const debitBound = singleDebitBudgetCheck({
      chainId: Number(a.settlementChainId),
      asset: a.asset,
      tokenTotalRaw: p.tokenTotalRaw,
      nominalUsd6: a.amountUsd6,
      dailyBudgetUsd: b.authority.authority.dailyBudgetUsd,
    });
    if (debitBound !== null)
      add(
        "authority-single-debit-limit",
        debitBound,
        "This debit alone fits the daily cap at pinned stablecoin face value; prior spend is not established",
      );
    const digest = hashTypedData(p.eip712 as never);
    const binding = canonicalHash(p);
    const consentOk =
      b.consents.length === ids.length &&
      (
        await Promise.all(
          ids.map(async (id) => {
            const cs = b.consents.filter((c) => c.institutionId === id);
            if (cs.length !== 1) return false;
            const c = cs[0];
            const institution = b.institutions.find((i) => i.id === id);
            return (
              !!institution &&
              c.recordId === a.recordId &&
              c.preparationHash === binding &&
              c.signingDigest === digest &&
              c.authorityHash === ah &&
              c.attestationDigest === attestationDigest(a, b.ledger.chainId, b.ledger.address) &&
              sameAddress(await recoverPaymentConsentSigner(c, b.ledger.chainId, b.ledger.address), institution.signer)
            );
          }),
        )
      ).every(Boolean);
    add("exact-payment-consent", consentOk, "Each institution signed the same preparation and wallet signing digest");
    const m = p.eip712.message;
    const d = p.eip712.domain;
    add(
      "transaction-binding",
      validEip3009SigningSchema(p.eip712) &&
        sameAddress(String(m.from), a.originatorAgent) &&
        sameAddress(String(m.to), a.beneficiaryAgent) &&
        sameAddress(p.payer, a.originatorAgent) &&
        sameAddress(p.payTo, a.beneficiaryAgent) &&
        String(m.value) === p.tokenTotalRaw &&
        Number(d.chainId) === Number(a.settlementChainId) &&
        b.settlement.chainId === Number(a.settlementChainId) &&
        sameAddress(String(d.verifyingContract), a.asset),
      "Unsigned token transaction matches payer, payee, exact raw amount, chain and token",
    );
    const committedApprover = b.authority.authority.ownerApprover;
    let approvalSigner = "";
    if (b.ownerApproval) {
      const o = b.ownerApproval.approval;
      let signer = "";
      try {
        signer = await recoverOwnerApprovalSigner(b.ownerApproval, {
          settlementChainId: Number(d.chainId),
          token: String(d.verifyingContract) as `0x${string}`,
        });
      } catch {
        signer = "";
      }
      approvalSigner = signer;
      add(
        "owner-approval-binding",
        !!signer &&
          o.signingDigest === digest &&
          o.preparationHash === binding &&
          o.recordId === a.recordId &&
          sameAddress(o.payer, String(m.from)) &&
          sameAddress(o.to, String(m.to)) &&
          o.value === String(m.value),
        signer
          ? `Owner pre-sign approval binds this exact digest, preparation, record, payee and amount; signed by ${signer} (compare with the owner's published approver address)`
          : "Owner approval signature cannot be recovered",
      );
    }
    // F5: a principal-signed requirement, committed through authorityHash by both institutions and the ledger
    // attestation, cannot be stripped. It applies to every bundle version, so relabelling cannot hide it either.
    if (committedApprover)
      add(
        "owner-approval-commitment",
        !!approvalSigner && sameAddress(approvalSigner, committedApprover),
        !b.ownerApproval
          ? `The principal-signed mandate requires the owner's pre-sign approval by ${committedApprover}, but the bundle carries none`
          : approvalSigner && sameAddress(approvalSigner, committedApprover)
            ? `The principal-signed mandate requires the owner's pre-sign approval by ${committedApprover}; the approval is signed by that address`
            : `The principal-signed mandate requires the owner's pre-sign approval by ${committedApprover}; the carried approval is signed by another key`,
      );
    if (b.v === 4 || b.v === 5) {
      const c = b.settlementCountersignature;
      let signer = "";
      try {
        signer = await recoverSettlementSigner(
          {
            recordId: a.recordId,
            settlementTxHash: b.settlement.txHash,
            tokenTotalRaw: BigInt(p.tokenTotalRaw),
            authorizationNonce: c.authorizationNonce,
            approvalsHash: c.approvalsHash,
            settlementChainId: a.settlementChainId,
            asset: a.asset,
          },
          c.signature,
          b.ledger.chainId,
          b.ledger.address,
        );
      } catch {
        signer = "";
      }
      add(
        "settlement-countersignature",
        !!beneficiary &&
          !!signer &&
          sameAddress(signer, beneficiary.signer) &&
          String(m.nonce).toLowerCase() === c.authorizationNonce.toLowerCase(),
        "Receiving institution countersigned this exact settlement tx, raw amount, authorization nonce, approvals, chain and asset",
      );
    }
    add(
      "consent-window",
      b.consents.every(
        (c) => BigInt(c.expiresAt) <= a.expiresAt && Number(c.expiresAt) * 1000 <= Date.parse(p.quoteExpiresAt),
      ),
      "Consent expiry is bounded by clearance and quote; historical proof is not fresh spending authority",
    );
    const ok = checks.every((c) => c.ok);
    const versionLimitations =
      b.v === 2
        ? [
            ...V2_AUTHORITY_LIMITATIONS,
            LEGACY_SETTLEMENT_LIMITATION,
            ...(extraContent ? [UNSIGNED_CONTENT_LIMITATION] : []),
          ]
        : b.v === 3
          ? [...V3_OFFLINE_LIMITATIONS, LEGACY_SETTLEMENT_LIMITATION]
          : b.v === 5
            ? V3_OFFLINE_LIMITATIONS.filter((x) => x.id !== "step-up-authorization")
            : V3_OFFLINE_LIMITATIONS;
    return {
      ok,
      // Offline evidence never anchors identities, so the best offline result is partial.
      assurance: ok ? "partial" : "failed",
      scope: "Partial verification: ok applies only to listed checks, not full delegated-authority validity.",
      completeAuthorityVerification: false,
      ownerApproval: committedApprover
        ? { source: "principal-signed-mandate", approver: committedApprover, present: !!b.ownerApproval }
        : { source: "not-committed", present: !!b.ownerApproval },
      limitations: committedApprover
        ? versionLimitations
        : [...versionLimitations, OWNER_APPROVAL_REQUIREMENT_LIMITATION],
      checks,
      bundle: b,
    };
  } catch {
    add("well-formed", false, "Malformed or unverifiable proof; no identity plaintext is processed");
    return {
      ok: false,
      assurance: "failed",
      scope: "Partial verification: ok applies only to listed checks, not full delegated-authority validity.",
      completeAuthorityVerification: false,
      limitations: V2_AUTHORITY_LIMITATIONS,
      checks,
    };
  }
}
