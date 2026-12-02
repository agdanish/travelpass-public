/**
 * Validates the evidence manifest (docs/release/evidence/manifest.json) that the reviewer path renders:
 *
 *   pnpm evidence:check [--manifest <path>]
 *
 * Schema, item ids, contract addresses against deployments/<chainId>.json and deployments/history/, chain ids per class,
 * mainnet only with deployments/177.json, verified only with transactions or artifacts, no secret-shaped strings.
 * Exit 0 when valid; exit 1 with one line per violation. Read-only: no network, no chain access.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkManifest, MANIFEST_PATH, readManifest } from "./lib/evidence";

const { values } = parseArgs({ options: { manifest: { type: "string", default: MANIFEST_PATH } } });
const root = resolve(import.meta.dirname, "..");
let input: unknown;
try {
  input = readManifest(root, values.manifest);
} catch (e) {
  console.error(`evidence:check: cannot read ${values.manifest}: ${(e as Error).message}`);
  process.exit(1);
}
const result = checkManifest(input, root);
if (!result.ok) {
  console.error(`evidence:check: ${result.violations.length} violation(s) in ${values.manifest}`);
  for (const v of result.violations) console.error(`  - ${v}`);
  process.exit(1);
}
const entries = result.manifest?.items.flatMap((i) => i.entries) ?? [];
const count = (s: string) => entries.filter((e) => e.status === s).length;
console.log(
  `evidence:check: OK ${values.manifest}: ${result.manifest?.items.length} items, ${entries.length} entries ` +
    `(verified ${count("verified")}, partial ${count("partial")}, pending ${count("pending")})`,
);
