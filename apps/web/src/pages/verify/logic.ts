import { type FlowRow, get, type LedgerRecord, usd6, type World } from "../../api";
import { explorerTx } from "../../explorer";

/**
 * Verify Payment: what the lookup checks, as plain functions over the node's existing endpoints (`/api/records`,
 * `/api/flows`, `/api/proof`, `/api/world`) or, on the static site, over the recorded proof.json. Nothing here is typed in
 * by hand and nothing is guessed: a value the node does not have is simply not shown.
 */
export type CheckKey = "record" | "status" | "attested" | "settlement" | "amount" | "onchain" | "refusal" | "snapshot";
export type Check = { key: CheckKey; ok: boolean; detail?: string };
export type Outcome = "verified" | "refused" | "open" | "mismatch" | "notfound" | "invalid";
export type Tx = { kind: string; hash: string; url: string | null };
export type Facts = {
  flowId?: string;
  scenario?: string;
  state?: string;
  recordId?: string;
  status?: string;
  usd?: string;
  raw?: string;
  reason?: string;
  txs: Tx[];
  hspStatus?: string;
  attribution?: boolean | null;
  bundleAvailable?: boolean;
};
export type Result = {
  outcome: Outcome;
  query: string;
  checks: Check[];
  facts: Facts;
  /** Read from the recorded proof.json (static site) instead of the live node. */
  recorded: boolean;
  /** Which rail the data comes from, when the source says so. */
  mode?: "sandbox" | "live";
};

type ProofPayment = {
  flowId: string;
  scenario: string;
  status?: string;
  attributionVerified?: boolean | null;
  txHash?: string | null;
  chainId?: number | null;
  tokenTotalRaw?: string;
};
export type ProofDoc = { mode?: string; payments?: ProofPayment[] };
type FlowDetail = FlowRow & { events?: unknown[] };

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ID = /^[A-Za-z0-9_-]{4,80}$/;
export const classify = (q: string): "hash" | "id" | "bad" => (HASH.test(q) ? "hash" : ID.test(q) ? "id" : "bad");
/** A proof's own mode string says "live" or "live (HSP QA)" for a real run and "sandbox" otherwise. */
const railOf = (proof: ProofDoc | null): "sandbox" | "live" => (proof?.mode?.startsWith("live") ? "live" : "sandbox");

const low = (s?: string | null) => (s ?? "").toLowerCase();
const blank = (query: string, outcome: Outcome, recorded = false): Result => ({
  outcome,
  query,
  checks: [],
  facts: { txs: [] },
  recorded,
});

async function tryGet<T>(path: string): Promise<T | null> {
  try {
    return await get<T>(path);
  } catch {
    return null;
  }
}

function usdOf(v: string): string | undefined {
  try {
    return usd6(v);
  } catch {
    return undefined;
  }
}

/** Compare the exact settled token units with the authorized quote; nominal USD excludes fees and rate effects. */
function sameAmount(authorized: unknown, raw: unknown): boolean | undefined {
  if (typeof authorized !== "string" || typeof raw !== "string" || !/^\d+$/.test(authorized) || !/^\d+$/.test(raw))
    return undefined;
  try {
    return BigInt(authorized) === BigInt(raw);
  } catch {
    return undefined;
  }
}

export async function verifyLive(input: string): Promise<Result> {
  const query = input.trim();
  const kind = classify(query);
  if (kind === "bad") return blank(query, "invalid");
  const [records, flows, proof, world] = await Promise.all([
    tryGet<LedgerRecord[]>("/api/records"),
    tryGet<FlowRow[]>("/api/flows"),
    tryGet<ProofDoc>("/api/proof"),
    tryGet<World>("/api/world"),
  ]);
  if (!records && !flows) throw new Error("unreachable");
  const q = low(query);
  let flow: FlowDetail | null = null;
  let record: LedgerRecord | undefined;
  if (kind === "id") {
    flow = await tryGet<FlowDetail>(`/api/flows/${encodeURIComponent(query)}`);
  } else {
    record = records?.find(
      (r) => low(r.recordId) === q || low(r.settlementTxHash) === q || r.txs.some((t) => low(t.hash) === q),
    );
    const viaRecord = record
      ? flows?.find((f) => low(String(f.data?.recordId ?? "")) === low(record?.recordId))
      : undefined;
    const flowId = viaRecord?.id ?? proof?.payments?.find((p) => low(p.txHash) === q)?.flowId;
    if (flowId) flow = await tryGet<FlowDetail>(`/api/flows/${encodeURIComponent(flowId)}`);
  }
  if (flow && !record) {
    const rid = low(String(flow.data?.recordId ?? ""));
    record = rid ? records?.find((r) => low(r.recordId) === rid) : undefined;
  }
  if (!flow && !record) return blank(query, "notfound");
  const pay = proof?.payments?.find((p) => p.flowId === flow?.id);
  return judge(query, flow, record, pay, world?.mode ?? railOf(proof));
}

function judge(
  query: string,
  flow: FlowDetail | null,
  record: LedgerRecord | undefined,
  pay: ProofPayment | undefined,
  mode: "sandbox" | "live",
): Result {
  const checks: Check[] = [];
  const facts: Facts = { txs: [] };
  if (flow) {
    facts.flowId = flow.id;
    facts.scenario = flow.scenario;
    facts.state = flow.state;
    facts.bundleAvailable =
      flow.state === "DONE" &&
      Boolean(flow.data?.publicPreparation) &&
      Array.isArray((flow.data?.authorization as { consents?: unknown[] } | undefined)?.consents);
    if (flow.reason) facts.reason = flow.reason;
  }
  if (pay) {
    if (pay.status) facts.hspStatus = pay.status;
    facts.attribution = pay.attributionVerified ?? null;
  }
  if (!record) {
    const refused = flow?.state === "REFUSED";
    return { outcome: refused ? "refused" : "open", query, checks, facts, recorded: false, mode };
  }

  facts.recordId = record.recordId;
  facts.status = record.status;
  const usd = usdOf(record.amountUsd6);
  if (usd) facts.usd = usd;
  if (record.tokenTotalRaw) facts.raw = record.tokenTotalRaw;
  if (record.reasonCode) facts.reason = record.reasonCode;
  facts.txs = record.txs.map((t) => ({ kind: t.kind, hash: t.hash, url: t.url }));
  const settle = record.settlementTxHash;
  if (settle && !facts.txs.some((t) => low(t.hash) === low(settle))) {
    facts.txs.push({ kind: "settlement", hash: settle, url: null });
  }
  checks.push({ key: "record", ok: true, detail: record.recordId });

  let outcome: Outcome = "open";
  if (record.status === "Settled") {
    checks.push({ key: "attested", ok: record.txs.some((t) => /attest/i.test(t.kind)) });
    checks.push({ key: "settlement", ok: Boolean(settle), detail: settle || undefined });
    const authorized =
      (flow?.data?.prepared as { tokenTotalRaw?: unknown } | undefined)?.tokenTotalRaw ?? pay?.tokenTotalRaw;
    const same = sameAmount(authorized, record.tokenTotalRaw);
    checks.push({
      key: "amount",
      ok: same === true,
      ...(same === undefined ? { detail: "authorized raw amount unavailable" } : {}),
    });
    const ver = (flow?.data?.verification as { ok?: unknown } | undefined)?.ok;
    if (typeof ver === "boolean") checks.push({ key: "onchain", ok: ver });
    outcome = same === undefined ? "open" : checks.every((c) => c.ok) ? "verified" : "mismatch";
  } else if (record.status === "Refused" || record.status === "Voided") {
    const noTransfer = !settle;
    checks.push({ key: "refusal", ok: noTransfer, detail: record.reasonCode || undefined });
    outcome = noTransfer ? "refused" : "mismatch";
  } else {
    checks.push({ key: "status", ok: false, detail: record.status });
  }
  return { outcome, query, checks, facts, recorded: false, mode };
}

/** Static site: only the recorded proof snapshot can be searched. */
export function verifyRecorded(input: string, proof: ProofDoc | null): Result {
  const query = input.trim();
  if (classify(query) === "bad") return blank(query, "invalid", true);
  const q = low(query);
  const pay = proof?.payments?.find((p) => low(p.flowId) === q || low(p.txHash) === q);
  const mode = railOf(proof);
  if (!pay) return { ...blank(query, "notfound", true), mode };
  const final = pay.status === "payment-safe" || pay.status === "payment-finalized";
  const checks: Check[] = [
    { key: "snapshot", ok: true },
    { key: "status", ok: final, detail: pay.status },
    { key: "settlement", ok: Boolean(pay.txHash), detail: pay.txHash ?? undefined },
  ];
  return {
    outcome: final && pay.txHash ? "verified" : "open",
    query,
    checks,
    facts: {
      flowId: pay.flowId,
      scenario: pay.scenario,
      ...(pay.status ? { hspStatus: pay.status } : {}),
      attribution: pay.attributionVerified ?? null,
      txs: pay.txHash ? [{ kind: "settlement", hash: pay.txHash, url: explorerTx(pay.chainId, pay.txHash) }] : [],
    },
    recorded: true,
    mode,
  };
}

/** Colour of the eye's star: teal when verified, amber when nothing was paid or it is still open, red when it does not add up. */
export function tintOf(o: Outcome): "ok" | "warn" | "bad" {
  return o === "verified" ? "ok" : o === "refused" || o === "open" ? "warn" : "bad";
}
