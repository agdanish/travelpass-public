import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Approval, FlowEvent } from "@travelpass/core";

/**
 * SQLite persistence (SDD §6.10) on Node's built-in `node:sqlite` (no native build).
 * JSON columns hold structured payloads; bigints are stored as decimal strings.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, scenario TEXT NOT NULL, state TEXT NOT NULL, reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS flow_events (flow_id TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY (flow_id, seq));
CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, flow_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
  created_at TEXT NOT NULL, decided_at TEXT, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tr_sessions (record_id TEXT NOT NULL, institution_id TEXT NOT NULL, json TEXT NOT NULL,
  updated_at TEXT NOT NULL, PRIMARY KEY (record_id, institution_id));
CREATE TABLE IF NOT EXISTS hsp_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, flow_id TEXT, tool TEXT NOT NULL, at TEXT NOT NULL,
  json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chain_txs (hash TEXT PRIMARY KEY, chain_id INTEGER NOT NULL, kind TEXT NOT NULL, record_id TEXT,
  flow_id TEXT, at TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nonces_used (nonce TEXT PRIMARY KEY, flow_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS velocity (originator TEXT NOT NULL, beneficiary TEXT NOT NULL, at_ms INTEGER NOT NULL,
  amount_usd6 TEXT NOT NULL, record_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS regulator_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, record_id TEXT NOT NULL, at TEXT NOT NULL,
  who TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hsp_payments (flow_id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS authorization_reservations (
  flow_id TEXT PRIMARY KEY, record_id TEXT NOT NULL UNIQUE, payer TEXT NOT NULL, amount_usd6 TEXT NOT NULL,
  status TEXT NOT NULL, binding TEXT, version INTEGER NOT NULL DEFAULT 0, authority_key TEXT NOT NULL DEFAULT '',
  authority_version INTEGER NOT NULL DEFAULT 0, updated_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS controlled_actions (
  flow_id TEXT NOT NULL, phase TEXT NOT NULL, binding TEXT NOT NULL, at_ms INTEGER NOT NULL,
  PRIMARY KEY (flow_id, phase, binding));
CREATE TABLE IF NOT EXISTS authority_states (key TEXT PRIMARY KEY, version INTEGER NOT NULL, revoked INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS flow_requests (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS anchor_recoveries (record_id TEXT PRIMARY KEY, flow_id TEXT NOT NULL, status TEXT NOT NULL,
  started_ms INTEGER NOT NULL, settle_tx TEXT);
CREATE TABLE IF NOT EXISTS vendor_orders (order_id TEXT PRIMARY KEY, institution TEXT NOT NULL, vendor TEXT NOT NULL,
  payment_request_id TEXT NOT NULL, record_id TEXT NOT NULL, digest TEXT NOT NULL, hsp_flow_id TEXT NOT NULL,
  expires_ms INTEGER NOT NULL, noted_ms INTEGER NOT NULL, json TEXT NOT NULL,
  UNIQUE (institution, payment_request_id), UNIQUE (institution, record_id));
`;

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
export const toJson = (v: unknown) => JSON.stringify(v, replacer);

export type FlowRow = {
  id: string;
  scenario: string;
  state: string;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
  data: Record<string, unknown>;
};

export type VendorOrderRow = {
  orderId: string;
  institution: string;
  vendor: string;
  paymentRequestId: string;
  recordId: string;
  digest: string;
  hspFlowId: string;
  expiresMs: number;
  notedMs: number;
  signed: unknown;
};

export class Store {
  readonly db: DatabaseSync;

  constructor(file = ":memory:") {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }

  // ---- flows
  /** The stored result of an idempotent request, or null; throws when the key was used for a different request. */
  idempotentPrevious<T>(key: string, fingerprint: string): T | null {
    const previous = this.db.prepare("SELECT fingerprint,json FROM flow_requests WHERE key=?").get(key) as
      | { fingerprint: string; json: string }
      | undefined;
    if (!previous) return null;
    if (previous.fingerprint !== fingerprint) throw new Error("idempotency key reused for a different request");
    return JSON.parse(previous.json) as T;
  }

  idempotentRequest<T>(key: string, fingerprint: string, create: () => T): T {
    return this.transaction(() => {
      const previous = this.db.prepare("SELECT fingerprint,json FROM flow_requests WHERE key=?").get(key) as
        | { fingerprint: string; json: string }
        | undefined;
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new Error("idempotency key reused for a different request");
        return JSON.parse(previous.json) as T;
      }
      const result = create();
      this.db
        .prepare("INSERT INTO flow_requests (key,fingerprint,json) VALUES (?,?,?)")
        .run(key, fingerprint, toJson(result));
      return result;
    });
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** All outstanding authorizations count, including across midnight. Settled records count on their settlement day. */
  budgetUsed(payer: string, now: Date, excludingFlow = ""): bigint {
    const day = new Date(now);
    day.setUTCHours(0, 0, 0, 0);
    const rows = this.db
      .prepare(`SELECT amount_usd6 FROM authorization_reservations
      WHERE payer = ? AND flow_id != ? AND (status IN ('held','signed','submitted') OR (status = 'settled' AND updated_ms >= ?))`)
      .all(payer.toLowerCase(), excludingFlow, day.getTime()) as { amount_usd6: string }[];
    // Preserve conservative accounting for historical v1 records, without counting a v2 reservation twice.
    const legacy = this.db
      .prepare(`SELECT amount_usd6 FROM velocity WHERE originator = ? AND at_ms >= ?
      AND record_id NOT IN (SELECT record_id FROM authorization_reservations)`)
      .all(payer.toLowerCase(), day.getTime()) as { amount_usd6: string }[];
    return [...rows, ...legacy].reduce((sum, r) => sum + BigInt(r.amount_usd6), 0n);
  }

  reserveBudget(i: {
    flowId: string;
    recordId: string;
    payer: string;
    amountUsd6: bigint;
    dailyBudgetUsd6: bigint;
    now: Date;
  }) {
    return this.transaction(() => {
      const existing = this.reservation(i.flowId);
      if (existing) {
        if (
          existing.payer !== i.payer.toLowerCase() ||
          existing.record_id !== i.recordId ||
          BigInt(existing.amount_usd6) !== i.amountUsd6 ||
          existing.status === "released"
        )
          throw new Error("reservation identity or amount changed");
        return;
      }
      if (i.amountUsd6 <= 0n || this.budgetUsed(i.payer, i.now) + i.amountUsd6 > i.dailyBudgetUsd6)
        throw new Error("daily budget cannot cover concurrent authorization reservations");
      this.db
        .prepare(
          `INSERT INTO authorization_reservations (flow_id,record_id,payer,amount_usd6,status,updated_ms) VALUES (?,?,?,?, 'held',?)`,
        )
        .run(i.flowId, i.recordId, i.payer.toLowerCase(), i.amountUsd6.toString(), i.now.getTime());
    });
  }

  reservation(flowId: string) {
    return this.db.prepare("SELECT * FROM authorization_reservations WHERE flow_id = ?").get(flowId) as
      | {
          flow_id: string;
          record_id: string;
          payer: string;
          amount_usd6: string;
          status: string;
          binding: string;
          version: number;
          authority_key: string;
          authority_version: number;
        }
      | undefined;
  }

  authorityState(key: string): { version: number; revoked: boolean } {
    const r = this.db.prepare("SELECT version,revoked FROM authority_states WHERE key = ?").get(key) as
      | { version: number; revoked: number }
      | undefined;
    return { version: r?.version ?? 0, revoked: r?.revoked === 1 };
  }

  /** Local authority withdrawal. It cannot invalidate an already-issued token authorization on another chain. */
  revokeAuthority(key: string) {
    this.db
      .prepare(`INSERT INTO authority_states (key,version,revoked) VALUES (?,1,1)
      ON CONFLICT(key) DO UPDATE SET version = version + 1, revoked = 1`)
      .run(key);
    return this.authorityState(key);
  }

  bindBudget(
    flowId: string,
    binding: string,
    authorityVersion: number,
    authorityKey = "",
    debit?: { amountUsd6: bigint; dailyBudgetUsd6: bigint; now: Date },
  ): number {
    return this.transaction(() => {
      const r = this.reservation(flowId);
      const a = this.authorityState(authorityKey);
      if (r?.status !== "held" || a.revoked || a.version !== authorityVersion)
        throw new Error("authorization reservation unavailable or authority revoked");
      const amount = debit?.amountUsd6 ?? BigInt(r.amount_usd6);
      if (amount <= 0n || (debit && this.budgetUsed(r.payer, debit.now, flowId) + amount > debit.dailyBudgetUsd6))
        throw new Error("daily budget cannot cover exact quoted debit including fees");
      const version = Number(r.version) + 1;
      this.db
        .prepare(
          `UPDATE authorization_reservations SET binding=?, version=?, authority_key=?, authority_version=?,amount_usd6=? WHERE flow_id=?`,
        )
        .run(binding, version, authorityKey, authorityVersion, amount.toString(), flowId);
      return version;
    });
  }

  /** Durable, single-use signing/submission claims. An uncertain signed action is never automatically retried or refunded. */
  claimAction(
    flowId: string,
    phase: "sign" | "submit",
    binding: string,
    version: number,
    nonce: string,
    now: Date,
  ): number {
    return this.transaction(() => {
      const r = this.reservation(flowId);
      const a = this.authorityState(r?.authority_key ?? "");
      if (
        !r ||
        r.binding !== binding ||
        Number(r.version) !== version ||
        r.status !== (phase === "sign" ? "held" : "signed") ||
        a.revoked ||
        a.version !== r.authority_version
      )
        throw new Error("stale, revoked or mismatched authorization binding/claim");
      if (phase === "sign" && !this.useNonce(nonce, flowId)) throw new Error("authorization nonce already claimed");
      if (phase === "submit" && this.nonceOwner(nonce) !== flowId)
        throw new Error("authorization nonce belongs to another flow");
      this.db
        .prepare("INSERT INTO controlled_actions (flow_id,phase,binding,at_ms) VALUES (?,?,?,?)")
        .run(flowId, phase, binding, now.getTime());
      this.db
        .prepare("UPDATE authorization_reservations SET status=?,version=version+1,updated_ms=? WHERE flow_id=?")
        .run(phase === "sign" ? "signed" : "submitted", now.getTime(), flowId);
      return version + 1;
    });
  }

  nonceOwner(nonce: string): string | null {
    const r = this.db.prepare("SELECT flow_id FROM nonces_used WHERE nonce=?").get(nonce.toLowerCase()) as
      | { flow_id: string }
      | undefined;
    return r?.flow_id ?? null;
  }

  releaseBudget(flowId: string) {
    this.db
      .prepare(
        "UPDATE authorization_reservations SET status='released',version=version+1 WHERE flow_id=? AND status='held'",
      )
      .run(flowId);
  }

  settleBudget(flowId: string, now: Date) {
    this.db
      .prepare(
        "UPDATE authorization_reservations SET status='settled',version=version+1,updated_ms=? WHERE flow_id=? AND status IN ('signed','submitted')",
      )
      .run(now.getTime(), flowId);
  }

  upsertFlow(f: Omit<FlowRow, "updatedAt"> & { updatedAt?: string }) {
    this.db
      .prepare(
        `INSERT INTO flows (id, scenario, state, reason, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET state = excluded.state, reason = excluded.reason, updated_at = excluded.updated_at, data = excluded.data`,
      )
      .run(
        f.id,
        f.scenario,
        f.state,
        f.reason ?? null,
        f.createdAt,
        f.updatedAt ?? new Date().toISOString(),
        toJson(f.data),
      );
  }
  getFlow(id: string): FlowRow | null {
    const r = this.db.prepare("SELECT * FROM flows WHERE id = ?").get(id) as Record<string, string> | undefined;
    return r ? this.rowToFlow(r) : null;
  }
  listFlows(limit = 50): FlowRow[] {
    return (
      this.db.prepare("SELECT * FROM flows ORDER BY created_at DESC LIMIT ?").all(limit) as Record<string, string>[]
    ).map((r) => this.rowToFlow(r));
  }
  private rowToFlow(r: Record<string, string>): FlowRow {
    return {
      id: r.id as string,
      scenario: r.scenario as string,
      state: r.state as string,
      reason: (r.reason as string | null) ?? null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
      data: JSON.parse(r.data as string),
    };
  }

  // ---- events
  addEvent(e: FlowEvent) {
    this.db
      .prepare("INSERT INTO flow_events (flow_id, seq, at, json) VALUES (?, ?, ?, ?)")
      .run(e.flowId, e.seq, e.at, toJson(e));
  }
  events(flowId: string): FlowEvent[] {
    return (
      this.db.prepare("SELECT json FROM flow_events WHERE flow_id = ? ORDER BY seq").all(flowId) as { json: string }[]
    ).map((r) => JSON.parse(r.json));
  }
  nextSeq(flowId: string): number {
    const r = this.db.prepare("SELECT MAX(seq) m FROM flow_events WHERE flow_id = ?").get(flowId) as {
      m: number | null;
    };
    return (r.m ?? 0) + 1;
  }

  // ---- approvals
  saveApproval(a: Approval) {
    this.db
      .prepare(
        `INSERT INTO approvals (id, flow_id, kind, status, created_at, decided_at, json) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, decided_at = excluded.decided_at, json = excluded.json`,
      )
      .run(a.id, a.flowId, a.kind, a.status, a.createdAt, a.decidedAt ?? null, toJson(a));
  }
  approvals(filter: { status?: string; flowId?: string } = {}): Approval[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.status) {
      where.push("status = ?");
      args.push(filter.status);
    }
    if (filter.flowId) {
      where.push("flow_id = ?");
      args.push(filter.flowId);
    }
    const sql = `SELECT json FROM approvals ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at`;
    return (this.db.prepare(sql).all(...args) as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  // ---- travel rule sessions (per record, per institution)
  saveSession(recordId: string, institutionId: string, data: unknown) {
    this.db
      .prepare(
        `INSERT INTO tr_sessions (record_id, institution_id, json, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(record_id, institution_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      )
      .run(recordId.toLowerCase(), institutionId, toJson(data), new Date().toISOString());
  }
  session<T = Record<string, unknown>>(recordId: string, institutionId: string): T | null {
    const r = this.db
      .prepare("SELECT json FROM tr_sessions WHERE record_id = ? AND institution_id = ?")
      .get(recordId.toLowerCase(), institutionId) as { json: string } | undefined;
    return r ? (JSON.parse(r.json) as T) : null;
  }

  // ---- vendor orders noted at the vendor's institution (durable replay tracking)
  /**
   * Atomically notes a vendor-signed order: one row per order id, at most one order per (institution, payment
   * request) and per (institution, record). Re-noting the identical order (same id, digest, vendor, payment request,
   * record and HSP flow) is an idempotent retry and returns "retry"; any other overlap is a replay and throws.
   */
  noteVendorOrder(o: VendorOrderRow): "noted" | "retry" {
    return this.transaction(() => {
      const rows = this.db
        .prepare(
          `SELECT order_id, institution, vendor, payment_request_id, record_id, digest, hsp_flow_id FROM vendor_orders
           WHERE order_id = ? OR (institution = ? AND (payment_request_id = ? OR record_id = ?))`,
        )
        .all(o.orderId.toLowerCase(), o.institution, o.paymentRequestId, o.recordId.toLowerCase()) as Record<
        string,
        string
      >[];
      if (rows.length > 0) {
        const r = rows[0];
        const same =
          rows.length === 1 &&
          r?.order_id === o.orderId.toLowerCase() &&
          r.institution === o.institution &&
          r.vendor === o.vendor &&
          r.payment_request_id === o.paymentRequestId &&
          r.record_id === o.recordId.toLowerCase() &&
          r.digest === o.digest.toLowerCase() &&
          r.hsp_flow_id === o.hspFlowId;
        if (!same) throw new Error("this order, payment request or record already has a noted vendor order (replay)");
        return "retry";
      }
      this.db
        .prepare(
          `INSERT INTO vendor_orders (order_id, institution, vendor, payment_request_id, record_id, digest, hsp_flow_id,
           expires_ms, noted_ms, json) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          o.orderId.toLowerCase(),
          o.institution,
          o.vendor,
          o.paymentRequestId,
          o.recordId.toLowerCase(),
          o.digest.toLowerCase(),
          o.hspFlowId,
          o.expiresMs,
          o.notedMs,
          toJson(o.signed),
        );
      return "noted";
    });
  }
  vendorOrder<T = unknown>(institution: string, paymentRequestId: string) {
    const r = this.db
      .prepare(
        "SELECT record_id, expires_ms, hsp_flow_id, json FROM vendor_orders WHERE institution = ? AND payment_request_id = ?",
      )
      .get(institution, paymentRequestId) as
      | { record_id: string; expires_ms: number; hsp_flow_id: string; json: string }
      | undefined;
    return r
      ? {
          recordId: r.record_id,
          expiresMs: Number(r.expires_ms),
          hspFlowId: r.hsp_flow_id,
          signed: JSON.parse(r.json) as T,
        }
      : null;
  }

  // ---- hsp / chain / nonces / velocity / access log
  addHspCall(flowId: string | null, tool: string, data: unknown) {
    this.db
      .prepare("INSERT INTO hsp_calls (flow_id, tool, at, json) VALUES (?, ?, ?, ?)")
      .run(flowId, tool, new Date().toISOString(), toJson(data));
  }
  hspCalls(flowId: string) {
    return (
      this.db.prepare("SELECT tool, at, json FROM hsp_calls WHERE flow_id = ? ORDER BY id").all(flowId) as {
        tool: string;
        at: string;
        json: string;
      }[]
    ).map((r) => ({ tool: r.tool, at: r.at, ...JSON.parse(r.json) }));
  }
  saveHspPayment(flowId: string, data: unknown) {
    this.db
      .prepare(
        `INSERT INTO hsp_payments (flow_id, json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(flow_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      )
      .run(flowId, toJson(data), new Date().toISOString());
  }
  hspPayments(): Record<string, unknown>[] {
    // newest first
    return (this.db.prepare("SELECT json FROM hsp_payments ORDER BY updated_at DESC").all() as { json: string }[]).map(
      (r) => JSON.parse(r.json),
    );
  }
  addChainTx(t: { hash: string; chainId: number; kind: string; recordId?: string; flowId?: string; data?: unknown }) {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO chain_txs (hash, chain_id, kind, record_id, flow_id, at, json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        t.hash,
        t.chainId,
        t.kind,
        t.recordId ?? null,
        t.flowId ?? null,
        new Date().toISOString(),
        toJson(t.data ?? {}),
      );
  }
  chainTxs(filter: { recordId?: string; kind?: string } = {}) {
    const rows = this.db.prepare("SELECT * FROM chain_txs ORDER BY at").all() as Record<string, string | number>[];
    return rows
      .filter((r) => (!filter.recordId || r.record_id === filter.recordId) && (!filter.kind || r.kind === filter.kind))
      .map((r) => ({
        hash: r.hash,
        chainId: r.chain_id,
        kind: r.kind,
        recordId: r.record_id,
        flowId: r.flow_id,
        at: r.at,
        ...JSON.parse(String(r.json)),
      }));
  }
  useNonce(nonce: string, flowId: string): boolean {
    const r = this.db
      .prepare("INSERT OR IGNORE INTO nonces_used (nonce, flow_id, at) VALUES (?, ?, ?)")
      .run(nonce.toLowerCase(), flowId, new Date().toISOString());
    return Number(r.changes) === 1;
  }
  nonceUsed(nonce: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM nonces_used WHERE nonce = ?").get(nonce.toLowerCase());
  }
  addVelocity(originator: string, beneficiary: string, atMs: number, amountUsd6: bigint, recordId: string) {
    this.db
      .prepare("INSERT INTO velocity (originator, beneficiary, at_ms, amount_usd6, record_id) VALUES (?, ?, ?, ?, ?)")
      .run(originator.toLowerCase(), beneficiary.toLowerCase(), atMs, amountUsd6.toString(), recordId);
  }
  velocity(originator: string, beneficiary: string, sinceMs: number) {
    return (
      this.db
        .prepare(
          "SELECT at_ms, amount_usd6 FROM velocity WHERE originator = ? AND beneficiary = ? AND at_ms >= ? ORDER BY at_ms",
        )
        .all(originator.toLowerCase(), beneficiary.toLowerCase(), sinceMs) as { at_ms: number; amount_usd6: string }[]
    ).map((r) => ({
      atMs: Number(r.at_ms),
      amountUsd6: BigInt(r.amount_usd6),
    }));
  }
  spentSince(originator: string, sinceMs: number): bigint {
    const rows = this.db
      .prepare("SELECT amount_usd6 FROM velocity WHERE originator = ? AND at_ms >= ?")
      .all(originator.toLowerCase(), sinceMs) as {
      amount_usd6: string;
    }[];
    return rows.reduce((s, r) => s + BigInt(r.amount_usd6), 0n);
  }
  logRegulatorAccess(recordId: string, who: string, data: unknown) {
    this.db
      .prepare("INSERT INTO regulator_access_log (record_id, at, who, json) VALUES (?, ?, ?, ?)")
      .run(recordId, new Date().toISOString(), who, toJson(data));
  }
  regulatorAccessLog() {
    return (
      this.db.prepare("SELECT record_id, at, who, json FROM regulator_access_log ORDER BY id DESC").all() as Record<
        string,
        string
      >[]
    ).map((r) => ({ recordId: r.record_id, at: r.at, who: r.who, ...JSON.parse(r.json as string) }));
  }
  setKv(key: string, value: unknown) {
    this.db
      .prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, toJson(value));
  }
  getKv<T>(key: string): T | null {
    const r = this.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as T) : null;
  }

  /**
   * Atomic single-writer claim for a settlement-anchor recovery. "claimed": this caller may proceed; "busy": another
   * recovery holds a live lease; "anchored": already done. A failed or lease-expired claim can be taken over.
   */
  claimAnchorRecovery(recordId: string, flowId: string, nowMs: number, leaseMs: number): number | "busy" | "anchored" {
    const id = recordId.toLowerCase();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT status, started_ms FROM anchor_recoveries WHERE record_id = ?").get(id) as
        | { status: string; started_ms: number }
        | undefined;
      let result: number | "busy" | "anchored";
      if (row?.status === "anchored") result = "anchored";
      else if (row?.status === "in-progress" && row.started_ms > nowMs - leaseMs) result = "busy";
      else {
        this.db
          .prepare(
            `INSERT INTO anchor_recoveries (record_id, flow_id, status, started_ms) VALUES (?, ?, 'in-progress', ?)
             ON CONFLICT(record_id) DO UPDATE SET flow_id = excluded.flow_id, status = 'in-progress', started_ms = excluded.started_ms`,
          )
          .run(id, flowId, nowMs);
        result = nowMs; // fencing token: only this claim may finish it
      }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  /**
   * Fenced completion. "anchored" is final and always wins (it reflects the ledger). "failed" releases only the claim
   * whose token matches and only while it is still in progress, so a late loser cannot free a newer holder's claim.
   */
  finishAnchorRecovery(
    recordId: string,
    flowId: string,
    status: "anchored" | "failed",
    settleTx: string | null,
    token?: number,
  ) {
    const id = recordId.toLowerCase();
    if (status === "anchored") {
      this.db
        .prepare(
          `INSERT INTO anchor_recoveries (record_id, flow_id, status, started_ms, settle_tx) VALUES (?, ?, 'anchored', ?, ?)
           ON CONFLICT(record_id) DO UPDATE SET status = 'anchored', settle_tx = COALESCE(excluded.settle_tx, settle_tx)`,
        )
        .run(id, flowId, Date.now(), settleTx);
      return;
    }
    this.db
      .prepare(
        "UPDATE anchor_recoveries SET status = 'failed' WHERE record_id = ? AND status = 'in-progress' AND started_ms = ?",
      )
      .run(id, token ?? -1);
  }
  anchorRecovery(recordId: string) {
    return (
      (this.db
        .prepare("SELECT flow_id, status, started_ms, settle_tx FROM anchor_recoveries WHERE record_id = ?")
        .get(recordId.toLowerCase()) as
        | { flow_id: string; status: string; started_ms: number; settle_tx: string | null }
        | undefined) ?? null
    );
  }
}
