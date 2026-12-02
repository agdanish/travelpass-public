import { readFileSync, writeFileSync } from "node:fs";
import { formatEther, parseEther } from "viem";
import { arg } from "./lib";

/**
 * Read-only arithmetic over a `mainnet-budget.ts --oracle-live` report: how many additional functional
 * clearance/settlement anchors fit a given balance after the base plan, 30% retry contingency and a gas-price
 * stress multiplier. No RPC, key or transaction. Usage:
 * pnpm exec tsx scripts/mainnet-capacity.ts --report <budget.json> --balance 18.41 [--out <file>]
 */
type Line = { role: string; operation: string; gas: string; additionalFees?: { l1FeeWei: string | null } };
const report = JSON.parse(readFileSync(arg("report") ?? "", "utf8")) as { gasPriceWei: string; lines: Line[] };
const balance = parseEther(arg("balance") ?? "0");
const price = BigInt(report.gasPriceWei);
const cost = (l: Line, m: bigint) => (BigInt(l.gas) * price * m) / 100n + BigInt(l.additionalFees?.l1FeeWei ?? "0");
const sum = (ls: Line[], m: bigint) => ls.reduce((a, l) => a + cost(l, m), 0n);
const pair = report.lines.filter((l) => /mainnet-demonstration:(attest|settle)$/.test(l.operation));
const l1Total = report.lines.reduce((a, l) => a + BigInt(l.additionalFees?.l1FeeWei ?? "0"), 0n);
if (pair.length !== 2 || report.lines.some((l) => l.additionalFees?.l1FeeWei == null))
  throw new Error("report must contain complete live-oracle quotes and one attest/settle pair");
const contingency = (v: bigint) => (v * 13_000n + 9_999n) / 10_000n;
const scenarios = [100n, 120n, 200n].map((m) => {
  const base = sum(report.lines, m);
  const perPair = sum(pair, m);
  const maxPairs = balance > contingency(base) ? (balance * 10_000n - base * 13_000n) / (perPair * 13_000n) : 0n;
  return {
    gasPriceMultiplierPercent: Number(m),
    baseHsk: formatEther(base),
    basePlusContingencyHsk: formatEther(contingency(base)),
    perAdditionalPairHsk: formatEther(perPair),
    recommendedPlan5PairsWithContingencyHsk: formatEther(contingency(base + 5n * perPair)),
    maxAdditionalPairsWithin30PercentContingency: Number(maxPairs),
  };
});
const out = {
  generatedAt: new Date().toISOString(),
  analysisOnly: true,
  mainnetWritePerformed: false,
  balanceHsk: formatEther(balance),
  gasPriceWei: price.toString(),
  l1SecurityFeeTotalForBasePlanHsk: formatEther(l1Total),
  l1ShareOfBasePercent: Number((l1Total * 10_000n) / sum(report.lines, 100n)) / 100,
  scenarios,
};
console.log(JSON.stringify(out, null, 2));
if (arg("out")) writeFileSync(arg("out") as string, `${JSON.stringify(out, null, 2)}\n`);
