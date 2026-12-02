/**
 * Pure logic for `pnpm hsp:batch` (no I/O here, so it is unit-tested in scripts/test/).
 * The batch only repeats `pnpm hsp:smoke`; it never signs, submits or answers a prompt itself.
 */

export type Receipt = {
  flowId?: string;
  status: string | null;
  attributionVerified: boolean | null;
  verifiedOnChain?: boolean;
  txHash?: string | null;
};

const SAFE = new Set(["payment-safe", "payment-finalized"]);

export const MAX_COUNT = 25;

/** A payment counts only when HSP reports safe/finalized, attribution is verified AND TravelPass saw it on-chain. */
export function isVerifiedPayment(r: Receipt | undefined): boolean {
  return (
    r !== undefined &&
    r.status !== null &&
    SAFE.has(r.status) &&
    r.attributionVerified === true &&
    r.verifiedOnChain === true
  );
}

export function parseCount(raw: string | undefined, fallback = 5): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_COUNT) {
    throw new Error(`--count must be a whole number from 1 to ${MAX_COUNT} (got "${raw}")`);
  }
  return n;
}

export type BatchDeps = {
  count: number;
  /** Publish proof after every N verified payments (0 = only at the end). */
  pushEvery: number;
  pauseMs: number;
  /** Runs ONE `pnpm hsp:smoke`; returns its exit code. `identityConfirmed` = the human already did the 3 identity checks. */
  runOne: (n: number, identityConfirmed: boolean) => Promise<number>;
  readReceipts: () => Receipt[];
  /** `pnpm proof:push`; returns its exit code. */
  push: () => Promise<number>;
  sleep: (ms: number) => Promise<void>;
  stopRequested: () => boolean;
  log: (line: string) => void;
};

export type BatchResult = { done: number; stoppedBecause: string | null };

function whyStopped(n: number, code: number, added: number, r: Receipt | undefined): string {
  if (code !== 0) return `payment ${n} stopped before it finished (exit code ${code}). Nothing was retried.`;
  if (added === 0) return `payment ${n} left no receipt. Nothing was retried.`;
  if (added > 1)
    return `payment ${n} added ${added} receipts, which should not happen. Check docs/proof/hsp-receipts.json.`;
  return `payment ${n} ended as "${r?.status ?? "unavailable"}" (attribution ${r?.attributionVerified ?? "unavailable"}, on-chain check ${r?.verifiedOnChain ? "✓" : "✗"}). Do not create a replacement order for it; send the last lines to Claude.`;
}

/** Runs the payments one after another and stops at the first one that is not fully verified. Never retries. */
export async function runBatch(d: BatchDeps): Promise<BatchResult> {
  const startLen = d.readReceipts().length;
  let done = 0;
  let stoppedBecause: string | null = null;
  for (let n = 1; n <= d.count; n++) {
    if (d.stopRequested()) {
      stoppedBecause = "stopped by you";
      break;
    }
    d.log(`── payment ${n} of ${d.count} ──`);
    const before = d.readReceipts().length;
    const code = await d.runOne(n, n > 1);
    const after = d.readReceipts();
    const added = after.length - before;
    const r = added === 1 ? after[after.length - 1] : undefined;
    if (code !== 0 || !isVerifiedPayment(r)) {
      stoppedBecause = whyStopped(n, code, added, r);
      break;
    }
    done++;
    d.log(`✓ payment ${n} verified: ${r?.status} · tx ${r?.txHash ?? "n/a"}`);
    if (n === d.count) break;
    if (d.pushEvery > 0 && done % d.pushEvery === 0) await d.push();
    await d.sleep(d.pauseMs);
  }
  if (d.readReceipts().length > startLen) {
    const code = await d.push();
    if (code !== 0)
      d.log("⚠ proof:push failed. The receipts are saved on this server: run `pnpm proof:push` yourself.");
  }
  return { done, stoppedBecause };
}
