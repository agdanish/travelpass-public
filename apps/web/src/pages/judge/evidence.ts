import manifest from "../../../../../docs/release/evidence/manifest.json";
import type {
  EvidenceClass,
  EvidenceEntry,
  EvidenceGroup,
  EvidenceItem,
  EvidenceManifest,
  EvidenceStatus,
} from "../../../../../scripts/lib/evidence-schema";
import { EXPLORERS, explorerTx } from "../../explorer";
import type { Tone } from "../../ui";

/**
 * The evidence manifest, imported at build time from docs/release/evidence/manifest.json and validated by
 * `pnpm evidence:check` (scripts/lib/evidence.ts). The reviewer path renders it and never restates a hash or a status by
 * hand: the owner's current-release and mainnet results arrive through `pnpm evidence:ingest`, with no frontend change.
 */
export const MANIFEST = manifest as unknown as EvidenceManifest;
export type { EvidenceClass, EvidenceEntry, EvidenceGroup, EvidenceItem, EvidenceStatus };

export const GROUPS: EvidenceGroup[] = ["propose", "authorize", "sign", "settle", "prove"];
export const itemsOf = (g: EvidenceGroup) => MANIFEST.items.filter((i) => i.group === g);

const allEntries = () => MANIFEST.items.flatMap((i) => i.entries);
/** One manifest entry by key (null when the manifest does not hold it). */
export const entryByKey = (key: string): EvidenceEntry | null => allEntries().find((e) => e.key === key) ?? null;
const latest = (es: EvidenceEntry[]) =>
  [...es].sort((a, b) => (b.executedAt ?? "").localeCompare(a.executedAt ?? ""))[0] ?? null;

/** The most recent recorded live run with a countersigned settlement: the run the "Recorded Live Evidence" card shows. */
export function recordedLiveRun(): EvidenceEntry | null {
  return latest(
    allEntries().filter(
      (e) =>
        e.class === "historical-hsp" &&
        e.status !== "pending" &&
        e.transactions.some((t) => t.kind === "countersigned-settlement") &&
        e.transactions.some((t) => t.kind === "settlement"),
    ),
  );
}

/** True once any current-release run has been ingested (the historical card then points to it). */
export const currentReleaseRecorded = () =>
  allEntries().some((e) => e.class === "current-release-hsp" && e.ingest !== null && e.status !== "pending");

/** The HSK mainnet entry (E09); pending until `pnpm evidence:ingest` fills it against deployments/177.json. */
/** Every HSK mainnet entry (E09 payment run first, then refusals such as E04's mainnet S2). */
export const mainnetEntries = (): EvidenceEntry[] =>
  allEntries()
    .filter((e) => e.class === "hsk-mainnet")
    .sort((a, b) => Number(b.key === "e09-mainnet-run") - Number(a.key === "e09-mainnet-run"));
/** The HSK mainnet payment run (E09) that the mainnet card's status follows. */
export const mainnetEntry = (): EvidenceEntry | null => mainnetEntries()[0] ?? null;

export const CLASS_TONE: Record<EvidenceClass, Tone> = {
  "synthetic-demo": "simulated",
  "historical-hsp": "real",
  "current-release-hsp": "real",
  "hsk-testnet": "verified",
  "hsk-mainnet": "verified",
  "automated-test": "neutral",
  "external-validation": "neutral",
  "model-execution": "real",
};
export const STATUS_TONE: Record<EvidenceStatus, Tone> = {
  verified: "cleared",
  partial: "warning",
  pending: "pending",
};

export const txUrl = (chainId: number, hash: string) => explorerTx(chainId, hash);
export const addressUrl = (chainId: number, address: string) => {
  const base = EXPLORERS[chainId];
  return base && /^0x[0-9a-fA-F]{40}$/.test(address) ? `${base}/address/${address}` : null;
};
