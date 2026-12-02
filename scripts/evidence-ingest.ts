/**
 * Fills the pending current-release or mainnet entries of the evidence manifest from ONE reviewed owner-run file:
 *
 *   pnpm evidence:ingest --input <owner-run.json> [--manifest <path>] [--dry-run]
 *
 * The input format is documented by docs/release/evidence/owner-run.example.json (all-zero placeholders, refused here).
 * Refuses status verified unless assurance is full with every check passed and a clean spending audit, and refuses contracts
 * or chains that do not match deployments/<chainId>.json. The resulting manifest is validated exactly like
 * `pnpm evidence:check`; nothing is written unless it passes. Historical entries are never touched.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ingestOwnerRun, MANIFEST_PATH, readManifest } from "./lib/evidence";

const { values } = parseArgs({
  options: {
    input: { type: "string" },
    manifest: { type: "string", default: MANIFEST_PATH },
    "dry-run": { type: "boolean", default: false },
  },
});
if (!values.input) {
  console.error("evidence:ingest: --input <owner-run.json> is required");
  process.exit(1);
}
const root = resolve(import.meta.dirname, "..");
let run: unknown;
try {
  run = JSON.parse(readFileSync(resolve(values.input), "utf8"));
} catch (e) {
  console.error(`evidence:ingest: cannot read ${values.input}: ${(e as Error).message}`);
  process.exit(1);
}
const result = ingestOwnerRun(readManifest(root, values.manifest), run, root);
if (!result.manifest) {
  console.error(`evidence:ingest: refused, ${result.violations.length} violation(s); the manifest is unchanged`);
  for (const v of result.violations) console.error(`  - ${v}`);
  process.exit(1);
}
if (!values["dry-run"]) writeFileSync(join(root, values.manifest), `${JSON.stringify(result.manifest, null, 2)}\n`);
console.log(
  `evidence:ingest: ${values["dry-run"] ? "would update" : "updated"} ${result.updated.length} entries: ${result.updated.join(", ")}`,
);
console.log("evidence:ingest: the manifest passes evidence:check; review the diff, rebuild the web app and commit.");
