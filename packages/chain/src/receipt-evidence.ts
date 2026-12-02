import {
  concatHex,
  formatTransactionReceipt,
  type Hex,
  keccak256,
  numberToHex,
  type PublicClient,
  type TransactionReceipt,
  TransactionReceiptNotFoundError,
  toRlp,
} from "viem";

/**
 * Settlement-receipt evidence from operator-configured, same-chain RPCs.
 *
 * Why this exists (observed 28 Nov 2026, Sepolia): a popular public endpoint load-balances across backends that keep
 * only about the latest 8,192 blocks of receipts and logs. For older blocks those backends answer
 * `eth_getTransactionReceipt` with `null` (indistinguishable from "not mined") and `eth_getLogs` with error 4444
 * "pruned history unavailable", while `eth_getTransactionByHash` still succeeds. A single silent `null` must therefore
 * never be read as "no evidence" or "bad logs"; it is retried, tried on fallbacks and classified.
 *
 * Trust: every source is configured by the operator (never taken from a proof bundle). Each source carries an
 * operator group (see `rpcOperatorGroup` in @travelpass/config); sources in the same group are one provider.
 *
 * Corroboration policy (security finding F4):
 * - `cross-source` (default for every chain except local anvil 31337): a receipt is accepted only when a source of a
 *   different operator group corroborates it, either by serving the block header whose hash matches and whose
 *   `receiptsRoot` equals the root recomputed from served block receipts (`cross-source-receipts-root`), or by
 *   returning the identical receipt (`cross-source-agreement`). This applies to a primary-served receipt too. If no
 *   corroboration can be reached within the bounded rounds the result is `insufficient-corroboration` (fail closed).
 *   The only exception is a source the operator explicitly marked as its own trusted node (`trustedOwnNode`, set by
 *   SETTLEMENT_RPC_TRUSTED_OWN_NODE=yes or a CLI flag): its receipt is accepted alone, labelled `trusted-own-node`.
 * - `any` (default only on chain 31337, where the local node is the trust anchor): the earlier behaviour; the primary
 *   is trusted, a fallback receipt is bound to a header when possible and otherwise accepted as `single-source`.
 * Anything conflicting fails closed as `inconsistent` under both policies.
 */
export type ReceiptSource = {
  label: string;
  pub: PublicClient;
  /** Operator group (hostname-derived); sources without one are all treated as the single group "unknown". */
  operator?: string;
  /** Operator-declared own node: under `cross-source`, its receipt alone is accepted (binding `trusted-own-node`). */
  trustedOwnNode?: boolean;
};
export type Corroboration = "any" | "cross-source";
/** Local anvil is its own trust anchor; every other chain requires cross-source corroboration by default. */
export const defaultCorroboration = (chainId: number | undefined): Corroboration =>
  chainId === 31337 ? "any" : "cross-source";
export type ReceiptBinding =
  | "primary"
  | "trusted-own-node"
  | "cross-source-receipts-root"
  | "cross-source-agreement"
  | "single-source-receipts-root"
  | "single-source";
export type ReceiptFailure =
  | "receipt-unavailable"
  | "transaction-unknown"
  | "rpc-unavailable"
  | "inconsistent"
  | "unverifiable"
  | "insufficient-corroboration";
export type ReceiptEvidence =
  | {
      status: "found";
      receipt: TransactionReceipt;
      source: string;
      binding: ReceiptBinding;
      attempts: number;
      notes: string[];
    }
  | { status: ReceiptFailure; detail: string; attempts: number; notes: string[] };

// ------------------------------------------------------------------------------------------------- receipts trie

type RawLog = { address: Hex; topics: Hex[]; data: Hex };
export type RawReceipt = {
  type?: Hex;
  status?: Hex;
  cumulativeGasUsed: Hex;
  logsBloom: Hex;
  logs: RawLog[];
  transactionHash: Hex;
  transactionIndex: Hex;
  blockHash: Hex;
  blockNumber: Hex;
};
type TrieNode = Hex | TrieNode[];
const minimalQuantity = (h: Hex): Hex => {
  const v = BigInt(h);
  return v === 0n ? "0x" : numberToHex(v);
};

/** EIP-2718 receipt encoding as committed to by `receiptsRoot` (post-Byzantium status form). */
export function encodeReceipt(r: RawReceipt): Hex {
  if (r.status === undefined) throw new Error("pre-Byzantium receipt roots are not supported");
  const body = toRlp([
    r.status === "0x1" ? "0x01" : "0x",
    minimalQuantity(r.cumulativeGasUsed),
    r.logsBloom,
    r.logs.map((l) => [l.address, l.topics, l.data]),
  ] as never);
  const type = Number(r.type ?? "0x0");
  return type === 0 ? body : concatHex([numberToHex(type, { size: 1 }), body]);
}

const nibbles = (h: Hex) => [...h.slice(2)].map((c) => Number.parseInt(c, 16));
function hexPrefix(path: number[], leaf: boolean): Hex {
  const flag = (leaf ? 2 : 0) + (path.length % 2);
  const all = path.length % 2 ? [flag, ...path] : [flag, 0, ...path];
  return `0x${all.map((x) => x.toString(16)).join("")}` as Hex;
}
const childRef = (node: TrieNode): TrieNode => {
  const encoded = toRlp(node as never);
  return (encoded.length - 2) / 2 < 32 ? node : keccak256(encoded);
};
function buildTrie(items: { key: number[]; value: Hex }[], depth: number): TrieNode {
  const first = items[0] as { key: number[]; value: Hex };
  if (items.length === 1) return [hexPrefix(first.key.slice(depth), true), first.value];
  let shared = 0;
  for (;;) {
    const c = first.key[depth + shared];
    if (c === undefined || items.some((i) => i.key[depth + shared] !== c)) break;
    shared++;
  }
  if (shared > 0)
    return [hexPrefix(first.key.slice(depth, depth + shared), false), childRef(buildTrie(items, depth + shared))];
  const branch: TrieNode[] = Array.from({ length: 17 }, () => "0x" as Hex);
  for (let n = 0; n < 16; n++) {
    const group = items.filter((i) => i.key[depth] === n);
    if (group.length) branch[n] = childRef(buildTrie(group, depth + 1));
  }
  const terminal = items.find((i) => i.key.length === depth);
  if (terminal) branch[16] = terminal.value;
  return branch;
}

/** Ordered Merkle-Patricia root of a block's receipts (keys rlp(index)), as in the block header. */
export function receiptsRootOf(receipts: RawReceipt[]): Hex {
  if (!receipts.length) return keccak256(toRlp("0x"));
  const items = receipts.map((r, i) => ({
    key: nibbles(toRlp(i === 0 ? "0x" : numberToHex(i))),
    value: encodeReceipt(r),
  }));
  return keccak256(toRlp(buildTrie(items, 0) as never));
}

// ------------------------------------------------------------------------------------------------- retrieval

type Probe = { kind: "found"; receipt: TransactionReceipt } | { kind: "null" } | { kind: "error"; category: string };

/** Classifies an RPC failure without leaking response bodies (URLs may carry API keys). */
export function classifyRpcError(error: unknown): string {
  const e = error as { name?: string; code?: number; status?: number; message?: string; details?: string };
  const text = `${e?.message ?? ""} ${e?.details ?? ""}`.toLowerCase();
  if (
    e?.status === 429 ||
    e?.code === -32005 ||
    e?.code === -32029 ||
    text.includes("too many requests") ||
    text.includes("rate limit")
  )
    return "rate-limited";
  if (e?.name === "TimeoutError" || text.includes("timed out") || text.includes("timeout")) return "timeout";
  if (e?.code === 4444 || text.includes("pruned")) return "pruned-history";
  if (e?.name === "HttpRequestError" || text.includes("fetch failed") || text.includes("econn")) return "transport";
  return "rpc-error";
}

async function probe(source: ReceiptSource, hash: Hex): Promise<Probe> {
  try {
    return { kind: "found", receipt: await source.pub.getTransactionReceipt({ hash }) };
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return { kind: "null" };
    return { kind: "error", category: classifyRpcError(error) };
  }
}

/** Fields that must agree between any two receipts for the same transaction. */
const canonical = (r: TransactionReceipt) =>
  JSON.stringify({
    hash: r.transactionHash.toLowerCase(),
    status: r.status,
    blockHash: r.blockHash.toLowerCase(),
    blockNumber: r.blockNumber.toString(),
    index: r.transactionIndex,
    logs: r.logs.map((l) => [
      l.address.toLowerCase(),
      l.topics.map((t) => t.toLowerCase()),
      l.data.toLowerCase(),
      String(l.logIndex),
    ]),
  });

async function blockReceipts(source: ReceiptSource, blockNumber: bigint): Promise<RawReceipt[] | null> {
  try {
    const raw = (await source.pub.request({
      method: "eth_getBlockReceipts" as never,
      params: [numberToHex(blockNumber)] as never,
    })) as RawReceipt[] | null;
    return Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function retrieveReceiptEvidence(o: {
  sources: ReceiptSource[];
  txHash: Hex;
  expectedChainId?: number;
  /** Defaults to `defaultCorroboration(expectedChainId ?? primary.pub.chain?.id)`. */
  corroboration?: Corroboration;
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ReceiptEvidence> {
  if (!o.sources.length) throw new Error("at least one settlement RPC source is required");
  const attempts = Math.max(1, Math.min(o.attempts ?? 4, 10));
  const base = o.baseDelayMs ?? 500;
  const maxDelay = o.maxDelayMs ?? 4_000;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const notes: string[] = [];
  const primary = o.sources[0] as ReceiptSource;
  const policy = o.corroboration ?? defaultCorroboration(o.expectedChainId ?? primary.pub.chain?.id);
  const groupOf = (s: ReceiptSource) => s.operator ?? "unknown";
  const chainVerified = new Set<ReceiptSource>(o.expectedChainId === undefined ? o.sources : []);

  // Chain identity: a source on another chain is never used (and is reported as a misconfiguration).
  let usable = o.sources;
  if (o.expectedChainId !== undefined) {
    const checked = await Promise.all(
      o.sources.map(async (s) => {
        try {
          const id = await s.pub.getChainId();
          if (id !== o.expectedChainId) notes.push(`${s.label}: wrong chain ${id}, excluded`);
          else chainVerified.add(s);
          return id === o.expectedChainId ? s : null;
        } catch (error) {
          notes.push(`${s.label}: chain identity unavailable (${classifyRpcError(error)})`);
          return s; // may still answer; any evidence it gives is cross-checked below
        }
      }),
    );
    usable = checked.filter((s): s is ReceiptSource => s !== null);
    if (!usable.length)
      return { status: "rpc-unavailable", detail: "no configured RPC is on the expected chain", attempts: 0, notes };
  }

  // Cross-source assurance needs at least two operator groups (or an operator-trusted own node) to be reachable at all.
  if (policy === "cross-source" && !usable.some((s) => s.trustedOwnNode)) {
    const groups = new Set(usable.map(groupOf));
    if (groups.size < 2)
      return {
        status: "insufficient-corroboration",
        detail: `cross-source corroboration requires settlement RPCs from at least two independent operators; configured: ${[...groups].join(", ")}. Add an RPC of another operator (SETTLEMENT_RPC_FALLBACK_URLS) or, for your own node only, set SETTLEMENT_RPC_TRUSTED_OWN_NODE=yes`,
        attempts: 0,
        notes,
      };
  }

  // Bounded rounds: load-balanced endpoints answer differently per request, so a null is retried with backoff.
  let found: { source: ReceiptSource; receipt: TransactionReceipt } | null = null;
  let sawNull = false;
  let round = 0;
  for (; round < attempts && !found; round++) {
    for (const s of usable) {
      const r = await probe(s, o.txHash);
      if (r.kind === "found") {
        found = { source: s, receipt: r.receipt };
        break;
      }
      if (r.kind === "null") sawNull = true;
      else notes.push(`${s.label}: ${r.category} (round ${round + 1})`);
    }
    if (!found && round + 1 < attempts) await sleep(Math.min(base * 2 ** round, maxDelay));
  }

  if (!found) {
    // Distinguish an unknown transaction from a known one whose receipt no configured RPC serves (pruned history).
    for (const s of usable) {
      try {
        const tx = await s.pub.getTransaction({ hash: o.txHash });
        if (tx.blockNumber !== null)
          return {
            status: "receipt-unavailable",
            detail: `transaction is included in block ${tx.blockNumber}, but no configured RPC returned its receipt after ${round} round(s) (pruned history?); add an archive RPC for this chain`,
            attempts: round,
            notes,
          };
      } catch {
        /* not found or unavailable on this source */
      }
    }
    return sawNull
      ? {
          status: "transaction-unknown",
          detail: `no configured RPC knows transaction ${o.txHash}`,
          attempts: round,
          notes,
        }
      : { status: "rpc-unavailable", detail: "every configured RPC failed", attempts: round, notes };
  }

  const { source, receipt } = found;
  if (receipt.transactionHash.toLowerCase() !== o.txHash.toLowerCase())
    return {
      status: "inconsistent",
      detail: `${source.label} returned a receipt for another transaction`,
      attempts: round,
      notes,
    };
  if (policy === "cross-source")
    return corroborate({
      source,
      receipt,
      usable,
      chainVerified,
      groupOf,
      round,
      attempts,
      base,
      maxDelay,
      sleep,
      notes,
      txHash: o.txHash,
    });
  if (source === primary)
    return { status: "found", receipt, source: source.label, binding: "primary", attempts: round, notes };

  // Fallback-served receipt: bind it to a block header, preferably from another source.
  const others = usable.filter((s) => s !== source);
  let header: { hash: Hex; receiptsRoot: Hex; from: string } | null = null;
  for (const s of others) {
    try {
      const b = await s.pub.getBlock({ blockNumber: receipt.blockNumber });
      if (b.hash) {
        header = { hash: b.hash, receiptsRoot: b.receiptsRoot, from: s.label };
        break;
      }
    } catch {
      /* try the next source */
    }
  }
  const independentHeader = header !== null;
  if (!header) {
    try {
      const b = await source.pub.getBlock({ blockNumber: receipt.blockNumber });
      if (b.hash) header = { hash: b.hash, receiptsRoot: b.receiptsRoot, from: source.label };
    } catch {
      /* unavailable */
    }
  }
  if (header && header.hash.toLowerCase() !== receipt.blockHash.toLowerCase())
    return {
      status: "inconsistent",
      detail: `${source.label} receipt block hash differs from the header served by ${header.from}`,
      attempts: round,
      notes,
    };

  if (header) {
    let mismatch = false;
    for (const s of [source, ...others]) {
      const all = await blockReceipts(s, receipt.blockNumber);
      if (!all) continue;
      if (receiptsRootOf(all).toLowerCase() !== header.receiptsRoot.toLowerCase()) {
        notes.push(`${s.label}: block receipts do not match receiptsRoot`);
        mismatch = true;
        continue;
      }
      const entry = all[receipt.transactionIndex];
      if (!entry || entry.transactionHash.toLowerCase() !== o.txHash.toLowerCase()) {
        mismatch = true;
        continue;
      }
      const verified = formatTransactionReceipt(entry as never) as TransactionReceipt;
      if (canonical(verified) !== canonical(receipt))
        return {
          status: "inconsistent",
          detail: `${source.label} receipt differs from the receipts-root-verified receipt`,
          attempts: round,
          notes,
        };
      return {
        status: "found",
        receipt: verified,
        source: source.label,
        binding: independentHeader ? "cross-source-receipts-root" : "single-source-receipts-root",
        attempts: round,
        notes,
      };
    }
    if (mismatch)
      return {
        status: "inconsistent",
        detail: "served block receipts do not match the block header's receiptsRoot",
        attempts: round,
        notes,
      };
  }

  // Receipts root not computable (eth_getBlockReceipts unsupported): accept only if another source agrees exactly,
  // or if the fallback is the only reachable configured source.
  for (const s of others) {
    const r = await probe(s, o.txHash);
    if (r.kind === "found") {
      if (canonical(r.receipt) !== canonical(receipt))
        return {
          status: "inconsistent",
          detail: `${source.label} and ${s.label} disagree on the receipt`,
          attempts: round,
          notes,
        };
      return {
        status: "found",
        receipt,
        source: source.label,
        binding: "cross-source-agreement",
        attempts: round,
        notes,
      };
    }
  }
  if (independentHeader)
    return {
      status: "unverifiable",
      detail: "fallback receipt could not be bound to the receipts root or confirmed by another source",
      attempts: round,
      notes,
    };
  return { status: "found", receipt, source: source.label, binding: "single-source", attempts: round, notes };
}

/**
 * `cross-source` policy: the receipt served by `source` must be corroborated by a source of another operator group
 * (whose chain identity was verified when an expected chain was given). Bounded rounds with backoff; contradictions
 * are `inconsistent`; otherwise `insufficient-corroboration`.
 */
async function corroborate(c: {
  source: ReceiptSource;
  receipt: TransactionReceipt;
  usable: ReceiptSource[];
  chainVerified: Set<ReceiptSource>;
  groupOf: (s: ReceiptSource) => string;
  round: number;
  attempts: number;
  base: number;
  maxDelay: number;
  sleep: (ms: number) => Promise<void>;
  notes: string[];
  txHash: Hex;
}): Promise<ReceiptEvidence> {
  const { source, receipt, notes } = c;
  const done = (binding: ReceiptBinding, verified: TransactionReceipt, extra?: string): ReceiptEvidence => {
    if (extra) notes.push(extra);
    return { status: "found", receipt: verified, source: source.label, binding, attempts: c.round, notes };
  };
  const inconsistent = (detail: string): ReceiptEvidence => ({
    status: "inconsistent",
    detail,
    attempts: c.round,
    notes,
  });
  if (source.trustedOwnNode)
    return done("trusted-own-node", receipt, `${source.label}: accepted alone as the operator-trusted own node`);

  const group = c.groupOf(source);
  const others = c.usable.filter((s) => s !== source);
  const independent = others.filter((s) => c.groupOf(s) !== group && c.chainVerified.has(s));
  for (const s of others)
    if (c.groupOf(s) === group)
      notes.push(`${s.label}: same operator as ${source.label} (${group}), not corroboration`);
  if (!independent.length)
    return {
      status: "insufficient-corroboration",
      detail: `receipt from ${source.label} (${group}) has no chain-verified source of another operator to corroborate it`,
      attempts: c.round,
      notes,
    };

  const receiptSets = new Map<ReceiptSource, RawReceipt[]>();
  const setOf = async (s: ReceiptSource) => {
    const cached = receiptSets.get(s);
    if (cached) return cached;
    const all = await blockReceipts(s, receipt.blockNumber);
    if (all) receiptSets.set(s, all);
    return all;
  };
  const target = canonical(receipt);
  for (let round = 0; round < c.attempts; round++) {
    for (const s of independent) {
      let header: { hash: Hex | null; receiptsRoot: Hex } | null = null;
      try {
        header = await s.pub.getBlock({ blockNumber: receipt.blockNumber });
      } catch (error) {
        notes.push(`${s.label}: header unavailable (${classifyRpcError(error)}, corroboration round ${round + 1})`);
      }
      if (header?.hash) {
        if (header.hash.toLowerCase() !== receipt.blockHash.toLowerCase())
          return inconsistent(`${source.label} receipt block hash differs from the header served by ${s.label}`);
        let mismatch = false;
        for (const r of [source, ...others]) {
          const all = await setOf(r);
          if (!all) continue;
          if (receiptsRootOf(all).toLowerCase() !== header.receiptsRoot.toLowerCase()) {
            if (!notes.includes(`${r.label}: block receipts do not match receiptsRoot`))
              notes.push(`${r.label}: block receipts do not match receiptsRoot`);
            mismatch = true;
            continue;
          }
          const entry = all[receipt.transactionIndex];
          if (!entry || entry.transactionHash.toLowerCase() !== c.txHash.toLowerCase()) {
            mismatch = true;
            continue;
          }
          const verified = formatTransactionReceipt(entry as never) as TransactionReceipt;
          if (canonical(verified) !== target)
            return inconsistent(`${source.label} receipt differs from the receipts-root-verified receipt`);
          return done(
            "cross-source-receipts-root",
            verified,
            `header from ${s.label} (${c.groupOf(s)}), receipts root recomputed from ${r.label}`,
          );
        }
        if (mismatch) return inconsistent("served block receipts do not match the block header's receiptsRoot");
      }
      // No receipts root computable with this source: an identical receipt from it is still corroboration.
      const p = await probe(s, c.txHash);
      if (p.kind === "found") {
        if (canonical(p.receipt) !== target)
          return inconsistent(`${source.label} and ${s.label} disagree on the receipt`);
        return done("cross-source-agreement", receipt, `identical receipt from ${s.label} (${c.groupOf(s)})`);
      }
      if (p.kind === "error") notes.push(`${s.label}: ${p.category} (corroboration round ${round + 1})`);
    }
    if (round + 1 < c.attempts) await c.sleep(Math.min(c.base * 2 ** round, c.maxDelay));
  }
  return {
    status: "insufficient-corroboration",
    detail: `receipt from ${source.label} (${group}) could not be corroborated by another operator (${independent.map((s) => `${s.label}: ${c.groupOf(s)}`).join(", ")}) after ${c.attempts} round(s)`,
    attempts: c.round,
    notes,
  };
}
