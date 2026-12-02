import { z } from "zod";

/**
 * The evidence manifest (docs/release/evidence/manifest.json): ONE machine-readable list of what TravelPass claims and the
 * evidence behind each claim. The reviewer path (#/judge) renders it at build time and `pnpm evidence:check` validates it
 * against the deployments and the rules in scripts/lib/evidence.ts. This module holds only the shape (zod, no node:*), so
 * the web app can import its types without bundling anything.
 *
 * An item (E01–E18) holds one or more evidence ENTRIES. Each entry is one run or one artifact with exactly one class: a
 * historical live run and the pending current-release run of the same claim are separate entries, never merged.
 */
export const EVIDENCE_SCHEMA_ID = "travelpass/evidence-manifest/v1";
export const PRODUCT_SENTENCE = "AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves.";

export const EVIDENCE_CLASSES = [
  "synthetic-demo",
  "historical-hsp",
  "current-release-hsp",
  "hsk-testnet",
  "hsk-mainnet",
  "automated-test",
  "external-validation",
  /** A genuine model execution recorded with the provider's own response ids (never a synthetic or fallback run). */
  "model-execution",
] as const;
export const EVIDENCE_STATUSES = ["verified", "partial", "pending"] as const;
/** The five clauses of the product sentence, in order. */
export const EVIDENCE_GROUPS = ["propose", "authorize", "sign", "settle", "prove"] as const;
/**
 * What an entry is: `historical` (a recorded run of an earlier release), `current-release` (the run on the final release,
 * filled by `pnpm evidence:ingest`), `mainnet` (HSK mainnet, filled by ingest) or `standing` (tests, reports, documents).
 */
export const EVIDENCE_SLOTS = ["historical", "current-release", "mainnet", "standing"] as const;
export const TX_KINDS = ["settlement", "clearance", "countersigned-settlement", "deployment", "other"] as const;
export const ASSURANCE = ["full", "partial", "failed"] as const;

export const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
export const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const SHA256 = /^[0-9a-f]{64}$/;
export const COMMIT = /^[0-9a-f]{7,40}$/;
/** An ISO date (2026-11-28) or an ISO date-time in UTC (2026-11-28T12:09:23Z). */
export const WHEN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z)?$/;

const text = z.string().min(1);
const chainId = z.number().int().positive();

export const TransactionSchema = z.strictObject({
  label: text,
  kind: z.enum(TX_KINDS),
  hash: z.string().regex(TX_HASH, "a transaction hash is 0x followed by 64 hex digits"),
  chainId,
});

export const ContractSchema = z.strictObject({
  name: text,
  address: z.string().regex(ADDRESS, "an address is 0x followed by 40 hex digits"),
  chainId,
});

/** A repository path (relative, no leading slash) or an https explorer URL. */
export const LinkSchema = z.strictObject({ label: text, href: text });

export const ProofSummarySchema = z.strictObject({
  /** null: the run predates the verifier's assurance levels (F5, 29 Nov 2026). */
  assurance: z.enum(ASSURANCE).nullable(),
  checksPassed: z.number().int().nonnegative(),
  checksTotal: z.number().int().positive(),
});

export const SpendingAuditSchema = z.strictObject({
  matched: z.number().int().nonnegative(),
  unexplained: z.number().int().nonnegative(),
});

export const SettlementAssetSchema = z.strictObject({
  symbol: text,
  address: z.string().regex(ADDRESS),
  chainId,
  amountRaw: z.string().regex(/^\d+$/),
});

/**
 * A recorded AI scenario run (docs/release/AI_SCENARIOS_*.json). `pnpm evidence:check` re-reads `source` and requires these
 * values, the release commit and integritySha256 to be the file's own, so they are derived from the evidence, not typed.
 */
export const ModelRunSchema = z.strictObject({
  source: text,
  providerLabel: text,
  provider: text,
  model: z.string().nullable(),
  modelExecuted: z.boolean(),
  runs: z.number().int().positive(),
  scenarios: z
    .array(
      z.strictObject({
        id: text,
        title: text,
        source: text,
        priority: text,
        selectedOfferId: z.string().nullable(),
        usd: z.string().nullable(),
        authorization: text,
      }),
    )
    .min(1),
});

export const EvidenceEntrySchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "an entry key is lower-case kebab-case"),
  label: text,
  slot: z.enum(EVIDENCE_SLOTS),
  /** Which `pnpm evidence:ingest` run kind fills this entry; null for every entry ingest never touches. */
  ingest: z.enum(["current-release-testnet", "mainnet"]).nullable(),
  class: z.enum(EVIDENCE_CLASSES),
  status: z.enum(EVIDENCE_STATUSES),
  releaseCommit: z.string().regex(COMMIT).nullable(),
  executedAt: z.string().regex(WHEN).nullable(),
  environment: text,
  network: z.string().nullable(),
  chainId: chainId.nullable(),
  flowId: z.string().nullable(),
  /** The HSK ledger record id (bytes32): not a transaction. */
  recordId: z.string().regex(TX_HASH).nullable(),
  hspStatus: z.string().nullable(),
  transactions: z.array(TransactionSchema),
  contracts: z.array(ContractSchema),
  /** The deployment file the contracts come from (deployments/<chain>.json or deployments/history/...). */
  contractsSource: z.string().nullable(),
  settlementAsset: SettlementAssetSchema.nullable(),
  proofVersion: z.string().nullable(),
  integritySha256: z.string().regex(SHA256, "integritySha256 is 64 lower-case hex digits").nullable(),
  proof: ProofSummarySchema.nullable(),
  spendingAudit: SpendingAuditSchema.nullable(),
  verificationScope: text,
  limitations: z.array(text),
  links: z.array(LinkSchema),
  modelRun: ModelRunSchema.nullable(),
});

export const EvidenceItemSchema = z.strictObject({
  id: z.string().regex(/^E\d{2}$/),
  group: z.enum(EVIDENCE_GROUPS),
  title: text,
  titleKo: text,
  claim: text,
  claimKo: text,
  entries: z.array(EvidenceEntrySchema).min(1),
});

export const EvidenceManifestSchema = z.strictObject({
  schema: z.literal(EVIDENCE_SCHEMA_ID),
  productSentence: z.literal(PRODUCT_SENTENCE),
  updatedAt: z.string().regex(WHEN),
  items: z.array(EvidenceItemSchema),
});

export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];
export type EvidenceStatus = (typeof EVIDENCE_STATUSES)[number];
export type EvidenceGroup = (typeof EVIDENCE_GROUPS)[number];
export type EvidenceTransaction = z.infer<typeof TransactionSchema>;
export type EvidenceContract = z.infer<typeof ContractSchema>;
export type EvidenceEntry = z.infer<typeof EvidenceEntrySchema>;
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;
export type EvidenceManifest = z.infer<typeof EvidenceManifestSchema>;

/** The owner-run input of `pnpm evidence:ingest` (docs/release/evidence/owner-run.example.json). */
export const OwnerRunSchema = z.strictObject({
  $comment: z.string().optional(),
  kind: z.enum(["current-release-testnet", "mainnet"]),
  releaseCommit: z.string().regex(COMMIT),
  executedAt: z.string().regex(WHEN),
  flowId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  hspStatus: z.string().min(1),
  recordId: z.string().regex(TX_HASH),
  transactions: z.array(TransactionSchema).min(1),
  /** Optional: when omitted, the registry and ledger of deployments/<hsk chain>.json are recorded. */
  contracts: z.array(ContractSchema).optional(),
  settlementAsset: SettlementAssetSchema,
  proof: z.strictObject({
    version: z.string().regex(/^v\d+$/),
    assurance: z.enum(ASSURANCE),
    checksPassed: z.number().int().nonnegative(),
    checksTotal: z.number().int().positive(),
    sha256: z.string().regex(SHA256),
  }),
  spendingAudit: SpendingAuditSchema,
  /** "verified" is refused unless assurance is full, every check passed and the audit has no unexplained debit. */
  status: z.enum(["verified", "partial"]),
});
export type OwnerRun = z.infer<typeof OwnerRunSchema>;
