import { parseEther } from "viem";
import { describe, expect, it } from "vitest";
import { fundingPlan } from "../lib/funding-plan";

const zero = { instHangang: 0n, instHarbour: 0n, regulator: 0n };
const rich = parseEther("18.41");
const base = { balances: zero, deployerBalanceWei: rich, gasReserveWei: parseEther("0.1") };

describe("role funding plan (mainnet safety)", () => {
  it("funds only the named roles, up to their targets", () => {
    const p = fundingPlan({ ...base, chainId: 177, amounts: "instHangang=3.2,instHarbour=0.4" });
    expect(p.lines.map((l) => [l.role, l.sendWei])).toEqual([
      ["instHangang", parseEther("3.2")],
      ["instHarbour", parseEther("0.4")],
    ]);
    expect(p.totalSendWei).toBe(parseEther("3.6"));
  });

  it("a re-run after a partial failure sends nothing twice", () => {
    const balances = { instHangang: parseEther("3.2"), instHarbour: parseEther("0.1"), regulator: 0n };
    const p = fundingPlan({
      ...base,
      balances,
      chainId: 177,
      amounts: "instHangang=3.2,instHarbour=0.4,regulator=0.2",
    });
    expect(p.lines.map((l) => l.sendWei)).toEqual([0n, parseEther("0.3"), parseEther("0.2")]);
  });

  it("has no implicit default and needs explicit per-role targets on chain 177", () => {
    expect(() => fundingPlan({ ...base, chainId: 133 })).toThrow(/explicit target/);
    expect(() => fundingPlan({ ...base, chainId: 177, amount: "2" })).toThrow(/chain 177/);
    expect(fundingPlan({ ...base, chainId: 133, amount: "0.01" }).lines).toHaveLength(3);
  });

  it("refuses malformed, duplicated or mixed amounts", () => {
    for (const amounts of ["deployer=1", "instHangang=1e3", "instHangang=1=2", "instHangang=1,instHangang=2", ","])
      expect(() => fundingPlan({ ...base, chainId: 177, amounts }), amounts).toThrow();
    expect(() => fundingPlan({ ...base, chainId: 133, amount: "1", amounts: "regulator=1" })).toThrow(/either/);
  });

  it("refuses before sending anything when the deployer cannot cover the whole plan", () => {
    expect(() =>
      fundingPlan({ ...base, deployerBalanceWei: parseEther("3.65"), chainId: 177, amounts: "instHangang=3.6" }),
    ).toThrow(/nothing was sent/);
  });
});
