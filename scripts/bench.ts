import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "@travelpass/config";
import { arg } from "./lib";
import { DEFAULT_CONFIG, runBench, runLowMemoryChild } from "./lib/bench";

/**
 * Local performance and economics benchmark (anvil + mock HSP only; free ports only; no live network or real key).
 * Usage: pnpm bench [--quick] [--sequential 8] [--concurrency 4,10] [--no-low-memory] [--out docs/release/BENCHMARKS.json]
 */
if (process.argv.includes("--low-memory-child")) {
  const out = arg("out");
  if (!out) throw new Error("--out required");
  await runLowMemoryChild(out);
  process.exit(0);
}
const quick = process.argv.includes("--quick");
const num = (name: string, fallback: number) => (arg(name) ? Number(arg(name)) : fallback);
const cfg = {
  ...DEFAULT_CONFIG,
  ...(quick ? { sequential: 2, concurrency: [2], proofIterations: 3, recoveryIterations: 1, lowMemory: false } : {}),
};
cfg.sequential = num("sequential", cfg.sequential);
if (arg("concurrency")) cfg.concurrency = String(arg("concurrency")).split(",").map(Number);
cfg.proofIterations = num("proof-iterations", cfg.proofIterations);
cfg.recoveryIterations = num("recovery-iterations", cfg.recoveryIterations);
if (process.argv.includes("--no-low-memory")) cfg.lowMemory = false;
const report = await runBench(cfg);
const json = `${JSON.stringify(report, null, 2)}\n`;
const out = arg("out") ?? (quick ? undefined : join(repoRoot(), "docs/release/BENCHMARKS.json"));
if (out) writeFileSync(out, json);
console.log(json);
console.log(out ? `written ${out}` : "(quick run: not written; pass --out to save)");
process.exit(0);
