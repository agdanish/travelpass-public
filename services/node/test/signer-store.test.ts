import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import { describe, expect, it } from "vitest";
import { SignerRefused, SignerStore } from "../src/payer-signer";

const payer = "0x1111111111111111111111111111111111111111" as Address;
const to = "0x2222222222222222222222222222222222222222" as Address;
const hex = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const sig = `0x${"ab".repeat(65)}` as Hex;
const req = (n: number, value: bigint, now = new Date("2026-11-27T10:00:00Z")) => ({
  digest: hex(n),
  nonce: hex(1000 + n),
  payer,
  to,
  value,
  validBefore: 1_800_000_000n,
  recordId: hex(5000 + n),
  dailyBudgetRaw: 1_000n,
  now,
});
const slowSign = () => new Promise<Hex>((resolve) => setTimeout(() => resolve(sig), 50));
const codeOf = (r: PromiseSettledResult<unknown>) =>
  r.status === "rejected" ? ((r.reason as SignerRefused).code ?? "SQLITE") : "signed";

describe("signer store: atomic one-use nonce and fee-inclusive budget", () => {
  it("concurrent requests on one connection cannot both consume capacity", async () => {
    const store = new SignerStore(join(mkdtempSync(join(tmpdir(), "tp-signer-")), "s.db"));
    const results = await Promise.allSettled([
      store.reserveAndSign(req(1, 600n), slowSign),
      store.reserveAndSign(req(2, 600n), slowSign),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(store.issuedCount()).toBe(1);
    expect(store.spentRaw(payer, new Date("2026-11-27T12:00:00Z"))).toBe(600n);
  });

  it("two connections to one database (as separate processes) cannot both consume capacity", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "tp-signer-")), "s.db");
    const a = new SignerStore(file);
    const b = new SignerStore(file);
    b.db.exec("PRAGMA busy_timeout = 0");
    const results = await Promise.allSettled([
      a.reserveAndSign(req(1, 600n), slowSign),
      b.reserveAndSign(req(2, 600n), slowSign),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(a.issuedCount()).toBe(1);
    // After the first commits, the second store sees the spend and refuses on budget.
    await expect(b.reserveAndSign(req(3, 600n), slowSign)).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  });

  it("refuses a reused nonce, exact budget overrun, and rolls back when signing fails", async () => {
    const store = new SignerStore(join(mkdtempSync(join(tmpdir(), "tp-signer-")), "s.db"));
    await store.reserveAndSign(req(1, 400n), slowSign);
    await expect(store.reserveAndSign({ ...req(2, 1n), nonce: req(1, 1n).nonce }, slowSign)).rejects.toMatchObject({
      code: "REPLAY",
    });
    await expect(store.reserveAndSign(req(3, 601n), slowSign)).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    await expect(
      store.reserveAndSign(req(4, 100n), async () => {
        throw new Error("hardware signer offline");
      }),
    ).rejects.toThrow("offline");
    expect(store.issuedCount()).toBe(1);
    expect(store.spentRaw(payer, req(1, 0n).now)).toBe(400n);
    await store.reserveAndSign(req(5, 600n), slowSign); // exactly at the cap is allowed
    expect(store.spentRaw(payer, req(1, 0n).now)).toBe(1_000n);
  });

  it("one clearance record yields at most one live authorization (finding F1)", async () => {
    const store = new SignerStore(join(mkdtempSync(join(tmpdir(), "tp-signer-")), "s.db"));
    await store.reserveAndSign(req(1, 100n), slowSign);
    // Fresh digest and nonce, same record: refused even though budget remains.
    const again = { ...req(2, 100n), recordId: req(1, 0n).recordId };
    await expect(store.reserveAndSign(again, slowSign)).rejects.toMatchObject({ code: "RECORD_ALREADY_SIGNED" });
    store.setState(req(1, 0n).nonce, "used");
    await expect(store.reserveAndSign(again, slowSign)).rejects.toMatchObject({ code: "RECORD_ALREADY_SIGNED" });
    // `used` is final: a later expired-unused claim cannot override it (F6), so the record stays paid.
    store.setState(req(1, 0n).nonce, "expired-unused");
    await expect(store.reserveAndSign(again, slowSign)).rejects.toMatchObject({ code: "RECORD_ALREADY_SIGNED" });
    // Only a chain-reconciled expired-unused authorization frees the record.
    await store.reserveAndSign(req(3, 100n), slowSign);
    const retry = { ...req(4, 100n), recordId: req(3, 0n).recordId };
    store.setState(req(3, 0n).nonce, "expired-unused");
    await expect(store.reserveAndSign(retry, slowSign)).resolves.toBe(sig);
    expect(store.issuedCount()).toBe(3);
  });

  it("releases capacity only for authorizations reconciled as expired-unused; never exports signatures", async () => {
    const store = new SignerStore(join(mkdtempSync(join(tmpdir(), "tp-signer-")), "s.db"));
    await store.reserveAndSign(req(1, 700n), slowSign);
    store.setState(req(1, 0n).nonce, "used");
    expect(store.spentRaw(payer, req(1, 0n).now)).toBe(700n);
    await store.reserveAndSign(req(2, 300n), slowSign);
    store.setState(req(2, 0n).nonce, "expired-unused");
    expect(store.spentRaw(payer, req(1, 0n).now)).toBe(700n);
    expect(JSON.stringify(store.issuedRecords())).not.toContain("abab");
    // A new UTC day starts a new window.
    expect(store.spentRaw(payer, new Date("2026-11-28T00:00:01Z"))).toBe(0n);
  });

  it("is a SignerRefused error type for refusals", async () => {
    const store = new SignerStore(join(mkdtempSync(join(tmpdir(), "tp-signer-")), "s.db"));
    const r = await Promise.allSettled([store.reserveAndSign(req(1, 2_000n), slowSign)]);
    expect(codeOf(r[0])).toBe("BUDGET_EXCEEDED");
    expect((r[0] as PromiseRejectedResult).reason).toBeInstanceOf(SignerRefused);
  });
});
