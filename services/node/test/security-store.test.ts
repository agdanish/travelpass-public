import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "../src/store";

describe("transactional authorization reservations", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  const reservation = (flowId: string, amountUsd6 = 600_000n) => ({
    flowId,
    recordId: `record-${flowId}`,
    payer: "test-payer",
    amountUsd6,
    dailyBudgetUsd6: 1_000_000n,
    now,
  });

  it("two database connections cannot both reserve the same remaining daily budget", () => {
    const file = join(mkdtempSync(join(tmpdir(), "travelpass-reservation-")), "store.db");
    const first = new Store(file);
    const second = new Store(file);
    try {
      first.reserveBudget(reservation("one"));
      expect(() => second.reserveBudget(reservation("two"))).toThrow(/budget/);
      expect(second.budgetUsed("test-payer", now)).toBe(600_000n);
      first.releaseBudget("one");
      expect(() => second.reserveBudget(reservation("two"))).not.toThrow();
    } finally {
      first.db.close();
      second.db.close();
    }
  });

  it("binding the full quoted debit atomically includes fees and rolls back when capacity is insufficient", () => {
    const store = new Store();
    try {
      store.reserveBudget(reservation("one", 500_000n));
      store.reserveBudget(reservation("two", 500_000n));
      const debit = { amountUsd6: 500_150n, dailyBudgetUsd6: 1_000_000n, now };
      expect(() => store.bindBudget("one", "binding", 0, "", debit)).toThrow("exact quoted debit");
      expect(store.reservation("one")?.amount_usd6).toBe("500000");
      store.releaseBudget("two");
      store.bindBudget("one", "binding", 0, "", debit);
      expect(store.budgetUsed("test-payer", now)).toBe(500_150n);
      expect(() => store.reserveBudget(reservation("three", 500_000n))).toThrow("budget");
    } finally {
      store.db.close();
    }
  });

  it("a signed authorization stays reserved after decline, failure, midnight, and process restart", () => {
    const file = join(mkdtempSync(join(tmpdir(), "travelpass-signed-")), "store.db");
    const store = new Store(file);
    store.reserveBudget(reservation("one"));
    const version = store.bindBudget("one", "binding", 0);
    store.claimAction("one", "sign", "binding", version, "nonce", now);
    store.releaseBudget("one");
    store.db.close();
    const reopened = new Store(file);
    try {
      expect(reopened.budgetUsed("test-payer", new Date("2026-11-27T12:00:00Z"))).toBe(600_000n);
      expect(() => reopened.reserveBudget({ ...reservation("two"), now: new Date("2026-11-27T12:00:00Z") })).toThrow(
        /budget/,
      );
    } finally {
      reopened.db.close();
    }
  });

  it("binding versions, nonces and sign/submit claims are single-use", () => {
    const store = new Store();
    try {
      store.reserveBudget(reservation("one", 400_000n));
      store.reserveBudget(reservation("two", 400_000n));
      const v = store.bindBudget("one", "binding", 0);
      expect(() => store.claimAction("one", "sign", "mutated", v, "nonce", now)).toThrow(/binding/);
      const signedVersion = store.claimAction("one", "sign", "binding", v, "nonce", now);
      expect(() => store.claimAction("one", "sign", "binding", v, "nonce", now)).toThrow();
      const other = store.bindBudget("two", "other", 0);
      expect(() => store.claimAction("two", "sign", "other", other, "nonce", now)).toThrow(/nonce/);
      store.claimAction("one", "submit", "binding", signedVersion, "nonce", now);
      expect(() => store.claimAction("one", "submit", "binding", signedVersion, "nonce", now)).toThrow();
    } finally {
      store.db.close();
    }
  });
});
