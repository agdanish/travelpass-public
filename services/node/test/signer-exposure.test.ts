import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Address, Hex, PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { type PayerSignerTrust, PayerSigningBoundary, SignerStore } from "../src/payer-signer";

/** F6: the daily cap counts earlier days' unreconciled authorizations; only chain evidence releases them. */
const account = privateKeyToAccount(`0x${"11".repeat(32)}` as Hex);
const payer = account.address;
const to = "0x2222222222222222222222222222222222222222" as Address;
const token = "0x3333333333333333333333333333333333333333" as Address;
const hex = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const sig = `0x${"ab".repeat(65)}` as Hex;
const sign = async () => sig;
const slowSign = () => new Promise<Hex>((resolve) => setTimeout(() => resolve(sig), 30));
const at = (iso: string) => new Date(iso);
const sec = (iso: string) => BigInt(Math.floor(Date.parse(iso) / 1000));
const BUDGET = 1_000n;
const req = (n: number, value: bigint, now: Date, validBefore = sec("2026-11-27T23:59:00Z")) => ({
  digest: hex(n),
  nonce: hex(1000 + n),
  payer,
  to,
  value,
  validBefore,
  recordId: hex(5000 + n),
  dailyBudgetRaw: BUDGET,
  now,
});
const newFile = () => join(mkdtempSync(join(tmpdir(), "tp-exposure-")), "signer.db");
const DAY1 = "2026-11-27T23:59:30Z";
const DAY2 = "2026-11-28T00:00:30Z";
const DAY3 = "2026-11-29T12:00:00Z";

describe("F6: durable exposure accounting across UTC days", () => {
  it("issued before midnight, settled after: counted once, on its issuance day", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 700n, at(DAY1)), sign);
    // Outstanding after midnight: it still consumes the new day's allowance.
    expect(store.exposureRaw(payer, at(DAY2))).toEqual({ todayRaw: 0n, carriedRaw: 700n, totalRaw: 700n });
    await expect(store.reserveAndSign(req(2, 301n, at(DAY2)), sign)).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    });
    // It settles on DAY2: it now counts on DAY1 only, never on DAY2 (no double count).
    store.setState(req(1, 0n, at(DAY1)).nonce, "used", at(DAY2));
    expect(store.spentRaw(payer, at(DAY1))).toBe(700n);
    expect(store.spentRaw(payer, at(DAY2))).toBe(0n);
    await store.reserveAndSign(req(2, 1_000n, at(DAY2)), sign);
    expect(store.exposureRaw(payer, at(DAY2))).toEqual({ todayRaw: 1_000n, carriedRaw: 0n, totalRaw: 1_000n });
  });

  it("multiple outstanding authorizations across several days accumulate until reconciled", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 300n, at("2026-11-25T10:00:00Z")), sign);
    await store.reserveAndSign(req(2, 200n, at("2026-11-26T10:00:00Z")), sign);
    await store.reserveAndSign(req(3, 100n, at("2026-11-26T11:00:00Z")), sign);
    store.setState(req(3, 0n, at(DAY1)).nonce, "used");
    // Midnight releases nothing: 300 + 200 still outstanding; the used 100 counts only on 26 Nov.
    expect(store.exposureRaw(payer, at(DAY1))).toEqual({ todayRaw: 0n, carriedRaw: 500n, totalRaw: 500n });
    expect(store.spentRaw(payer, at("2026-11-26T23:00:00Z"))).toBe(600n);
    await store.reserveAndSign(req(4, 500n, at(DAY1)), sign); // exactly at the cap
    await expect(store.reserveAndSign(req(5, 1n, at(DAY1)), sign)).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    // Weeks later the never-reconciled ones still count.
    expect(store.exposureRaw(payer, at("2026-12-20T00:00:00Z")).carriedRaw).toBe(1_000n);
    store.setState(req(1, 0n, at(DAY1)).nonce, "expired-unused");
    store.setState(req(2, 0n, at(DAY1)).nonce, "used");
    expect(store.exposureRaw(payer, at(DAY2))).toEqual({ todayRaw: 0n, carriedRaw: 500n, totalRaw: 500n });
  });

  it("UTC boundary: 23:59:59.999 and 00:00:00.000 are different days; local time zones are irrelevant", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 400n, at("2026-11-27T23:59:59.999Z")), sign);
    await store.reserveAndSign(req(2, 400n, at("2026-11-28T00:00:00.000Z")), sign);
    expect(store.exposureRaw(payer, at("2026-11-28T00:00:00.000Z"))).toEqual({
      todayRaw: 400n,
      carriedRaw: 400n,
      totalRaw: 800n,
    });
    // The same instant written with an offset is the same UTC day.
    expect(store.spentRaw(payer, at("2026-11-28T01:00:00+01:00"))).toBe(800n);
    // A clock that steps back still counts the "future" row, whatever its state, except chain-proven expired-unused.
    store.setState(req(2, 0n, at(DAY2)).nonce, "used");
    expect(store.spentRaw(payer, at("2026-11-27T12:00:00Z"))).toBe(800n);
  });

  it("concurrency near the limit with carried exposure: only what fits is signed", async () => {
    const file = newFile();
    const seed = new SignerStore(file);
    await seed.reserveAndSign(req(1, 600n, at(DAY1)), sign);
    const a = new SignerStore(file);
    const b = new SignerStore(file);
    b.db.exec("PRAGMA busy_timeout = 0");
    const results = await Promise.allSettled([
      a.reserveAndSign(req(2, 400n, at(DAY2)), slowSign),
      b.reserveAndSign(req(3, 400n, at(DAY2)), slowSign),
      a.reserveAndSign(req(4, 400n, at(DAY2)), slowSign),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(seed.spentRaw(payer, at(DAY2))).toBe(1_000n);
    await expect(b.reserveAndSign(req(5, 1n, at(DAY2)), sign)).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  });

  it("duplicates and replays never reserve twice", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 300n, at(DAY1)), sign);
    // Same nonce on the next day, same digest, or same record: refused and nothing is added.
    await expect(store.reserveAndSign({ ...req(2, 300n, at(DAY2)), nonce: hex(1001) }, sign)).rejects.toMatchObject({
      code: "REPLAY",
    });
    await expect(store.reserveAndSign({ ...req(3, 300n, at(DAY2)), digest: hex(1) }, sign)).rejects.toThrow();
    await expect(store.reserveAndSign({ ...req(4, 300n, at(DAY2)), recordId: hex(5001) }, sign)).rejects.toMatchObject({
      code: "RECORD_ALREADY_SIGNED",
    });
    expect(store.issuedCount()).toBe(1);
    expect(store.spentRaw(payer, at(DAY2))).toBe(300n);
  });

  it("fee-inclusive raw amounts: the full message.value counts, one unit over is refused", async () => {
    const store = new SignerStore(newFile());
    // e.g. price 600 raw + 25 raw fee = 625 signed value.
    await store.reserveAndSign(req(1, 625n, at(DAY1)), sign);
    await expect(store.reserveAndSign(req(2, 376n, at(DAY2)), sign)).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    });
    await store.reserveAndSign(req(3, 375n, at(DAY2)), sign);
    expect(store.spentRaw(payer, at(DAY2))).toBe(1_000n);
  });

  it("restart with outstanding reservations: reopening the file keeps them; reconciliation after restart releases", async () => {
    const file = newFile();
    const first = new SignerStore(file);
    await first.reserveAndSign(req(1, 800n, at(DAY1)), sign);
    first.db.close();
    const second = new SignerStore(file);
    expect(second.spentRaw(payer, at(DAY3))).toBe(800n);
    await expect(second.reserveAndSign(req(2, 201n, at(DAY3)), sign)).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    });
    second.setState(req(1, 0n, at(DAY1)).nonce, "expired-unused", at(DAY3));
    second.db.close();
    const third = new SignerStore(file);
    expect(third.spentRaw(payer, at(DAY3))).toBe(0n);
    await third.reserveAndSign(req(2, 1_000n, at(DAY3)), sign);
  });

  it("expired-unused never overrides used; used is always recorded", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 500n, at(DAY1)), sign);
    store.setState(req(1, 0n, at(DAY1)).nonce, "used");
    store.setState(req(1, 0n, at(DAY1)).nonce, "expired-unused");
    expect(store.spentRaw(payer, at(DAY1))).toBe(500n);
  });

  it("migrates a signer.db created by the previous schema without losing or releasing rows", async () => {
    const file = newFile();
    const legacy = new DatabaseSync(file);
    legacy.exec(`CREATE TABLE issued (
        signing_digest TEXT PRIMARY KEY, nonce TEXT NOT NULL UNIQUE, payer TEXT NOT NULL, day TEXT NOT NULL,
        value_raw TEXT NOT NULL, record_id TEXT NOT NULL, to_addr TEXT NOT NULL, valid_before TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'issued', signature TEXT NOT NULL, issued_at TEXT NOT NULL);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    const ins = legacy.prepare(
      "INSERT INTO issued (signing_digest, nonce, payer, day, value_raw, record_id, to_addr, valid_before, state, signature, issued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    ins.run(hex(1), hex(1001), payer.toLowerCase(), "2026-11-20", "250", hex(5001), to, "1", "issued", sig, DAY1);
    ins.run(hex(2), hex(1002), payer.toLowerCase(), "2026-11-21", "300", hex(5002), to, "1", "used", sig, DAY1);
    legacy.close();
    const store = new SignerStore(file);
    const again = new SignerStore(file); // idempotent
    expect(store.meta("exposure_policy")).toBe(SignerStore.EXPOSURE_POLICY);
    const cols = (again.db.prepare("PRAGMA table_info(issued)").all() as { name: string }[]).map((c) => c.name);
    expect(cols.filter((c) => c === "reconciled_at")).toHaveLength(1);
    expect(store.issuedCount()).toBe(2);
    expect(store.exposureRaw(payer, at(DAY2))).toEqual({ todayRaw: 0n, carriedRaw: 250n, totalRaw: 250n });
  });
});

/** A fake settlement chain: block time, AuthorizationUsed/Transfer logs and authorizationState per nonce. */
function fakeChain(o: { chainTimeIso: string; used?: Set<string>; failState?: boolean; failBlock?: boolean }) {
  return {
    getBlock: async () => {
      if (o.failBlock) throw new Error("rpc unavailable");
      return { number: 10n, timestamp: sec(o.chainTimeIso) };
    },
    getLogs: async () => [],
    getChainId: async () => 31337,
    readContract: async (c: { functionName: string; args: [Address, Hex] }) => {
      if (o.failState) throw new Error("rpc unavailable");
      return o.used?.has(c.args[1].toLowerCase()) ?? false;
    },
  } as unknown as PublicClient;
}
function boundary(store: SignerStore, pub: PublicClient, nowIso: string) {
  const trust = { token, dailyBudgetRaw: BUDGET, maxPerPaymentRaw: BUDGET } as PayerSignerTrust;
  return new PayerSigningBoundary({
    payer: account,
    trust,
    store,
    registry: {} as never,
    ledger: {} as never,
    ledgerPub: pub,
    settlementPub: pub,
    now: () => at(nowIso),
    auditFromBlock: 0n,
  });
}

describe("F6: release only on chain evidence (reconciliation)", () => {
  const vb = sec("2026-11-28T00:00:00Z");

  it("expired by chain time and authorizationState false: released (confirmed expired-unused)", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 900n, at(DAY1), vb), sign);
    const b = boundary(store, fakeChain({ chainTimeIso: DAY2 }), DAY2);
    expect(b.spentTodayRaw()).toBe(900n);
    const report = await b.audit();
    expect(report.outstanding[0].releasable).toBe(true);
    expect(b.spentTodayRaw()).toBe(0n);
  });

  it("expired but state unknown (RPC unavailable): stays reserved", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 900n, at(DAY1), vb), sign);
    for (const chain of [{ failState: true }, { failBlock: true }]) {
      const b = boundary(store, fakeChain({ chainTimeIso: DAY3, ...chain }), DAY3);
      await expect(b.audit()).rejects.toThrow("rpc unavailable");
      expect(b.spentTodayRaw()).toBe(900n);
    }
  });

  it("local clock past validBefore but chain time not yet: stays reserved", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 900n, at(DAY1), vb), sign);
    const b = boundary(store, fakeChain({ chainTimeIso: "2026-11-27T23:59:59Z" }), DAY3);
    expect((await b.audit()).outstanding[0].releasable).toBe(false);
    expect(b.spentTodayRaw()).toBe(900n);
  });

  it("expired but nonce used on chain (debit outside the scanned range): never released", async () => {
    const store = new SignerStore(newFile());
    await store.reserveAndSign(req(1, 900n, at(DAY1), vb), sign);
    const b = boundary(store, fakeChain({ chainTimeIso: DAY3, used: new Set([hex(1001)]) }), DAY3);
    const report = await b.audit();
    expect(report.outstanding[0]).toMatchObject({ usedOnChain: true, releasable: false });
    expect(b.spentTodayRaw()).toBe(900n);
  });

  it("reconciliation after a restart releases only the proven-unused authorization", async () => {
    const file = newFile();
    const before = new SignerStore(file);
    await before.reserveAndSign(req(1, 400n, at(DAY1), vb), sign);
    await before.reserveAndSign(req(2, 500n, at(DAY1), vb), sign);
    before.db.close();
    const store = new SignerStore(file);
    const b = boundary(store, fakeChain({ chainTimeIso: DAY3, used: new Set([hex(1002)]) }), DAY3);
    expect(b.spentTodayRaw()).toBe(900n);
    await b.audit();
    expect(b.spentTodayRaw()).toBe(500n);
  });
});
