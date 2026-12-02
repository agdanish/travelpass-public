import {
  type Attestation,
  attestationDigest,
  authorityHash,
  authorityScopeHash,
  canonicalHash,
  checkAuthority,
  institutionIdToBytes32,
  type PreparationProof,
  parseUsd,
  paymentRefFor,
  type ReasonCode,
  recoverAttestationSigner,
  recoverPaymentConsentSigner,
  type SignedAgentAuthority,
  type SignedPaymentConsent,
  type StepUp,
  sameAddress,
} from "@travelpass/core";
import type { PreparedPayment } from "@travelpass/hsp";
import { type Address, type Hex, hashTypedData } from "viem";
import type { InstitutionDecision } from "./decision-provenance";
import type { Draft } from "./institution";
import type { Runtime } from "./runtime";
import { toJson } from "./store";

export class AuthorizationError extends Error {
  constructor(
    readonly code: ReasonCode,
    detail: string,
    /** A verified institutional veto (F8): the vetoing institution's own signed decision. */
    readonly veto?: InstitutionDecision,
  ) {
    super(detail);
  }
}

/** The opaque HSP objects are committed as the exact JSON returned, never reconstructed as payment instructions. */
export function preparationProof(p: PreparedPayment): PreparationProof {
  return {
    eip712: JSON.parse(toJson(p.eip712)),
    quoteExpiresAt: p.quoteExpiresAt.toISOString(),
    tokenTotalRaw: p.tokenTotalRaw,
    payTo: p.payTo,
    payer: p.payer,
    cartHash: p.cartHash,
    paymentPayloadHash: canonicalHash(toJson(p.paymentPayload)),
    paymentMandateContentsHash: canonicalHash(toJson(p.paymentMandateContents)),
  };
}
export const preparedBinding = (p: PreparedPayment): Hex => canonicalHash(preparationProof(p));

export const authorityKey = (a: SignedAgentAuthority) =>
  `${a.authority.principalSigner.toLowerCase()}:${a.authority.mandateId}`;

/** Pinned USD stablecoin face-value accounting, rounded up to micro-USD; no market-price claim. */
function debitUsd6(prepared: PreparedPayment, decimals: number, nominal: bigint) {
  const scale = 10n ** BigInt(decimals);
  const debit = (BigInt(prepared.tokenTotalRaw) * 1_000_000n + scale - 1n) / scale;
  return debit > nominal ? debit : nominal;
}

export type AuthorizationWitness = {
  v: 2;
  binding: Hex;
  signingDigest: Hex;
  registryStateHash: Hex;
  observedBlock: string;
  authorityKey: string;
  authorityVersion: number;
  reservationVersion: number;
  consents?: SignedPaymentConsent[];
};

/** A controlled-signer lease, scoped to one flow and one exact HSP preparation. Not a cross-chain atomic lock. */
export class AuthorizationGuard {
  readonly authorityKey: string;
  private readonly identity: Hex;
  private readonly expectedAuthorityHash: Hex;
  private registryStateHash?: Hex;
  witness?: AuthorizationWitness;

  constructor(
    private readonly rt: Runtime,
    private readonly i: {
      flowId: string;
      draft: Draft;
      authority: SignedAgentAuthority;
      stepUp: StepUp | null;
      attestation: Attestation;
      originatorSignature: Hex;
      beneficiarySignature: Hex;
      identity: () => unknown;
    },
  ) {
    this.identity = canonicalHash(i.identity());
    this.expectedAuthorityHash = authorityHash(i.authority, i.stepUp);
    this.authorityKey = authorityKey(i.authority);
  }

  private fail(code: ReasonCode, detail: string): never {
    throw new AuthorizationError(code, detail);
  }

  async check(prepared: PreparedPayment, binding: Hex) {
    const { rt, i } = this;
    const d = i.draft;
    const nowS = BigInt(Math.floor(rt.now().getTime() / 1000));
    if (prepared.paymentRequestId !== d.paymentRequestId)
      this.fail("TRAVEL_RULE_INVALID", "prepared payment_request_id differs from the cleared order");
    if (
      BigInt(String(prepared.eip712.message.validAfter)) > nowS ||
      BigInt(String(prepared.eip712.message.validBefore)) <= nowS
    )
      this.fail("EXPIRED", "token authorization expired before controlled action");
    if (preparedBinding(prepared) !== binding || canonicalHash(i.identity()) !== this.identity)
      this.fail("TRAVEL_RULE_INVALID", "approved transaction or HSP preparation changed");
    if (authorityHash(rt.procurementMandate, i.stepUp) !== this.expectedAuthorityHash)
      this.fail("AUTHORITY_INVALID", "principal authority changed after clearance");
    const state = rt.store.authorityState(this.authorityKey);
    if (state.revoked) this.fail("AUTHORITY_INVALID", "principal authority was withdrawn");

    // One uncached latest block, all registry reads pinned to it. No mixing of status/signers across blocks.
    const block = await rt.ledger.pub.getBlock({ blockTag: "latest" });
    const registry = rt.ledger.registry.atBlock(block.number);
    const [payer, payee, originator, beneficiary, record] = await Promise.all([
      registry.getAgent(d.originatorAgent),
      registry.getAgent(d.beneficiaryAgent),
      registry.getInstitution(d.originatorInstitution),
      registry.getInstitution(d.beneficiaryInstitution),
      rt.ledger.ledger.getRecord(d.recordId),
    ]);
    if (!originator || !beneficiary || originator.status !== "Active" || beneficiary.status !== "Active")
      this.fail("INSTITUTION_INACTIVE", "one institution is inactive or missing");
    for (const [role, agent, institution] of [
      ["payer", payer, d.originatorInstitution],
      ["payee", payee, d.beneficiaryInstitution],
    ] as const) {
      if (agent.status === "None" || agent.institutionId !== institution)
        this.fail("AGENT_NOT_REGISTERED", `${role} registration changed`);
      if (!agent.active) this.fail("AGENT_FROZEN", `${role} frozen, revoked or deny-listed before controlled action`);
    }
    if (!sameAddress(payer.principalRef, i.authority.authority.principalRef))
      this.fail("AUTHORITY_INVALID", "payer principal registration changed");
    if (!sameAddress(i.authority.authority.principalSigner, rt.address("principalMirae")))
      this.fail("AUTHORITY_INVALID", "principal signer does not match the configured customer identity");
    const registryHash = canonicalHash(JSON.parse(toJson({ payer, payee, originator, beneficiary })));
    if (this.registryStateHash && registryHash !== this.registryStateHash)
      this.fail("AUTHORITY_INVALID", "registry authorization state changed after preparation");
    this.registryStateHash ??= registryHash;
    const check = await checkAuthority(i.authority, {
      originatorAgent: d.originatorAgent,
      purpose: d.purpose,
      amountUsd6: BigInt(d.amountUsd6),
      asset: { chainId: d.settlementChainId, token: d.asset },
      counterpartyJurisdictions: [originator.jurisdiction, beneficiary.jurisdiction],
      now: rt.now(),
      spentTodayUsd6:
        rt.store.budgetUsed(d.originatorAgent, rt.now(), i.flowId) +
        debitUsd6(prepared, rt.settlement.token.decimals, BigInt(d.amountUsd6)) -
        BigInt(d.amountUsd6),
      stepUp: i.stepUp,
      recordId: d.recordId,
      beneficiaryAgent: d.beneficiaryAgent,
    });
    if (!check.ok) this.fail(check.code, check.detail);
    const a = i.attestation;
    const digest = attestationDigest(a, rt.ledger.chainId, rt.ledger.deployment.ledger as Address);
    if (
      record.status !== "Cleared" ||
      record.attestationDigest !== digest ||
      record.authorityHash !== this.expectedAuthorityHash ||
      record.paymentRef !== paymentRefFor(d.paymentRequestId) ||
      record.amountUsd6 !== BigInt(d.amountUsd6) ||
      !sameAddress(record.originatorAgent, d.originatorAgent) ||
      !sameAddress(record.beneficiaryAgent, d.beneficiaryAgent) ||
      record.settlementChainId !== BigInt(d.settlementChainId) ||
      !sameAddress(record.asset, d.asset)
    )
      this.fail("TRAVEL_RULE_INVALID", "on-chain clearance does not bind this payment");
    if (a.expiresAt <= BigInt(Math.floor(rt.now().getTime() / 1000)))
      this.fail("EXPIRED", "bilateral clearance expired");
    const [os, bs] = await Promise.all([
      recoverAttestationSigner(a, i.originatorSignature, rt.ledger.chainId, rt.ledger.deployment.ledger as Address),
      recoverAttestationSigner(a, i.beneficiarySignature, rt.ledger.chainId, rt.ledger.deployment.ledger as Address),
    ]);
    if (!sameAddress(os, originator.signer) || !sameAddress(bs, beneficiary.signer))
      this.fail("TRAVEL_RULE_INVALID", "bilateral consent signatures are missing or no longer authorized");
    return { registryStateHash: registryHash, observedBlock: block.number.toString(), authorityVersion: state.version };
  }

  async bind(prepared: PreparedPayment): Promise<AuthorizationWitness> {
    const binding = preparedBinding(prepared);
    const state = await this.check(prepared, binding);
    let reservationVersion: number;
    try {
      reservationVersion = this.rt.store.bindBudget(this.i.flowId, binding, state.authorityVersion, this.authorityKey, {
        amountUsd6: debitUsd6(prepared, this.rt.settlement.token.decimals, BigInt(this.i.draft.amountUsd6)),
        dailyBudgetUsd6: parseUsd(this.i.authority.authority.dailyBudgetUsd),
        now: this.rt.now(),
      });
    } catch (error) {
      const detail = (error as Error).message;
      this.fail(detail.includes("budget") ? "MANDATE_EXCEEDED" : "AUTHORITY_INVALID", detail);
    }
    this.witness = {
      v: 2,
      binding,
      signingDigest: hashTypedData(prepared.eip712 as never),
      ...state,
      authorityKey: this.authorityKey,
      reservationVersion,
    };
    return this.witness;
  }

  async claim(phase: "sign" | "submit", prepared: PreparedPayment) {
    const w = this.witness;
    if (!w) this.fail("TRAVEL_RULE_INVALID", "missing authorization lease");
    await this.acceptConsents(w.consents ?? []);
    const state = await this.check(prepared, w.binding);
    if (state.authorityVersion !== w.authorityVersion) this.fail("AUTHORITY_INVALID", "authority version changed");
    if (prepared.quoteExpiresAt.getTime() <= this.rt.now().getTime()) this.fail("EXPIRED", "quote expired");
    if ((await this.rt.settlement.reader.balanceOf(this.i.draft.originatorAgent)) < BigInt(prepared.tokenTotalRaw))
      this.fail("BALANCE_INSUFFICIENT", "payer balance no longer covers the exact authorization");
    try {
      w.reservationVersion = this.rt.store.claimAction(
        this.i.flowId,
        phase,
        w.binding,
        w.reservationVersion,
        String(prepared.eip712.message.nonce),
        this.rt.now(),
      );
    } catch (error) {
      this.fail("AUTHORITY_INVALID", (error as Error).message);
    }
    Object.assign(w, state);
  }

  async acceptConsents(consents: SignedPaymentConsent[]) {
    const w = this.witness;
    if (!w) this.fail("TRAVEL_RULE_INVALID", "missing transaction preparation witness");
    const expected = [...new Set([this.i.draft.originatorInstitution, this.i.draft.beneficiaryInstitution])];
    const [originator, beneficiary] = await Promise.all([
      this.rt.ledger.registry.getInstitution(this.i.draft.originatorInstitution),
      this.rt.ledger.registry.getInstitution(this.i.draft.beneficiaryInstitution),
    ]);
    if (!originator || !beneficiary) this.fail("AUTHORITY_INVALID", "institution jurisdiction unavailable");
    const scopeHash = authorityScopeHash({
      purpose: this.i.draft.purpose,
      originatorJurisdiction: originator.jurisdiction,
      beneficiaryJurisdiction: beneficiary.jurisdiction,
    });
    if (consents.length !== expected.length)
      this.fail("TRAVEL_RULE_INVALID", "missing institutional transaction consent");
    for (const id of expected) {
      const matching = consents.filter((c) => c.institutionId === institutionIdToBytes32(id));
      if (matching.length !== 1) this.fail("TRAVEL_RULE_INVALID", "duplicate or wrong institutional consent");
      const c = matching[0];
      if (
        c.recordId !== this.i.draft.recordId ||
        c.preparationHash !== w.binding ||
        c.signingDigest !== w.signingDigest ||
        c.authorityHash !== this.expectedAuthorityHash ||
        !("version" in c) ||
        c.version !== 2 ||
        c.scopeHash !== scopeHash ||
        c.attestationDigest !==
          attestationDigest(this.i.attestation, this.rt.ledger.chainId, this.rt.ledger.deployment.ledger as Address) ||
        BigInt(c.expiresAt) <= BigInt(Math.floor(this.rt.now().getTime() / 1000))
      )
        this.fail("TRAVEL_RULE_INVALID", "institutional consent does not authorize this exact current payment");
      const institution = await this.rt.ledger.registry.getInstitution(id);
      if (
        institution?.status !== "Active" ||
        !sameAddress(
          institution.signer,
          await recoverPaymentConsentSigner(c, this.rt.ledger.chainId, this.rt.ledger.deployment.ledger as Address),
        )
      )
        this.fail("TRAVEL_RULE_INVALID", "institutional transaction consent signature invalid");
      const initialPolicy = w.consents?.find((old) => old.institutionId === c.institutionId)?.policyHash;
      if (initialPolicy && initialPolicy !== c.policyHash)
        this.fail("AUTHORITY_INVALID", "institution policy changed during approval");
    }
    w.consents = consents;
  }
}
