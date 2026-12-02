/**
 * pnpm proof:export [--url http://localhost:4000] - snapshots /api/proof from a running node into
 * apps/web/public/proof.json (static site) and docs/PROOF.md (README links). Nothing is invented:
 * missing values stay "unavailable".
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fromRoot, secretValues } from "@travelpass/config";
import { verifyProofBundle } from "@travelpass/core";
import { arg, env as loadEnv, ok } from "./lib";
import { assertBundleFlow, assertPublishable } from "./lib/proof-publication";

const env = loadEnv();
const base = arg("url") ?? env.PUBLIC_BASE_URL;
const proofResponse = await fetch(`${base.replace(/\/$/, "")}/api/proof`);
if (!proofResponse.ok) throw new Error(`Proof snapshot unavailable (HTTP ${proofResponse.status})`);
const proof = (await proofResponse.json()) as {
  generatedAt: string;
  mode: string;
  merchantName: string;
  contracts: {
    chainId: number;
    registry: { address: string; url: string | null };
    ledger: { address: string; url: string | null };
    deployBlock: number;
    gitCommit: string;
  };
  counters: Record<string, number>;
  payments: { report: string; flowId: string; scenario: string; txHash?: string | null }[];
};
const receiptsFile = fromRoot("docs", "proof", "hsp-receipts.json");
const smoke = existsSync(receiptsFile) ? JSON.parse(readFileSync(receiptsFile, "utf8")) : [];
const snapshot = `${JSON.stringify({ ...proof, smoke }, null, 2)}\n`;
const c = proof.contracts;
const md = [
  "# TravelPass - proof",
  "",
  `Generated ${proof.generatedAt} from \`${base}\` · mode: **${proof.mode}** · team (\`merchant_name\`): **${proof.merchantName}**`,
  "",
  "## Contracts",
  `- Chain ${c.chainId} · TravelPassRegistry [${c.registry.address}](${c.registry.url ?? "#"}) · ComplianceLedger [${c.ledger.address}](${c.ledger.url ?? "#"}) · deploy block ${c.deployBlock} · commit ${c.gitCommit}`,
  "",
  "## Counters",
  ...Object.entries(proof.counters).map(([k, v]) => `- ${k}: ${v}`),
  "",
  "## HSP payments (official result-report format)",
  ...proof.payments.flatMap((p) => ["", `### ${p.scenario} · flow ${p.flowId}`, "```", p.report, "```"]),
  ...(smoke.length ? ["", "## hsp:smoke receipts", "```json", JSON.stringify(smoke, null, 2), "```"] : []),
  "",
  "_All institutions, companies and people are fictional. Prototype - not legal compliance._",
  "",
].join("\n");
// These files are served by the static site, not just by proof:push. Refuse known
// authorization fields and configured secrets before either public file is written.
const envFile = fromRoot(".env.local");
const secrets = existsSync(envFile) ? secretValues(readFileSync(envFile, "utf8")) : [];
assertPublishable("apps/web/public/proof.json", snapshot, secrets);
assertPublishable("docs/PROOF.md", md, secrets);
const flowId = arg("flow-id");
let bundleFile: { path: string; json: string; version: number; mode: string } | undefined;
if (flowId) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(flowId)) throw new Error("invalid --flow-id");
  const response = await fetch(`${base.replace(/\/$/, "")}/api/proof/bundles/${encodeURIComponent(flowId)}`);
  if (!response.ok) throw new Error("Current consent-bound bundle unavailable; no requested artifacts were exported");
  const checked = await verifyProofBundle(await response.json());
  if (!checked.ok || !checked.bundle) throw new Error("Proof bundle cryptographic checks failed; not published");
  assertBundleFlow(flowId, checked.bundle);
  const bundlePath = `apps/web/public/proof-bundles/${flowId}.json`;
  const bundleJson = `${JSON.stringify(checked.bundle, null, 2)}\n`;
  assertPublishable(bundlePath, bundleJson, secrets);
  bundleFile = { path: bundlePath, json: bundleJson, version: checked.bundle.v, mode: checked.bundle.mode };
}
// Validate every requested artifact before changing any public output. Filesystem failures
// during the writes can still leave a partial export; inspect git diff before publication.
mkdirSync(fromRoot("apps", "web", "public"), { recursive: true });
writeFileSync(fromRoot("apps", "web", "public", "proof.json"), snapshot);
writeFileSync(fromRoot("docs", "PROOF.md"), md);
ok(`wrote apps/web/public/proof.json and docs/PROOF.md (${proof.payments.length} payment(s))`);
if (bundleFile) {
  const dir = fromRoot("apps", "web", "public", "proof-bundles");
  mkdirSync(dir, { recursive: true });
  writeFileSync(fromRoot(bundleFile.path), bundleFile.json);
  ok(
    `wrote sanitized v${bundleFile.version} bundle for ${flowId}; mode ${bundleFile.mode}; full authority not verified`,
  );
}
