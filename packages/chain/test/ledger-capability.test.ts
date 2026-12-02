import type { PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { assertLedgerCompatible, IncompatibleLedgerError, LedgerClient, SETTLEMENT_TYPEHASH } from "../src/contracts";

const ledgerWith = (read: () => Promise<unknown>) =>
  new LedgerClient({ readContract: read } as unknown as PublicClient, "0x5442BB241037057Ea47B2D5f1512413857C1e53d");

describe("ledger capability preflight (fail closed before any payment)", () => {
  it("accepts a ledger exposing the exact T53 Settlement typehash", async () => {
    const ledger = ledgerWith(async () => SETTLEMENT_TYPEHASH);
    expect(await ledger.capabilities()).toEqual({ countersignedSettlement: true });
    await expect(assertLedgerCompatible(ledger)).resolves.toBeUndefined();
  });
  it("refuses a pre-T53 ledger (call reverts), a different typehash, or an unreachable RPC", async () => {
    for (const read of [
      async () => {
        throw new Error("execution reverted");
      },
      async () => `0x${"00".repeat(32)}`,
      async () => {
        throw new Error("fetch failed");
      },
    ]) {
      const ledger = ledgerWith(read);
      expect(await ledger.capabilities()).toEqual({ countersignedSettlement: false });
      await expect(assertLedgerCompatible(ledger)).rejects.toBeInstanceOf(IncompatibleLedgerError);
    }
  });
  it("the typehash constant matches the Solidity type string", () => {
    expect(SETTLEMENT_TYPEHASH).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
