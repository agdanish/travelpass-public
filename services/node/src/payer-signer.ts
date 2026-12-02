import { DatabaseSync } from "node:sqlite";
import { type LedgerClient, type RegistryClient, TokenReader } from "@travelpass/chain";
import {
  type AttestationJson,
  attestationDigest,
  attestationFromJson,
  authorityHash,
  authorityScopeHash,
  checkAuthority,
  fromBytes32Text,
  institutionIdToBytes32,
  normalizeChainId,
  OWNER_APPROVAL_TYPES,
  type OwnerApproval,
  ownerApprovalTypedData,
  parseUsd,
  paymentRefFor,
  recoverAttestationSigner,
  recoverPaymentConsentSigner,
  type SignedAgentAuthority,
  type SignedPaymentConsent,
  type StepUp,
  sameAddress,
  validEip3009SigningSchema,
  verifyStepUp,
} from "@travelpass/core";
import { type PreparedPayment, signReturnedTypedData } from "@travelpass/hsp";
import {
  type Address,
  type Hex,
  hashTypedData,
  type LocalAccount,
  type PublicClient,
  recoverTypedDataAddress,
} from "viem";
import { preparedBinding } from "./authorization";
import { auditSpending, type IssuedRecord, type SpendingAudit } from "./spending-audit";

/**
 * Trust roots owned by the payer-signer administrator. They are loaded from the signer's own profile,
 * never from a coordinator request, so a compromised coordinator cannot redirect the signer to a
 * different registry, ledger, token, principal or owner approval key.
 */
export type PayerSignerTrust = {
  ledgerChainId: number;
  registry: Address;
  ledger: Address;
  settlementChainId: number;
  token: Address;
  tokenDecimals: number;
  principalSigner: Address;
  ownerApprover: Address;
  /** Signer-side hard ceilings in raw token units (fee-inclusive message.value). Independent of the mandate. */
  maxPerPaymentRaw: bigint;
  dailyBudgetRaw: bigint;
  /** Longest EIP-3009 validity window the signer will authorize. */
  maxWindowSeconds: number;
};

/** Everything the signer needs to independently re-derive authorization. The coordinator's verdicts are not inputs. */
export type SignRequest = {
  prepared: Omit<PreparedPayment, "quoteExpiresAt"> & { quoteExpiresAt: string | Date };
  attestation: AttestationJson;
  originatorSignature: Hex;
  beneficiarySignature: Hex;
  authority: SignedAgentAuthority;
  stepUp: StepUp | null;
  consents: SignedPaymentConsent[];
  purpose: string;
};

export type PendingApproval = {
  signingDigest: Hex;
  preparationHash: Hex;
  recordId: Hex;
  payer: Address;
  to: Address;
  value: string;
  token: Address;
  chainId: number;
  nonce: Hex;
  validBefore: string;
  originatorInstitution: string;
  beneficiaryInstitution: string;
  derivedBy: "payer-signer";
};

export type SignResult =
  | {
      status: "signed";
      signature: Hex;
      signingDigest: Hex;
      reused: boolean;
      ownerApproval?: { approval: OwnerApproval; signature: Hex };
    }
  | { status: "approval-required"; pending: PendingApproval }
  | { status: "refused"; code: SignerRefusal; detail: string };

export type SignerRefusal =
  | "MALFORMED"
  | "PAYLOAD_MISMATCH"
  | "EXPIRED"
  | "REGISTRY_STATE"
  | "CLEARANCE_MISMATCH"
  | "AUTHORITY_INVALID"
  | "CONSENT_INVALID"
  | "APPROVAL_INVALID"
  | "BUDGET_EXCEEDED"
  | "REPLAY"
  | "RECORD_ALREADY_SIGNED"
  | "BALANCE_INSUFFICIENT"
  | "OFF_PATH_SPEND"
  | "UNAVAILABLE";

export class SignerRefused extends Error {
  constructor(
    readonly code: SignerRefusal,
    detail: string,
  ) {
    super(detail);
  }
}
function refuse(code: SignerRefusal, detail: string): never {
  throw new SignerRefused(code, detail);
}

/** Shared with the proof verifier (packages/core/src/owner-approval.ts) so signer and verifier cannot diverge. */
export { OWNER_APPROVAL_TYPES, type OwnerApproval, ownerApprovalTypedData };
export async function signOwnerApproval(
  approver: LocalAccount,
  a: OwnerApproval,
  trust: Pick<PayerSignerTrust, "settlementChainId" | "token">,
): Promise<Hex> {
  return approver.signTypedData(ownerApprovalTypedData(a, trust));
}

/**
 * Signer-side step-up authorization (F2), independent of the institutions and the coordinator. Whenever a step-up is
 * presented or the debit exceeds the mandate per-payment limit, it requires the signer-pinned principal's EIP-712
 * signature over this exact record, payer, payee, token and chain with a covering limit, unexpired, and claims its
 * nonce in the signer's own durable store.
 */
export async function authorizeSignerStepUp(o: {
  trust: Pick<PayerSignerTrust, "principalSigner" | "settlementChainId" | "token">;
  store: SignerStore;
  authority: SignedAgentAuthority;
  stepUp: StepUp | null;
  recordId: Hex;
  payer: Address;
  payee: Address;
  amountUsd6: bigint;
  now: Date;
}): Promise<void> {
  let max: bigint;
  try {
    max = parseUsd(o.authority.authority.maxPerPaymentUsd);
  } catch {
    return refuse("AUTHORITY_INVALID", "mandate per-payment limit malformed");
  }
  if (!o.stepUp && o.amountUsd6 <= max) return;
  if (!sameAddress(o.authority.authority.principalSigner, o.trust.principalSigner))
    refuse("AUTHORITY_INVALID", "authority is not from the signer-pinned principal");
  const step = await verifyStepUp(o.authority, o.stepUp, {
    recordId: o.recordId,
    payer: o.payer,
    payee: o.payee,
    token: o.trust.token,
    settlementChainId: o.trust.settlementChainId,
    amountUsd6: o.amountUsd6,
    now: o.now,
  });
  if (!step.ok) return refuse(step.code === "MANDATE_EXCEEDED" ? "BUDGET_EXCEEDED" : "AUTHORITY_INVALID", step.detail);
  if (!o.store.claimStepUpNonce(step.nonce, step.digest, o.recordId, o.now))
    refuse("REPLAY", "step-up nonce was already used for a different approval");
}

const big = (v: unknown, what: string): bigint => {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === "string" && /^(0x[0-9a-fA-F]+|\d+)$/.test(v.trim())) return BigInt(v.trim());
  return refuse("MALFORMED", `${what} is not an unsigned integer`);
};
const hex32 = /^0x[0-9a-fA-F]{64}$/;
const sig65 = /^0x[0-9a-fA-F]{130}$/;
const dayKey = (now: Date) => now.toISOString().slice(0, 10);

/**
 * The signer's own durable state. Nonce/digest uniqueness and the cumulative daily debit are enforced
 * in one IMMEDIATE transaction before the key is used. Issued capacity is never released automatically:
 * a signature that left the boundary is a bearer authorization whose outcome may be unknown.
 */
export class SignerStore {
  readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS issued (
        signing_digest TEXT PRIMARY KEY,
        nonce TEXT NOT NULL UNIQUE,
        payer TEXT NOT NULL,
        day TEXT NOT NULL,
        value_raw TEXT NOT NULL,
        record_id TEXT NOT NULL,
        to_addr TEXT NOT NULL,
        valid_before TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'issued',
        signature TEXT NOT NULL,
        issued_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS approvals (
        signing_digest TEXT PRIMARY KEY,
        approval_json TEXT NOT NULL,
        signature TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending (
        signing_digest TEXT PRIMARY KEY,
        pending_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS refusals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signing_digest TEXT,
        code TEXT NOT NULL,
        detail TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transport_nonces (nonce TEXT PRIMARY KEY, expires_ms INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS step_up_nonces (
        nonce TEXT PRIMARY KEY,
        digest TEXT NOT NULL,
        record_id TEXT NOT NULL,
        claimed_at TEXT NOT NULL
      );
    `);
    this.migrateExposure();
  }
  static readonly EXPOSURE_POLICY = "f6/v1: today-not-expired-unused + earlier-days-unreconciled";
  /**
   * Idempotent, additive migration (F6) for signer.db files created by earlier schemas: adds the reconciliation
   * timestamp column and the exposure index, and records the exposure policy. Existing rows keep their state; a
   * legacy 'issued' row from any earlier day therefore counts as outstanding exposure until reconciled.
   */
  private migrateExposure() {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const cols = this.db.prepare("PRAGMA table_info(issued)").all() as { name: string }[];
      if (!cols.some((c) => c.name === "reconciled_at"))
        this.db.exec("ALTER TABLE issued ADD COLUMN reconciled_at TEXT");
      this.db.exec("CREATE INDEX IF NOT EXISTS issued_exposure ON issued (payer, state, day)");
      this.db
        .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('exposure_policy', ?)")
        .run(SignerStore.EXPOSURE_POLICY);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  /**
   * Durable single-use principal step-up nonce (F2). A nonce is bound to the first signed approval presented with it;
   * the same approval may be re-presented (approval-required, then signed), any other approval with it is refused.
   */
  claimStepUpNonce(nonce: Hex, digest: Hex, recordId: Hex, now: Date): boolean {
    this.db
      .prepare("INSERT OR IGNORE INTO step_up_nonces (nonce, digest, record_id, claimed_at) VALUES (?, ?, ?, ?)")
      .run(nonce.toLowerCase(), digest.toLowerCase(), recordId.toLowerCase(), now.toISOString());
    const row = this.db.prepare("SELECT digest FROM step_up_nonces WHERE nonce = ?").get(nonce.toLowerCase()) as
      | { digest: string }
      | undefined;
    return row?.digest === digest.toLowerCase();
  }
  /**
   * Durable single-use claim for authenticated coordinator transport nonces (survives signer restarts).
   * Expired entries are pruned; the caller refuses any request whose timestamp is outside the skew window.
   */
  claimTransportNonce(nonce: string, expiresAtMs: number, nowMs: number): boolean {
    this.db.prepare("DELETE FROM transport_nonces WHERE expires_ms < ?").run(nowMs);
    const r = this.db
      .prepare("INSERT OR IGNORE INTO transport_nonces (nonce, expires_ms) VALUES (?, ?)")
      .run(nonce.toLowerCase(), expiresAtMs);
    return Number(r.changes) === 1;
  }
  issued(digest: Hex): { signature: Hex } | undefined {
    const row = this.db.prepare("SELECT signature FROM issued WHERE signing_digest = ?").get(digest.toLowerCase()) as
      | { signature: Hex }
      | undefined;
    return row ? { signature: row.signature } : undefined;
  }
  /**
   * Conservative fee-inclusive exposure that a new authorization must fit under the daily cap (F6). With
   * `today` = the UTC day of `now`, an issued row counts when EITHER
   *  - it was issued today (or on a later day, should the clock step back) and is not chain-proven `expired-unused`
   *    (states `issued`, `used` or any unknown state all count), OR
   *  - it was issued on an earlier day and is still unreconciled, i.e. in any state other than `used` or
   *    `expired-unused`, regardless of its age or validBefore.
   * An earlier-day authorization that later settles (`used`) counts on its issuance day only, so it is never double
   * counted; while it is outstanding it consumes every following day's allowance. Midnight never releases it and,
   * because the state is durable, neither does a restart. Only reconciliation against the chain releases it.
   */
  exposureRaw(payer: Address, now: Date): { todayRaw: bigint; carriedRaw: bigint; totalRaw: bigint } {
    const today = dayKey(now);
    const rows = this.db
      .prepare(
        `SELECT value_raw, day >= ? AS current FROM issued WHERE payer = ? AND (
           (day >= ? AND state != 'expired-unused') OR
           (day < ? AND state NOT IN ('used', 'expired-unused')))`,
      )
      .all(today, payer.toLowerCase(), today, today) as { value_raw: string; current: number }[];
    let todayRaw = 0n;
    let carriedRaw = 0n;
    for (const r of rows) {
      if (Number(r.current) === 1) todayRaw += BigInt(r.value_raw);
      else carriedRaw += BigInt(r.value_raw);
    }
    return { todayRaw, carriedRaw, totalRaw: todayRaw + carriedRaw };
  }
  /** Exposure counted against the daily cap and the mandate's daily limit (see `exposureRaw`). */
  spentRaw(payer: Address, now: Date): bigint {
    return this.exposureRaw(payer, now).totalRaw;
  }
  /** Issuance log for audits. Signatures are bearer authorizations and are never exported. */
  issuedRecords(): IssuedRecord[] {
    return (
      this.db
        .prepare("SELECT nonce, to_addr, value_raw, valid_before, signing_digest FROM issued ORDER BY issued_at")
        .all() as { nonce: Hex; to_addr: Address; value_raw: string; valid_before: string; signing_digest: Hex }[]
    ).map((r) => ({
      nonce: r.nonce,
      to: r.to_addr,
      valueRaw: r.value_raw,
      validBefore: r.valid_before,
      signingDigest: r.signing_digest,
    }));
  }
  /**
   * Records chain reconciliation. `used` is always accepted (it never lowers the issuance day's count).
   * `expired-unused` releases exposure, so it applies only to a row still `issued` and never overrides `used`.
   * Callers set it only on trustworthy evidence: chain time past validBefore AND authorizationState false.
   */
  setState(nonce: Hex, state: "used" | "expired-unused", now: Date = new Date()) {
    const sql =
      state === "used"
        ? "UPDATE issued SET state = 'used', reconciled_at = ? WHERE nonce = ? AND state != 'used'"
        : "UPDATE issued SET state = 'expired-unused', reconciled_at = ? WHERE nonce = ? AND state = 'issued'";
    this.db.prepare(sql).run(now.toISOString(), nonce.toLowerCase());
  }
  meta(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  }
  setMetaOnce(key: string, value: string): string {
    this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").run(key, value);
    return this.meta(key) as string;
  }
  issuedCount(): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM issued").get() as { n: number }).n);
  }
  putPending(p: PendingApproval, now: Date) {
    this.db
      .prepare("INSERT OR REPLACE INTO pending (signing_digest, pending_json, created_at) VALUES (?, ?, ?)")
      .run(p.signingDigest.toLowerCase(), JSON.stringify(p), now.toISOString());
  }
  pending(): PendingApproval[] {
    return (
      this.db
        .prepare(
          "SELECT pending_json FROM pending WHERE signing_digest NOT IN (SELECT signing_digest FROM issued) ORDER BY created_at",
        )
        .all() as { pending_json: string }[]
    ).map((r) => JSON.parse(r.pending_json) as PendingApproval);
  }
  putApproval(a: OwnerApproval, signature: Hex, now: Date) {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO approvals (signing_digest, approval_json, signature, received_at) VALUES (?, ?, ?, ?)",
      )
      .run(a.signingDigest.toLowerCase(), JSON.stringify(a), signature, now.toISOString());
  }
  approval(digest: Hex): { approval: OwnerApproval; signature: Hex } | undefined {
    const row = this.db
      .prepare("SELECT approval_json, signature FROM approvals WHERE signing_digest = ?")
      .get(digest.toLowerCase()) as { approval_json: string; signature: Hex } | undefined;
    return row ? { approval: JSON.parse(row.approval_json) as OwnerApproval, signature: row.signature } : undefined;
  }
  refusal(digest: Hex | null, code: SignerRefusal, detail: string, now: Date) {
    this.db
      .prepare("INSERT INTO refusals (signing_digest, code, detail, at) VALUES (?, ?, ?, ?)")
      .run(digest?.toLowerCase() ?? null, code, detail.slice(0, 500), now.toISOString());
  }
  refusals(): { code: SignerRefusal; detail: string }[] {
    return this.db.prepare("SELECT code, detail FROM refusals ORDER BY id").all() as {
      code: SignerRefusal;
      detail: string;
    }[];
  }
  /**
   * Atomically reserves a one-use nonce/digest and fee-inclusive daily capacity, then runs `sign`
   * while still holding the write lock. If signing throws, the reservation rolls back; once a signature
   * exists it is committed with its capacity.
   */
  async reserveAndSign(
    r: {
      digest: Hex;
      nonce: Hex;
      payer: Address;
      to: Address;
      value: bigint;
      validBefore: bigint;
      recordId: Hex;
      dailyBudgetRaw: bigint;
      now: Date;
    },
    sign: () => Promise<Hex>,
  ): Promise<Hex> {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const nonceRow = this.db.prepare("SELECT 1 FROM issued WHERE nonce = ?").get(r.nonce.toLowerCase());
      if (nonceRow) refuse("REPLAY", "authorization nonce was already signed by this boundary");
      // One clearance record pays at most once: a second digest for a record with a live (or used) authorization is
      // refused, even with a fresh nonce and a valid owner approval. Only a chain-reconciled expired-unused
      // authorization frees the record for a new attempt.
      const recordRow = this.db
        .prepare("SELECT 1 FROM issued WHERE record_id = ? AND state != 'expired-unused'")
        .get(r.recordId.toLowerCase());
      if (recordRow)
        refuse("RECORD_ALREADY_SIGNED", "this clearance record already has a signed payment authorization");
      // Exposure includes earlier days' unreconciled authorizations (F6), read inside the same write lock.
      if (this.spentRaw(r.payer, r.now) + r.value > r.dailyBudgetRaw)
        refuse("BUDGET_EXCEEDED", "signer-enforced fee-inclusive daily budget would be exceeded");
      const signature = await sign();
      this.db
        .prepare(
          "INSERT INTO issued (signing_digest, nonce, payer, day, value_raw, record_id, to_addr, valid_before, signature, issued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          r.digest.toLowerCase(),
          r.nonce.toLowerCase(),
          r.payer.toLowerCase(),
          dayKey(r.now),
          r.value.toString(),
          r.recordId.toLowerCase(),
          r.to.toLowerCase(),
          r.validBefore.toString(),
          signature,
          r.now.toISOString(),
        );
      this.db.prepare("DELETE FROM approvals WHERE signing_digest = ?").run(r.digest.toLowerCase());
      this.db.exec("COMMIT");
      return signature;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

export type PayerSignerDeps = {
  payer: LocalAccount;
  trust: PayerSignerTrust;
  store: SignerStore;
  registry: RegistryClient;
  ledger: LedgerClient;
  ledgerPub: PublicClient;
  settlementPub: PublicClient;
  now: () => Date;
  /** First settlement block this signer is accountable for (persisted on first start). */
  auditFromBlock: bigint;
};

/**
 * The payer-signing boundary. It holds the payer key and re-derives every authorization fact from its own
 * trust roots and a fresh registry/ledger read on every request. A coordinator can only ask; it cannot
 * supply the verdict, the trust roots, the owner approval key, or the budget state.
 */
export class PayerSigningBoundary {
  private readonly token: TokenReader;
  /** Serializes requests in this process so registry checks and the reservation see a consistent order. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: PayerSignerDeps) {
    if (d.trust.maxPerPaymentRaw <= 0n || d.trust.dailyBudgetRaw <= 0n) throw new Error("signer limits required");
    this.token = new TokenReader(d.settlementPub, d.trust.token);
  }

  get address(): Address {
    return this.d.payer.address;
  }

  pending() {
    return this.d.store.pending();
  }

  issuedCount() {
    return this.d.store.issuedCount();
  }

  issuedRecords() {
    return this.d.store.issuedRecords();
  }

  spentTodayRaw() {
    return this.d.store.spentRaw(this.address, this.d.now());
  }

  /**
   * Reconciles the signer's issuance log with the settlement chain. Marks matched authorizations used and
   * releases capacity ONLY for authorizations the chain proves can never execute (expired by chain time, unused).
   */
  async audit(): Promise<SpendingAudit> {
    const report = await auditSpending({
      pub: this.d.settlementPub,
      token: this.d.trust.token,
      payer: this.address,
      fromBlock: this.d.auditFromBlock,
      issued: this.d.store.issuedRecords(),
    });
    const at = this.d.now();
    for (const m of report.matched) if (m.nonce) this.d.store.setState(m.nonce, "used", at);
    // An RPC failure throws before this point, so nothing is released without chain evidence.
    for (const o of report.outstanding) if (o.releasable) this.d.store.setState(o.nonce, "expired-unused", at);
    return report;
  }

  refusalCodes() {
    return this.d.store.refusals().map((r) => r.code);
  }

  async submitApproval(approval: OwnerApproval, signature: Hex): Promise<void> {
    const { trust, store } = this.d;
    if (!sig65.test(signature)) refuse("APPROVAL_INVALID", "owner approval signature malformed");
    for (const k of ["signingDigest", "preparationHash", "recordId"] as const)
      if (!hex32.test(String(approval[k]))) refuse("APPROVAL_INVALID", `owner approval ${k} malformed`);
    let signer: Address;
    try {
      signer = await recoverTypedDataAddress({ ...ownerApprovalTypedData(approval, trust), signature } as Parameters<
        typeof recoverTypedDataAddress
      >[0]);
    } catch {
      return refuse("APPROVAL_INVALID", "owner approval signature cannot be recovered");
    }
    if (!sameAddress(signer, trust.ownerApprover))
      refuse("APPROVAL_INVALID", "owner approval was not signed by the signer-pinned approver");
    if (BigInt(approval.expiresAt) <= BigInt(Math.floor(this.d.now().getTime() / 1000)))
      refuse("APPROVAL_INVALID", "owner approval expired");
    store.putApproval(approval, signature, this.d.now());
  }

  /**
   * A repeated request for an already-signed digest returns the same signature (no new capacity) only while the
   * full authorization is still currently valid; after settlement, voiding or expiry it is refused like any other.
   */
  sign(req: SignRequest): Promise<SignResult> {
    const run = this.queue.then(() => this.signNow(req));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async signNow(req: SignRequest): Promise<SignResult> {
    let digest: Hex | null = null;
    try {
      const v = await this.verify(req);
      digest = v.signingDigest;
      const prior = this.d.store.issued(v.signingDigest);
      if (prior) return { status: "signed", signature: prior.signature, signingDigest: v.signingDigest, reused: true };
      const stored = this.d.store.approval(v.signingDigest);
      if (!stored) {
        this.d.store.putPending(v.pending, this.d.now());
        return { status: "approval-required", pending: v.pending };
      }
      this.checkApprovalBinds(stored.approval, v.pending);
      let report: SpendingAudit;
      try {
        report = await this.audit();
      } catch {
        return refuse("UNAVAILABLE", "settlement spending audit unavailable");
      }
      if (!report.ok)
        refuse(
          "OFF_PATH_SPEND",
          `settlement chain shows ${report.unexplained.length} payer debit(s) this signer did not authorize; signing halted`,
        );
      const signature = await this.d.store.reserveAndSign(
        {
          digest: v.signingDigest,
          nonce: v.pending.nonce,
          payer: this.address,
          to: v.pending.to,
          value: v.value,
          validBefore: BigInt(v.pending.validBefore),
          recordId: v.pending.recordId,
          dailyBudgetRaw: this.d.trust.dailyBudgetRaw,
          now: this.d.now(),
        },
        () => signReturnedTypedData(this.d.payer, v.eip712),
      );
      return {
        status: "signed",
        signature,
        signingDigest: v.signingDigest,
        reused: false,
        ownerApproval: { approval: stored.approval, signature: stored.signature },
      };
    } catch (error) {
      const code: SignerRefusal = error instanceof SignerRefused ? error.code : "UNAVAILABLE";
      const detail = error instanceof SignerRefused ? error.message : "signer dependency unavailable";
      this.d.store.refusal(digest, code, detail, this.d.now());
      return { status: "refused", code, detail };
    }
  }

  private checkApprovalBinds(a: OwnerApproval, p: PendingApproval) {
    if (
      a.signingDigest.toLowerCase() !== p.signingDigest.toLowerCase() ||
      a.preparationHash.toLowerCase() !== p.preparationHash.toLowerCase() ||
      a.recordId.toLowerCase() !== p.recordId.toLowerCase() ||
      !sameAddress(a.payer, p.payer) ||
      !sameAddress(a.to, p.to) ||
      a.value !== p.value
    )
      refuse("APPROVAL_INVALID", "owner approval does not bind this exact payment");
    if (BigInt(a.expiresAt) <= BigInt(Math.floor(this.d.now().getTime() / 1000)))
      refuse("APPROVAL_INVALID", "owner approval expired");
  }

  /** Full independent re-derivation. Throws SignerRefused on any mismatch. */
  private async verify(req: SignRequest) {
    const { trust } = this.d;
    const now = this.d.now();
    const nowS = BigInt(Math.floor(now.getTime() / 1000));
    if (!req || typeof req !== "object" || !req.prepared || !req.attestation || !req.authority)
      refuse("MALFORMED", "incomplete signing request");
    const prepared = {
      ...req.prepared,
      quoteExpiresAt: new Date(req.prepared.quoteExpiresAt as string),
    } as PreparedPayment;
    if (!Number.isFinite(prepared.quoteExpiresAt.getTime())) refuse("MALFORMED", "quote expiry malformed");
    const e = prepared.eip712;
    if (!e || !validEip3009SigningSchema(e)) refuse("PAYLOAD_MISMATCH", "not an EIP-3009 TransferWithAuthorization");
    let chainId: number;
    try {
      chainId = normalizeChainId(e.domain.chainId);
    } catch {
      return refuse("PAYLOAD_MISMATCH", "typed-data chain id malformed");
    }
    if (chainId !== trust.settlementChainId) refuse("PAYLOAD_MISMATCH", "typed-data chain is not the pinned chain");
    if (!sameAddress(String(e.domain.verifyingContract ?? ""), trust.token))
      refuse("PAYLOAD_MISMATCH", "typed-data token is not the pinned settlement token");
    const m = e.message;
    const from = String(m.from ?? "") as Address;
    const to = String(m.to ?? "") as Address;
    const value = big(m.value, "message.value");
    const validAfter = big(m.validAfter, "message.validAfter");
    const validBefore = big(m.validBefore, "message.validBefore");
    const nonce = String(m.nonce ?? "") as Hex;
    if (!sameAddress(from, this.address) || !sameAddress(prepared.payer, this.address))
      refuse("PAYLOAD_MISMATCH", "payer is not this signer's account");
    if (!sameAddress(to, prepared.payTo)) refuse("PAYLOAD_MISMATCH", "message.to differs from pay_to");
    if (sameAddress(to, from)) refuse("PAYLOAD_MISMATCH", "recipient equals payer");
    if (value !== big(prepared.tokenTotalRaw, "token_total_raw") || value <= 0n)
      refuse("PAYLOAD_MISMATCH", "message.value differs from token_total_raw");
    if (!hex32.test(nonce)) refuse("PAYLOAD_MISMATCH", "nonce malformed");
    if (validAfter > nowS || validBefore <= nowS) refuse("EXPIRED", "authorization window is not current");
    if (validBefore - nowS > BigInt(trust.maxWindowSeconds))
      refuse("PAYLOAD_MISMATCH", "authorization window too long");
    if (prepared.quoteExpiresAt.getTime() <= now.getTime()) refuse("EXPIRED", "HSP quote expired");
    if (value > trust.maxPerPaymentRaw) refuse("BUDGET_EXCEEDED", "above signer-enforced per-payment ceiling");

    let attestation: ReturnType<typeof attestationFromJson>;
    try {
      attestation = attestationFromJson(req.attestation);
    } catch {
      return refuse("MALFORMED", "attestation malformed");
    }
    if (!sameAddress(attestation.originatorAgent, this.address))
      refuse("CLEARANCE_MISMATCH", "clearance was issued for a different payer");
    if (!sameAddress(attestation.beneficiaryAgent, to))
      refuse("CLEARANCE_MISMATCH", "recipient is not the cleared beneficiary agent");
    if (
      attestation.settlementChainId !== BigInt(trust.settlementChainId) ||
      !sameAddress(attestation.asset, trust.token)
    )
      refuse("CLEARANCE_MISMATCH", "clearance binds a different chain or asset");
    if (attestation.paymentRef !== paymentRefFor(prepared.paymentRequestId))
      refuse("CLEARANCE_MISMATCH", "clearance binds a different HSP payment request");
    if (attestation.expiresAt <= nowS) refuse("EXPIRED", "bilateral clearance expired");

    // Principal authority: pinned principal, exact hash committed in the clearance, mandate limits.
    if (!sameAddress(req.authority.authority?.principalSigner ?? "", trust.principalSigner))
      refuse("AUTHORITY_INVALID", "authority is not from the signer-pinned principal");
    if (authorityHash(req.authority, req.stepUp ?? null) !== attestation.authorityHash)
      refuse("AUTHORITY_INVALID", "authority differs from the one committed in the clearance");

    const originatorId = fromBytes32Text(attestation.originatorInstitution);
    const beneficiaryId = fromBytes32Text(attestation.beneficiaryInstitution);
    if (!originatorId || !beneficiaryId || originatorId === beneficiaryId)
      refuse("CLEARANCE_MISMATCH", "clearance must name two distinct institutions");

    // One fresh block from the signer's own RPC; every registry/ledger read pinned to it.
    let block: bigint;
    try {
      block = (await this.d.ledgerPub.getBlock({ blockTag: "latest" })).number;
    } catch {
      return refuse("UNAVAILABLE", "signer ledger RPC unavailable");
    }
    const registry = this.d.registry.atBlock(block);
    const [payerAgent, payeeAgent, originator, beneficiary, record] = await Promise.all([
      registry.getAgent(this.address),
      registry.getAgent(to),
      registry.getInstitution(originatorId),
      registry.getInstitution(beneficiaryId),
      this.d.ledger.getRecord(attestation.recordId),
    ]).catch(() => refuse("UNAVAILABLE", "signer registry read failed"));
    if (originator?.status !== "Active" || beneficiary?.status !== "Active")
      refuse("REGISTRY_STATE", "an institution is inactive or missing");
    if (payerAgent.status === "None" || payerAgent.institutionId !== originatorId || !payerAgent.active)
      refuse("REGISTRY_STATE", "payer agent is not active under the originator institution");
    if (payeeAgent.status === "None" || payeeAgent.institutionId !== beneficiaryId || !payeeAgent.active)
      refuse("REGISTRY_STATE", "recipient agent is not active under the beneficiary institution");
    if (!sameAddress(payerAgent.principalRef, req.authority.authority.principalRef))
      refuse("AUTHORITY_INVALID", "payer principal registration differs from the authority");
    const digest = attestationDigest(attestation, trust.ledgerChainId, trust.ledger);
    if (
      record.status !== "Cleared" ||
      record.attestationDigest !== digest ||
      record.authorityHash !== attestation.authorityHash ||
      record.paymentRef !== attestation.paymentRef ||
      record.amountUsd6 !== attestation.amountUsd6 ||
      !sameAddress(record.originatorAgent, attestation.originatorAgent) ||
      !sameAddress(record.beneficiaryAgent, attestation.beneficiaryAgent) ||
      record.settlementChainId !== attestation.settlementChainId ||
      !sameAddress(record.asset, attestation.asset)
    )
      refuse("CLEARANCE_MISMATCH", "on-chain clearance record does not bind this payment");
    const [os, bs] = await Promise.all([
      recoverAttestationSigner(attestation, req.originatorSignature, trust.ledgerChainId, trust.ledger),
      recoverAttestationSigner(attestation, req.beneficiarySignature, trust.ledgerChainId, trust.ledger),
    ]).catch(() => refuse("CLEARANCE_MISMATCH", "clearance signatures cannot be recovered"));
    if (!sameAddress(os, originator!.signer) || !sameAddress(bs, beneficiary!.signer))
      refuse("CLEARANCE_MISMATCH", "clearance signatures are not from the currently registered institution signers");

    // Mandate check uses the signer's own spending history, not the coordinator's.
    const scale = 10n ** BigInt(trust.tokenDecimals);
    const toUsd6 = (raw: bigint) => (raw * 1_000_000n + scale - 1n) / scale;
    let debitUsd6 = toUsd6(value);
    if (debitUsd6 < attestation.amountUsd6) debitUsd6 = attestation.amountUsd6;
    const check = await checkAuthority(req.authority, {
      originatorAgent: this.address,
      purpose: req.purpose,
      amountUsd6: debitUsd6,
      asset: { chainId: trust.settlementChainId, token: trust.token },
      counterpartyJurisdictions: [originator!.jurisdiction, beneficiary!.jurisdiction],
      now,
      spentTodayUsd6: toUsd6(this.d.store.spentRaw(this.address, now)),
      stepUp: req.stepUp ?? null,
      recordId: attestation.recordId,
      beneficiaryAgent: to,
    });
    if (!check.ok) refuse(check.code === "MANDATE_EXCEEDED" ? "BUDGET_EXCEEDED" : "AUTHORITY_INVALID", check.detail);
    await authorizeSignerStepUp({
      trust,
      store: this.d.store,
      authority: req.authority,
      stepUp: req.stepUp ?? null,
      recordId: attestation.recordId,
      payer: this.address,
      payee: to,
      amountUsd6: debitUsd6,
      now,
    });

    // Exact-payment bilateral consent, recovered against the currently registered institution signers.
    const preparationHash = preparedBinding(prepared);
    let signingDigest: Hex;
    try {
      signingDigest = hashTypedData(e as never);
    } catch {
      return refuse("PAYLOAD_MISMATCH", "typed data cannot be hashed");
    }
    const scopeHash = authorityScopeHash({
      purpose: req.purpose,
      originatorJurisdiction: originator!.jurisdiction,
      beneficiaryJurisdiction: beneficiary!.jurisdiction,
    });
    const consents = Array.isArray(req.consents) ? req.consents : [];
    if (consents.length !== 2) refuse("CONSENT_INVALID", "exactly two institutional consents required");
    for (const [id, inst] of [
      [originatorId, originator!],
      [beneficiaryId, beneficiary!],
    ] as const) {
      const matching = consents.filter((c) => c.institutionId === institutionIdToBytes32(id));
      if (matching.length !== 1) refuse("CONSENT_INVALID", `missing or duplicate consent from ${id}`);
      const c = matching[0] as SignedPaymentConsent;
      if (
        !("version" in c) ||
        c.version !== 2 ||
        c.recordId !== attestation.recordId ||
        c.preparationHash !== preparationHash ||
        c.signingDigest !== signingDigest ||
        c.authorityHash !== attestation.authorityHash ||
        c.attestationDigest !== digest ||
        c.scopeHash !== scopeHash ||
        BigInt(c.expiresAt) <= nowS
      )
        refuse("CONSENT_INVALID", `${id} consent does not authorize this exact current payment`);
      let recovered: Address;
      try {
        recovered = await recoverPaymentConsentSigner(c, trust.ledgerChainId, trust.ledger);
      } catch {
        return refuse("CONSENT_INVALID", `${id} consent signature cannot be recovered`);
      }
      if (!sameAddress(recovered, inst.signer)) refuse("CONSENT_INVALID", `${id} consent signer is not registered`);
    }

    let balance: bigint;
    try {
      balance = await this.token.balanceOf(this.address);
    } catch {
      return refuse("UNAVAILABLE", "signer settlement RPC unavailable");
    }
    if (balance < value) refuse("BALANCE_INSUFFICIENT", "payer balance does not cover the exact authorization");

    const pending: PendingApproval = {
      signingDigest,
      preparationHash,
      recordId: attestation.recordId,
      payer: this.address,
      to,
      value: value.toString(),
      token: trust.token,
      chainId: trust.settlementChainId,
      nonce,
      validBefore: validBefore.toString(),
      originatorInstitution: originatorId,
      beneficiaryInstitution: beneficiaryId,
      derivedBy: "payer-signer",
    };
    return { signingDigest, value, eip712: e, pending };
  }
}

/** The wallet signature plus, in the isolated topology, the owner approval the signer consumed (public, not bearer). */
export type SignedResult = { signature: Hex; ownerApproval?: { approval: OwnerApproval; signature: Hex } };

/** What the coordinator sees: a narrow request interface, never a key. */
/**
 * What the settlement chain says about the authorization of one prepared payment, from the signer's own independent
 * audit: `used` (it executed), `live` (issued, not used, still within validBefore by CHAIN time), `dead` (issued, not
 * used, chain time past validBefore: it can never execute) or `never-issued` (the signer holds no signature for it).
 */
export type AuthorizationStatus = "used" | "live" | "dead" | "never-issued";

export interface PayerSigner {
  readonly kind: "in-process-sandbox" | "isolated-process";
  sign(req: SignRequest, o: { timeoutMs: number; signal?: AbortSignal }): Promise<SignedResult>;
  /** Independent chain evidence for interrupted-flow recovery; absent when the signer cannot provide it. */
  authorizationStatus?(nonce: Hex): Promise<AuthorizationStatus>;
}

/**
 * Default single-process sandbox signer. The coordinator process holds this key, so the in-path guard is the
 * only control and the out-of-path bypass in docs/security/SIGNER_BOUNDARY.md still applies. Use the isolated
 * payer-signer process for any configuration claiming coordinator-compromise resistance.
 */
export class LocalPayerSigner implements PayerSigner {
  readonly kind = "in-process-sandbox" as const;
  constructor(private readonly account: LocalAccount | undefined) {}
  async sign(req: SignRequest): Promise<SignedResult> {
    if (!this.account) throw new SignerRefused("UNAVAILABLE", "no payer signer configured");
    return { signature: await signReturnedTypedData(this.account, req.prepared.eip712) };
  }
}
