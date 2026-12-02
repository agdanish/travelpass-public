import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyProofBundle } from "@travelpass/core";
import { arg } from "./lib";
import { treeDigest } from "./lib/tree-digest";

/**
 * Automated clean-environment reproduction (run inside a fresh clone of the published tree; needs Node 22+, pnpm via
 * corepack and Foundry `anvil`/`forge` on PATH). This is an AUTOMATED check, not an independent human reproduction.
 *
 *   pnpm release:reproduce --flagship        install, build, unit, contracts, flagship demo + proof, external client
 *   pnpm release:reproduce --ci              the `run:` steps of .github/workflows/ci.yml, in order
 *   pnpm release:reproduce --flagship --ci --out report.json
 */
type Step = { name: string; command: string; ok?: boolean; ms?: number; note?: string };
const steps: Step[] = [];
const root = process.cwd();
const work = mkdtempSync(join(tmpdir(), "travelpass-reproduce-"));

function run(name: string, command: string, env: Record<string, string> = {}) {
  const started = Date.now();
  const r = spawnSync(command, { shell: true, cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
  const step: Step = { name, command, ok: r.status === 0, ms: Date.now() - started };
  steps.push(step);
  return step;
}

/** The CI workflow's own commands (single-line and folded `run:` entries), so local reproduction cannot drift. */
export function ciRunCommands(workflow: string): string[] {
  const commands: string[] = [];
  for (const line of workflow.split("\n")) {
    const m = line.match(/^\s*(?:-\s+)?run:\s*(.+)$/);
    if (m?.[1] && !m[1].startsWith("|")) commands.push(m[1].trim());
  }
  return commands;
}

async function flagship() {
  run("install", "pnpm install --frozen-lockfile");
  run("production build (typecheck, contracts, web)", "pnpm build");
  run("unit tests", "pnpm test");
  run("contract tests", "pnpm contracts:test");
  const proof = join(work, "flagship-proof.json");
  const demo = run(
    "flagship demo: isolated topology S1 + on-chain proof verification",
    `pnpm demo:isolated --once --proof-out "${proof}"`,
  );
  if (demo.ok) {
    // Re-verify the exported bundle offline in this process, and confirm tampering is detected.
    const bundle = JSON.parse(readFileSync(proof, "utf8"));
    const offline = await verifyProofBundle(bundle);
    steps.push({ name: "exported proof re-verifies offline", command: "verifyProofBundle", ok: offline.ok });
    const tampered = structuredClone(bundle);
    tampered.preparation.payTo = "0x000000000000000000000000000000000000dEaD";
    const t = await verifyProofBundle(tampered);
    steps.push({ name: "tampered proof is rejected", command: "verifyProofBundle(tampered)", ok: !t.ok });
  }
  // Offline verification is consistency only (assurance "partial", exit 2); --accept-partial makes that the pass case.
  run(
    "public example proof verifies (CLI)",
    "pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json --accept-partial",
  );
  run(
    "external API client in a separate process",
    "pnpm exec vitest run --project integration test/integration/external-client.test.ts",
  );
}

async function main() {
  const tree = treeDigest(root);
  if (process.argv.includes("--flagship")) await flagship();
  if (process.argv.includes("--ci")) {
    const workflow = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");
    for (const command of ciRunCommands(workflow)) {
      if (command.startsWith("corepack")) continue; // the environment already provides pnpm
      if (command.includes("publication-export") || command.includes("release:export")) {
        // Owner-only tool, absent from the public export; CI skips it there too (hashFiles guard).
        steps.push({
          name: `skipped: ${command}`,
          command,
          ok: true,
          note: "owner-only tool; CI skips it in the export",
        });
        continue;
      }
      run(`ci: ${command}`, command);
    }
  }
  if (!steps.length) {
    console.error("usage: pnpm release:reproduce [--flagship] [--ci] [--out report.json]");
    process.exit(2);
  }
  const report = {
    kind: "automated clean-environment reproduction (not an independent human reproduction)",
    treeDigest: tree.digest,
    files: tree.files,
    node: process.version,
    at: new Date().toISOString(),
    steps,
    ok: steps.every((s) => s.ok),
  };
  console.log("\n=== release:reproduce ===");
  for (const s of steps)
    console.log(`${s.ok ? "PASS" : "FAIL"}  ${s.name}${s.ms ? ` (${Math.round(s.ms / 1000)} s)` : ""}`);
  console.log(`tree digest ${tree.digest} (${tree.files} files) · ${report.ok ? "ALL PASS" : "FAILURES"}`);
  const out = arg("out");
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1]?.endsWith("release-reproduce.ts")) void main();
