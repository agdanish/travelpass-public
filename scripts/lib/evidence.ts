import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PINNED_TOKENS } from "@travelpass/config/addresses";
import {
  type EvidenceContract,
  type EvidenceEntry,
  type EvidenceManifest,
  EvidenceManifestSchema,
  type OwnerRun,
  OwnerRunSchema,
} from "./evidence-schema";

/**
 * Validation and ingestion of the evidence manifest (docs/release/evidence/manifest.json). Pure apart from reading the
 * deployment files and checking that linked artifacts exist under `root`, so the tests run it on fixture trees.
 *
 *   pnpm evidence:check                                  validate the committed manifest
 *   pnpm evidence:ingest --input <owner-run.json>        fill the pending current-release or mainnet entries, then validate
 */
export const MANIFEST_PATH = "docs/release/evidence/manifest.json";
export const ITEM_IDS = Array.from({ length: 18 }, (_, i) => `E${String(i + 1).padStart(2, "0")}`);

export const HSK_MAINNET = 177;
export const HSK_TESTNET = 133;
/** Chains with a pinned HSP settlement token (Sepolia 11155111, Base Sepolia, Arbitrum Sepolia). */
export const SETTLEMENT_CHAINS: ReadonlySet<number> = new Set(
  PINNED_TOKENS.filter((t) => t.settlement).map((t) => t.chainId),
);
/** Explorer hosts pinned in packages/config/src/chains.ts (mirrored by apps/web/src/explorer.ts, checked by e2e/links.spec.ts). */
export const PINNED_EXPLORERS: Readonly<Record<number, string>> = {
  177: "https://hsk.blockscout.com",
  133: "https://testnet-explorer.hskchain.net",
  11155111: "https://sepolia.etherscan.io",
  84532: "https://sepolia.basescan.org",
  421614: "https://sepolia.arbiscan.io",
};
/**
 * The publication policy (ALLOWLIST/EXCLUSIONS in scripts/publication-export.ts) decides which cited artifacts are
 * public. That tool is owner release tooling and is itself excluded from the sanitized export, so it is loaded only
 * where it exists. In the export the check has nothing left to decide: the repository IS the published file set, and
 * every cited artifact must still exist in it. The private repository always has the tool (and
 * scripts/test/publication-export.test.ts asserts PUBLICATION_POLICY_ACTIVE there), so its behaviour is unchanged.
 */
type PublicationPolicy = {
  ALLOWLIST: readonly string[];
  EXCLUSIONS: readonly { pattern: string }[];
  matchesAny: (path: string, globs: readonly string[]) => boolean;
  firstRule: (path: string, rules: readonly { pattern: string }[]) => unknown;
};
const POLICY_URL = new URL("../publication-export.ts", import.meta.url);
const policy: PublicationPolicy | undefined = existsSync(fileURLToPath(POLICY_URL))
  ? ((await import(POLICY_URL.href)) as PublicationPolicy)
  : undefined;
export const PUBLICATION_POLICY_ACTIVE = policy !== undefined;

const KNOWN_CHAINS = new Set(Object.keys(PINNED_EXPLORERS).map(Number));
const EXPLORER_HOSTS = new Set(Object.values(PINNED_EXPLORERS).map((u) => new URL(u).host));

export type DeploymentRecord = {
  file: string;
  chainId: number;
  registry: string;
  ledger: string;
  mockUsdc: string | null;
  deployedAt: string;
  current: boolean;
};

/** Every deployment of a chain: deployments/<chainId>.json (current) and deployments/history/<chainId>-*.json. */
/** Limitation text that only a pending slot may carry. */
const NOT_YET = /^Not yet executed\b/i;

export function deploymentsOf(chainId: number, root: string): DeploymentRecord[] {
  const out: DeploymentRecord[] = [];
  const read = (rel: string, current: boolean) => {
    const raw = JSON.parse(readFileSync(join(root, rel), "utf8")) as Record<string, unknown>;
    if (raw.chainId !== chainId) return;
    out.push({
      file: rel,
      chainId,
      registry: String(raw.registry ?? ""),
      ledger: String(raw.ledger ?? ""),
      mockUsdc: typeof raw.mockUsdc === "string" ? raw.mockUsdc : null,
      deployedAt: String(raw.deployedAt ?? ""),
      current,
    });
  };
  const currentFile = `deployments/${chainId}.json`;
  if (existsSync(join(root, currentFile))) read(currentFile, true);
  const historyDir = join(root, "deployments", "history");
  if (existsSync(historyDir))
    for (const f of readdirSync(historyDir).sort())
      if (f.startsWith(`${chainId}-`) && f.endsWith(".json")) read(`deployments/history/${f}`, false);
  return out;
}

const eq = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** The deployment role a contract name claims, if any. */
function roleOf(name: string): "registry" | "ledger" | "mockUsdc" | null {
  if (/registry/i.test(name)) return "registry";
  if (/ledger/i.test(name)) return "ledger";
  if (/usdc/i.test(name)) return "mockUsdc";
  return null;
}

function contractMatches(c: EvidenceContract, d: DeploymentRecord): boolean {
  const role = roleOf(c.name);
  if (role) return eq(d[role], c.address);
  return eq(d.registry, c.address) || eq(d.ledger, c.address) || eq(d.mockUsdc, c.address);
}

/** Bounds of an ISO date or date-time: a date covers the whole UTC day. */
function bounds(when: string): { start: number; end: number } {
  if (/^\d{4}-\d{2}-\d{2}$/.test(when)) {
    const start = Date.parse(`${when}T00:00:00Z`);
    return { start, end: start + 86_400_000 - 1 };
  }
  const t = Date.parse(when);
  return { start: t, end: t };
}

/* ───────────────────────────── secrets ───────────────────────────── */

/** Fields whose value is a 64-hex hash by design (a transaction, a ledger record id, an integrity digest, a commit). */
const HASH_FIELDS = /(\.transactions\[\d+\]\.hash|\.recordId|\.integritySha256|\.releaseCommit|\.proof\.sha256)$/;
const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a PEM private key"],
  [/\b(?:sk|pk|rk)-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}/, "an API-key-shaped token"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/, "a GitHub token"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key id"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, "a JWT"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i, "a bearer token"],
  [/(?:^|[^0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/, "a private-key-shaped 64-hex string"],
  [/(?:^|[\s"'=:])[A-Za-z0-9+/_-]{48,}={0,2}(?=$|[\s"',])/, "a long opaque token-shaped string"],
];

/** Every string in `value`, with its JSON path. */
function* strings(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === "string") yield [path, value];
  else if (Array.isArray(value)) for (const [i, v] of value.entries()) yield* strings(v, `${path}[${i}]`);
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) yield* strings(v, `${path}.${k}`);
}

export function secretFindings(value: unknown, base = "$"): string[] {
  const out: string[] = [];
  for (const [path, s] of strings(value, base)) {
    if (HASH_FIELDS.test(path)) {
      // A hash field holds exactly its hash and nothing else (no key smuggled next to it).
      if (/^(0x)?[0-9a-fA-F]{7,64}$/.test(s)) continue;
    }
    if (/^0x[0-9a-fA-F]{40}$/.test(s)) continue; // an address
    if (/^https:\/\//.test(s) && !/[?#&]/.test(s)) {
      // An explorer URL carries a public tx hash or address in its path; query strings could carry tokens.
      const path0 = new URL(s).pathname;
      if (/^\/(tx|address)\/0x[0-9a-fA-F]{40,64}$/.test(path0)) continue;
    }
    for (const [re, what] of SECRET_PATTERNS)
      if (re.test(s)) {
        out.push(`${path}: contains ${what}; secrets and key material never belong in the evidence manifest`);
        break;
      }
  }
  return out;
}

/* ───────────────────────────── validation ───────────────────────────── */

const where = (itemId: string, e: EvidenceEntry) => `${itemId}/${e.key}`;

function hskChainOf(cls: EvidenceEntry["class"]): number | null {
  if (cls === "hsk-mainnet") return HSK_MAINNET;
  if (cls === "historical-hsp" || cls === "current-release-hsp" || cls === "hsk-testnet") return HSK_TESTNET;
  return null;
}

function validateEntry(itemId: string, e: EvidenceEntry, root: string): string[] {
  const v: string[] = [];
  const at = where(itemId, e);
  const hsk = hskChainOf(e.class);

  // Class and slot belong together; historical and current-release evidence are never merged into one entry.
  const slotFor: Partial<Record<EvidenceEntry["class"], EvidenceEntry["slot"][]>> = {
    "historical-hsp": ["historical"],
    "current-release-hsp": ["current-release"],
    "hsk-mainnet": ["mainnet"],
    "hsk-testnet": ["historical", "standing"],
  };
  const allowed = slotFor[e.class] ?? ["standing"];
  const ingestClass = { "current-release-testnet": "current-release-hsp", mainnet: "hsk-mainnet" } as const;
  if (e.ingest && ingestClass[e.ingest] !== e.class)
    v.push(`${at}: ingest ${e.ingest} fills ${ingestClass[e.ingest]} entries only, not ${e.class}`);
  if (!allowed.includes(e.slot))
    v.push(`${at}: class ${e.class} cannot sit in slot ${e.slot} (allowed: ${allowed.join(", ")})`);

  // Pending means nothing is claimed: no invented hashes, contracts or results.
  if (e.status === "pending") {
    const filled = [
      e.transactions.length ? "transactions" : "",
      e.contracts.length ? "contracts" : "",
      e.integritySha256 ? "integritySha256" : "",
      e.recordId ? "recordId" : "",
      e.flowId ? "flowId" : "",
      e.proof ? "proof" : "",
      e.spendingAudit ? "spendingAudit" : "",
      e.settlementAsset ? "settlementAsset" : "",
    ].filter(Boolean);
    if (filled.length) v.push(`${at}: a pending entry must stay empty, but it has ${filled.join(", ")}`);
  } else {
    // A historical run whose producing commit was never recorded says so in its limitations instead of guessing one.
    if (!e.releaseCommit && e.slot !== "historical")
      v.push(`${at}: status ${e.status} needs the releaseCommit it was produced at`);
    if (!e.executedAt) v.push(`${at}: status ${e.status} needs executedAt`);
    // Text written for an empty slot must not survive next to real results.
    for (const l of e.limitations)
      if (NOT_YET.test(l)) v.push(`${at}: status ${e.status} still says "${l.slice(0, 40)}…" (pending-slot text)`);
  }

  // Status verified needs something a reviewer can check: transactions or committed artifacts.
  const artifacts = e.links.filter((l) => !/^https?:/i.test(l.href));
  if (e.status === "verified" && !e.transactions.length && !artifacts.length)
    v.push(`${at}: status verified needs transactions or artifact links`);
  for (const l of e.links) {
    if (/^https?:/i.test(l.href)) {
      let host = "";
      try {
        const u = new URL(l.href);
        host = u.protocol === "https:" ? u.host : "";
      } catch {}
      if (!EXPLORER_HOSTS.has(host))
        v.push(`${at}: link ${l.href} is not on a pinned explorer host (${[...EXPLORER_HOSTS].join(", ")})`);
    } else if (l.href.startsWith("/") || l.href.includes("..") || !existsSync(join(root, l.href))) {
      v.push(`${at}: artifact link ${l.href} does not exist in the repository (relative path, no leading slash)`);
    } else if (
      policy &&
      (!policy.matchesAny(l.href, policy.ALLOWLIST) || policy.firstRule(l.href, policy.EXCLUSIONS))
    ) {
      // The manifest is public: every artifact it cites must be in the publication export (scripts/publication-export.ts).
      v.push(
        `${at}: artifact link ${l.href} is not published by scripts/publication-export.ts; cite a public artifact`,
      );
    }
  }

  // Chain ids follow the class: mainnet 177, testnet 133, HSP settlement on a pinned settlement chain (Sepolia 11155111).
  if (e.chainId !== null && hsk !== null && e.chainId !== hsk)
    v.push(`${at}: class ${e.class} must carry chainId ${hsk}, not ${e.chainId}`);
  if (e.class === "hsk-mainnet" && e.status !== "pending" && e.chainId !== HSK_MAINNET)
    v.push(`${at}: an hsk-mainnet entry must carry chainId 177`);
  for (const [i, t] of e.transactions.entries()) {
    const tag = `${at}: transactions[${i}] (${t.label})`;
    if (!KNOWN_CHAINS.has(t.chainId)) v.push(`${tag}: chain ${t.chainId} is not a pinned chain`);
    if (t.kind === "clearance" || t.kind === "countersigned-settlement") {
      if (hsk === null) v.push(`${tag}: an HSK ledger transaction needs an HSK class`);
      else if (t.chainId !== hsk)
        v.push(`${tag}: ${t.kind} for class ${e.class} must be on chain ${hsk}, not ${t.chainId}`);
    }
    if (t.kind === "settlement" && !SETTLEMENT_CHAINS.has(t.chainId))
      v.push(`${tag}: an HSP settlement must be on a pinned settlement chain (${[...SETTLEMENT_CHAINS].join(", ")})`);
    if (e.class !== "hsk-mainnet" && t.chainId === HSK_MAINNET)
      v.push(`${tag}: only an hsk-mainnet entry may name a chain 177 transaction`);
    if (e.class === "hsk-mainnet" && t.chainId === HSK_TESTNET)
      v.push(`${tag}: an hsk-mainnet entry may not name a chain 133 transaction`);
  }
  const dupes = e.transactions.map((t) => t.hash.toLowerCase()).filter((h, i, a) => a.indexOf(h) !== i);
  if (dupes.length) v.push(`${at}: duplicate transaction ${dupes[0]}`);

  if (e.settlementAsset) {
    const a = e.settlementAsset;
    if (!PINNED_TOKENS.some((t) => t.settlement && t.chainId === a.chainId && eq(t.address, a.address)))
      v.push(`${at}: settlement asset ${a.address} on chain ${a.chainId} is not a pinned settlement token`);
    const settlement = e.transactions.filter((t) => t.kind === "settlement");
    if (settlement.length && !settlement.every((t) => t.chainId === a.chainId))
      v.push(`${at}: the settlement transaction and the settlement asset are on different chains`);
  }

  // Contracts must be the deployment the run actually used: never a newer deployment substituted for a historical one.
  const sources = new Set<string>();
  for (const [i, c] of e.contracts.entries()) {
    const tag = `${at}: contracts[${i}] ${c.name} ${c.address} (chain ${c.chainId})`;
    if (e.class === "hsk-mainnet" && c.chainId !== HSK_MAINNET)
      v.push(`${tag}: an hsk-mainnet entry names chain 177 contracts only`);
    if (e.class !== "hsk-mainnet" && c.chainId === HSK_MAINNET)
      v.push(`${tag}: chain 177 contracts belong to an hsk-mainnet entry`);
    const all = deploymentsOf(c.chainId, root);
    if (!all.length) {
      v.push(`${tag}: no deployments/${c.chainId}.json or deployments/history/${c.chainId}-*.json exists`);
      continue;
    }
    const pool = e.contractsSource ? all.filter((d) => d.file === e.contractsSource) : all;
    if (e.contractsSource && !pool.length) {
      v.push(`${at}: contractsSource ${e.contractsSource} is not a deployment file of chain ${c.chainId}`);
      continue;
    }
    const match = pool.find((d) => contractMatches(c, d));
    if (!match) {
      v.push(
        `${tag}: does not match ${e.contractsSource ?? `any deployment of chain ${c.chainId}`} (case-insensitive)`,
      );
      continue;
    }
    sources.add(match.file);
    if (e.executedAt) {
      const run = bounds(e.executedAt);
      const deployed = Date.parse(match.deployedAt);
      if (deployed > run.end)
        v.push(
          `${tag}: ${match.file} was deployed ${match.deployedAt}, after the run (${e.executedAt}); a run cannot have used it`,
        );
      const newer = all.find(
        (d) => d.file !== match.file && Date.parse(d.deployedAt) > deployed && Date.parse(d.deployedAt) <= run.start,
      );
      if (newer)
        v.push(
          `${tag}: ${newer.file} superseded ${match.file} before the run (${e.executedAt}); reference the contracts the run used`,
        );
    }
  }
  if (sources.size > 1)
    v.push(`${at}: contracts come from several deployments (${[...sources].join(", ")}); one run uses one deployment`);
  if (e.contracts.length && !e.contractsSource)
    v.push(`${at}: contracts need contractsSource naming their deployment file`);

  // HSK mainnet is claimed only against a published deployments/177.json.
  if (e.class === "hsk-mainnet" && e.status !== "pending") {
    const current = deploymentsOf(HSK_MAINNET, root).find((d) => d.current);
    if (!current) v.push(`${at}: an hsk-mainnet entry may be ${e.status} only once deployments/177.json exists`);
    else if (!e.contracts.length || !e.contracts.every((c) => contractMatches(c, current)))
      v.push(`${at}: an hsk-mainnet entry must name the contracts of deployments/177.json`);
    if (!e.transactions.some((t) => t.chainId === HSK_MAINNET))
      v.push(`${at}: an hsk-mainnet entry needs at least one chain 177 transaction`);
  }

  // Proof results: partial assurance is shown as partial, a failed proof is never claimed, all checks for verified.
  if (e.proof) {
    if (e.proof.checksPassed > e.proof.checksTotal) v.push(`${at}: checksPassed exceeds checksTotal`);
    if (e.proof.assurance === "failed") v.push(`${at}: a failed proof cannot back a claim`);
    if (e.proof.assurance === "partial" && e.status === "verified")
      v.push(`${at}: proof assurance is partial, so the entry status must be partial, not verified`);
    if (e.status === "verified" && e.proof.checksPassed !== e.proof.checksTotal)
      v.push(`${at}: status verified needs every proof check passed (${e.proof.checksPassed}/${e.proof.checksTotal})`);
    if (!e.proofVersion) v.push(`${at}: a proof summary needs proofVersion`);
  }
  if (e.spendingAudit && e.spendingAudit.unexplained > 0 && e.status === "verified")
    v.push(`${at}: the spending audit has unexplained debits, so the entry cannot be verified`);
  v.push(...validateModelRun(at, e, root));
  return v;
}

/* ───────────────────────────── AI scenario runs ───────────────────────────── */

type ScenarioRun = {
  modelExecuted?: boolean;
  releaseCommit?: string;
  provider?: string;
  requestedModel?: string | null;
  scenarios?: {
    id: string;
    title: string;
    recordedAt: string;
    source: string;
    fallbackUsed: boolean;
    decision?: { usd?: string | null };
  }[];
  summary?: { id: string; source: string; priority: string; selectedOfferId: string | null; authorization: string }[];
};

/**
 * The scenario runs of one AI evidence file, whatever its layout: `runs[]` (hosted), `primaryRun` plus `additionalRuns[]`
 * of the same model (local), or the file itself (deterministic). Runs of another model in the same file are not counted.
 */
export function scenarioRuns(file: unknown): ScenarioRun[] {
  const d = file as Record<string, unknown>;
  if (Array.isArray(d.runs)) return d.runs as ScenarioRun[];
  if (d.primaryRun) {
    const primary = d.primaryRun as ScenarioRun;
    const extra = ((d.additionalRuns as { evidence?: ScenarioRun }[] | undefined) ?? [])
      .map((a) => a.evidence)
      .filter((r): r is ScenarioRun => !!r && r.requestedModel === primary.requestedModel);
    return [primary, ...extra];
  }
  return [d as ScenarioRun];
}

/**
 * The bytes an evidence file's digest covers: the file as Git stores it, with LF line endings. A Windows checkout with
 * core.autocrlf=true (no .gitattributes) holds CRLF copies of the same blobs; hashing the raw bytes there would report every
 * committed digest as a mismatch. Only CRLF pairs are rewritten, so any other change to the content still changes the digest.
 */
export function canonicalEvidenceBytes(raw: Buffer): Buffer {
  return raw.includes("\r\n") ? Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8") : raw;
}

/** The modelRun block, release commit, time and digest an AI evidence file supports (used to write and to check entries). */
export function deriveModelRun(source: string, root: string) {
  const bytes = canonicalEvidenceBytes(readFileSync(join(root, source)));
  const runs = scenarioRuns(JSON.parse(bytes.toString("utf8")));
  const first = runs[0] as ScenarioRun;
  const times = runs.flatMap((r) => (r.scenarios ?? []).map((s) => s.recordedAt)).sort();
  return {
    integritySha256: createHash("sha256").update(bytes).digest("hex"),
    releaseCommit: first.releaseCommit ?? null,
    executedAt: times.at(-1) ?? null,
    runs,
    modelExecuted: first.modelExecuted === true,
    provider: first.provider ?? "",
    model: first.requestedModel ?? null,
    scenarios: (first.summary ?? []).map((s) => {
      const rec = first.scenarios?.find((x) => x.id === s.id);
      return {
        id: s.id,
        title: rec?.title ?? s.id,
        source: s.source,
        priority: s.priority,
        selectedOfferId: s.selectedOfferId,
        usd: rec?.decision?.usd ?? null,
        authorization: s.authorization,
      };
    }),
  };
}

function validateModelRun(at: string, e: EvidenceEntry, root: string): string[] {
  const v: string[] = [];
  const m = e.modelRun;
  if (!m) {
    if (e.class === "model-execution") v.push(`${at}: a model-execution entry needs its modelRun evidence`);
    return v;
  }
  if (!e.links.some((l) => l.href === m.source)) v.push(`${at}: modelRun.source ${m.source} must also be a link`);
  if (!existsSync(join(root, m.source))) return [...v, `${at}: modelRun.source ${m.source} does not exist`];
  let d: ReturnType<typeof deriveModelRun>;
  try {
    d = deriveModelRun(m.source, root);
  } catch (err) {
    return [
      ...v,
      `${at}: modelRun.source ${m.source} is not readable AI scenario evidence (${(err as Error).message})`,
    ];
  }
  // A genuine model run is labelled as one only when every run and scenario actually used the model's answer.
  const genuine =
    d.runs.length > 0 &&
    d.runs.every(
      (r) =>
        r.modelExecuted === true &&
        (r.scenarios ?? []).length > 0 &&
        (r.scenarios ?? []).every((s) => s.source === "llm" && s.fallbackUsed === false),
    );
  if (e.class === "model-execution" && !genuine)
    v.push(
      `${at}: ${m.source} is not a genuine model run in every run and scenario (modelExecuted, source llm, no fallback)`,
    );
  if (e.class !== "model-execution" && d.runs.some((r) => r.modelExecuted === true))
    v.push(`${at}: ${m.source} records a model execution; label it model-execution`);
  if (m.modelExecuted !== d.modelExecuted) v.push(`${at}: modelRun.modelExecuted differs from ${m.source}`);
  if (m.runs !== d.runs.length) v.push(`${at}: modelRun.runs is ${m.runs}, but ${m.source} holds ${d.runs.length}`);
  if (m.provider !== d.provider || m.model !== d.model)
    v.push(
      `${at}: modelRun provider/model ${m.provider}/${m.model} differ from ${m.source} (${d.provider}/${d.model})`,
    );
  if (JSON.stringify(m.scenarios) !== JSON.stringify(d.scenarios))
    v.push(`${at}: modelRun.scenarios differ from the summary recorded in ${m.source}`);
  const sums = d.runs.map((r) => JSON.stringify(r.summary));
  if (sums.some((s) => s !== sums[0]))
    v.push(`${at}: the runs in ${m.source} disagree; one summary cannot stand for them`);
  if (e.integritySha256 !== d.integritySha256)
    v.push(`${at}: integritySha256 is not the SHA-256 of ${m.source} (${d.integritySha256})`);
  if (!e.releaseCommit || !d.releaseCommit?.startsWith(e.releaseCommit))
    v.push(`${at}: releaseCommit must be the commit recorded in ${m.source} (${d.releaseCommit})`);
  if (e.executedAt !== d.executedAt)
    v.push(`${at}: executedAt must be the last scenario time in ${m.source} (${d.executedAt})`);
  return v;
}

export type CheckResult = { ok: boolean; violations: string[]; manifest: EvidenceManifest | null };

/** Validates a parsed manifest against the schema, the deployments under `root` and the evidence rules. */
export function checkManifest(input: unknown, root: string): CheckResult {
  const violations = secretFindings(input);
  const parsed = EvidenceManifestSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) violations.push(`$.${issue.path.join(".")}: ${issue.message}`);
    return { ok: false, violations, manifest: null };
  }
  const m = parsed.data;
  const ids = m.items.map((i) => i.id);
  if (ids.join(",") !== ITEM_IDS.join(","))
    violations.push(`items must be exactly ${ITEM_IDS[0]}–${ITEM_IDS.at(-1)} in order; found ${ids.join(", ")}`);
  const keys = new Map<string, string>();
  const flows = new Map<string, string>();
  for (const item of m.items)
    for (const e of item.entries) {
      if (keys.has(e.key)) violations.push(`${item.id}/${e.key}: entry key also used by ${keys.get(e.key)}`);
      keys.set(e.key, item.id);
      if (e.flowId) {
        const seen = flows.get(e.flowId);
        if (seen && seen !== e.class)
          violations.push(
            `${item.id}/${e.key}: flow ${e.flowId} is recorded as both ${seen} and ${e.class}; one run has one class`,
          );
        flows.set(e.flowId, e.class);
      }
      violations.push(...validateEntry(item.id, e, root));
    }
  return { ok: violations.length === 0, violations, manifest: m };
}

export function readManifest(root: string, rel = MANIFEST_PATH): unknown {
  return JSON.parse(readFileSync(join(root, rel), "utf8"));
}

/* ───────────────────────────── ingestion ───────────────────────────── */

const ZEROISH = /^(0x)?0+$/;
const isPlaceholder = (s: string) => ZEROISH.test(s.replace(/-/g, ""));

/** Problems with an owner-run input before it touches the manifest. */
export function checkOwnerRun(input: unknown, root: string): { run: OwnerRun | null; violations: string[] } {
  const violations = secretFindings(input, "$input");
  const parsed = OwnerRunSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) violations.push(`$input.${issue.path.join(".")}: ${issue.message}`);
    return { run: null, violations };
  }
  const r = parsed.data;
  const placeholders = [
    ["releaseCommit", r.releaseCommit],
    ["flowId", r.flowId],
    ["recordId", r.recordId],
    ["proof.sha256", r.proof.sha256],
    ["settlementAsset.amountRaw", r.settlementAsset.amountRaw],
    ...r.transactions.map((t, i) => [`transactions[${i}].hash`, t.hash]),
  ].filter(([, v]) => isPlaceholder(v as string));
  for (const [k] of placeholders)
    violations.push(`$input.${k}: is an all-zero placeholder (the example file); fill it from the real run output`);
  if (r.status === "verified") {
    if (r.proof.assurance !== "full")
      violations.push(
        `$input.proof.assurance: is ${r.proof.assurance}; status verified (full verification) needs assurance full`,
      );
    if (r.proof.checksPassed !== r.proof.checksTotal)
      violations.push(
        `$input.proof: ${r.proof.checksPassed}/${r.proof.checksTotal} checks; status verified needs every check passed`,
      );
    if (r.spendingAudit.unexplained !== 0 || r.spendingAudit.matched < 1)
      violations.push("$input.spendingAudit: status verified needs at least 1 matched and 0 unexplained debits");
  }
  if (r.proof.assurance === "failed") violations.push("$input.proof.assurance: a failed proof is never ingested");
  const hsk = r.kind === "mainnet" ? HSK_MAINNET : HSK_TESTNET;
  if (!r.transactions.some((t) => t.kind === "settlement"))
    violations.push("$input.transactions: no settlement transaction");
  if (!r.transactions.some((t) => t.chainId === hsk && t.kind === "clearance"))
    violations.push(`$input.transactions: no clearance transaction on chain ${hsk}`);
  const current = deploymentsOf(hsk, root).find((d) => d.current);
  if (!current)
    violations.push(`deployments/${hsk}.json does not exist; a ${r.kind} run cannot be ingested before its deployment`);
  else
    for (const c of r.contracts ?? [])
      if (c.chainId !== hsk || !contractMatches(c, current))
        violations.push(
          `$input.contracts: ${c.name} ${c.address} (chain ${c.chainId}) does not match deployments/${hsk}.json`,
        );
  return { run: violations.length ? null : r, violations };
}

/** Entries a run fills: those marked with its `ingest` kind (never a historical entry; checkManifest enforces the class). */
export function ingestTargets(m: EvidenceManifest, kind: OwnerRun["kind"]) {
  return m.items.flatMap((item) => item.entries.filter((e) => e.ingest === kind).map((e) => ({ item, e })));
}

/** Returns a new manifest with the run applied, plus every violation (input and resulting manifest). */
export function ingestOwnerRun(
  manifestInput: unknown,
  runInput: unknown,
  root: string,
): { manifest: EvidenceManifest | null; violations: string[]; updated: string[] } {
  const before = checkManifest(manifestInput, root);
  if (!before.manifest) return { manifest: null, violations: before.violations, updated: [] };
  const { run, violations } = checkOwnerRun(runInput, root);
  if (!run) return { manifest: null, violations, updated: [] };
  const m = structuredClone(before.manifest);
  const hsk = run.kind === "mainnet" ? HSK_MAINNET : HSK_TESTNET;
  const deployment = deploymentsOf(hsk, root).find((d) => d.current) as DeploymentRecord;
  const contracts = run.contracts?.length
    ? run.contracts
    : [
        { name: "TravelPassRegistry", address: deployment.registry, chainId: hsk },
        { name: "ComplianceLedger", address: deployment.ledger, chainId: hsk },
      ];
  const targets = ingestTargets(m, run.kind);
  if (!targets.length)
    return { manifest: null, violations: [`no ${run.kind} entries to fill in the manifest`], updated: [] };
  for (const { e } of targets) {
    e.limitations = e.limitations.filter((l) => !NOT_YET.test(l));
    Object.assign(e, {
      status: run.status,
      releaseCommit: run.releaseCommit,
      executedAt: run.executedAt,
      chainId: hsk,
      flowId: run.flowId,
      recordId: run.recordId,
      hspStatus: run.hspStatus,
      transactions: run.transactions,
      contracts,
      contractsSource: deployment.file,
      settlementAsset: run.settlementAsset,
      proofVersion: run.proof.version,
      integritySha256: run.proof.sha256,
      proof: {
        assurance: run.proof.assurance,
        checksPassed: run.proof.checksPassed,
        checksTotal: run.proof.checksTotal,
      },
      spendingAudit: run.spendingAudit,
    } satisfies Partial<EvidenceEntry>);
  }
  m.updatedAt = run.executedAt.slice(0, 10);
  const after = checkManifest(m, root);
  return {
    manifest: after.ok ? m : null,
    violations: after.violations,
    updated: targets.map(({ item, e }) => `${item.id}/${e.key}`),
  };
}
