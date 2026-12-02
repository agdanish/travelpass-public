import { formatEther } from "viem";

/** Pure helpers for scripts/bench.ts (no I/O), unit-tested in scripts/test/bench-stats.test.ts. */

export type Summary = {
  n: number;
  min: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
  stdev: number;
};

const round = (x: number) => Math.round(x * 10) / 10;

/** Nearest-rank percentiles; with small n, p95 is the maximum (reported as such, never interpolated). */
export function summarize(xs: readonly number[]): Summary | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const rank = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] as number;
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const variance = s.length > 1 ? s.reduce((a, b) => a + (b - mean) ** 2, 0) / (s.length - 1) : 0;
  return {
    n: s.length,
    min: round(s[0] as number),
    p50: round(rank(50)),
    p95: round(rank(95)),
    max: round(s[s.length - 1] as number),
    mean: round(mean),
    stdev: round(Math.sqrt(variance)),
  };
}

/** Total length of the union of [start, end] intervals (parallel calls are not double-counted). */
export function unionMs(intervals: readonly [number, number][]): number {
  const s = [...intervals].filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of s) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else if (b > cur[1]) cur[1] = b;
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

/** Milliseconds between the first event in state `from` and the first later event in state `to`. */
export function stageMs(
  events: readonly { state: string; at: string; seq?: number }[],
  from: string | ((e: { state: string }) => boolean),
  to: string | ((e: { state: string }) => boolean),
): number | null {
  const match = (m: typeof from, e: { state: string }) => (typeof m === "string" ? e.state === m : m(e));
  const i = events.findIndex((e) => match(from, e));
  if (i < 0) return null;
  const j = events.findIndex((e, k) => k > i && match(to, e));
  if (j < 0) return null;
  return Date.parse((events[j] as { at: string }).at) - Date.parse((events[i] as { at: string }).at);
}

export type BudgetLine = { operation: string; gas: string; additionalFees?: { l1FeeWei: string | null } };

/**
 * On-chain cost per operation path: measured gas x a recorded gas price, plus the recorded L1 data fee for the same
 * operation where the budget file has one. Values in wei (bigint) and HSK (decimal string). No fiat.
 */
export function costModel(
  measuredGas: Record<string, number>,
  budget: { gasPriceWei: string; lines: BudgetLine[] },
  paths: Record<string, string[]>,
) {
  const gasPrice = BigInt(budget.gasPriceWei);
  const l1For = (op: string) => {
    const line = budget.lines.find((l) => l.operation.endsWith(`:${op}`) && l.additionalFees?.l1FeeWei != null);
    return line?.additionalFees?.l1FeeWei != null ? BigInt(line.additionalFees.l1FeeWei) : null;
  };
  const out: Record<
    string,
    { operations: string[]; gas: number; l2Wei: string; l1Wei: string | null; totalHsk: string; l2Hsk: string }
  > = {};
  for (const [name, ops] of Object.entries(paths)) {
    let gas = 0n;
    let l1: bigint | null = 0n;
    for (const op of ops) {
      const g = measuredGas[op];
      if (g === undefined) throw new Error(`no measured gas for ${op}`);
      gas += BigInt(g);
      const f = l1For(op);
      l1 = l1 === null || f === null ? null : l1 + f;
    }
    const l2 = gas * gasPrice;
    out[name] = {
      operations: ops,
      gas: Number(gas),
      l2Wei: l2.toString(),
      l1Wei: l1 === null ? null : l1.toString(),
      l2Hsk: formatEther(l2),
      totalHsk: formatEther(l2 + (l1 ?? 0n)),
    };
  }
  return out;
}
