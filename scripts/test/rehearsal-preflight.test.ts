import { describe, expect, it } from "vitest";
import { REHEARSAL_OPS, type RehearsalOp, rehearsalRequirements } from "../lib/rehearsal-preflight";

const gwei = 1_000_000_000n;
const l1 = (value: bigint | null, fresh = true) =>
  new Map<RehearsalOp, bigint | null>(
    REHEARSAL_OPS.filter((o) => fresh || o.phase === "run").map((o) => [o, value] as const),
  );
const rich = { address: "0x1", balanceWei: 10n ** 18n };

describe("rehearsal preflight requirements", () => {
  it("an existing deployment needs only the originating institution's attest + settle", () => {
    const roles = rehearsalRequirements({
      fresh: false,
      gasPriceWei: gwei,
      bufferPercent: 100,
      l1FeeWei: l1(0n, false),
      balances: { instHangang: rich },
    });
    expect(roles.map((r) => r.role)).toEqual(["instHangang"]);
    expect(roles[0]?.l2GasUnits).toBe((428_638n + 172_301n).toString());
    expect(roles[0]?.ok).toBe(true);
  });
  it("applies the buffer to L2 execution and quoted L1 fees, rounding up", () => {
    const [hangang] = rehearsalRequirements({
      fresh: false,
      gasPriceWei: 3n,
      bufferPercent: 150,
      l1FeeWei: l1(1n, false),
      balances: {},
    });
    // (600939 × 3 + 2) × 1.5 = 2704228.5 → 2704229
    expect(hangang?.requiredWei).toBe("2704229");
  });
  it("never treats an unknown wallet, an unavailable L1 quote or a short balance as sufficient", () => {
    const base = { fresh: true, gasPriceWei: gwei, bufferPercent: 200 };
    const unknown = rehearsalRequirements({ ...base, l1FeeWei: l1(0n), balances: {} });
    expect(unknown.every((r) => !r.ok)).toBe(true);
    const noQuote = rehearsalRequirements({
      ...base,
      l1FeeWei: l1(null),
      balances: { deployer: rich, instHangang: rich, instHarbour: rich, regulator: rich },
    });
    expect(noQuote.every((r) => !r.ok && r.l1Wei === null)).toBe(true);
    const short = rehearsalRequirements({
      ...base,
      l1FeeWei: l1(0n),
      balances: { instHangang: { address: "0x2", balanceWei: 2_000_000n * gwei } },
    });
    expect(short.find((r) => r.role === "instHangang")?.ok).toBe(false);
    expect(() => rehearsalRequirements({ ...base, bufferPercent: 90, l1FeeWei: l1(0n), balances: {} })).toThrow();
  });
});
