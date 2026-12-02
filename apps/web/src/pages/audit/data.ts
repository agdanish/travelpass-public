import { useEffect, useMemo, useRef, useState } from "react";
import { type FlowEvent, type FlowRow, get, type LedgerRecord, STATIC, usd6, useJson } from "../../api";
import { explorerTx } from "../../explorer";
import { csv } from "./csv";

/** One line of the audit log: a flow event, with the scenario of the flow it belongs to. */
export type AuditEvent = FlowEvent & { scenario: string };
type FlowDetail = FlowRow & { events?: FlowEvent[] };
type ProofPayment = {
  flowId: string;
  scenario: string;
  status?: string;
  attributionVerified?: boolean | null;
  txHash?: string | null;
  chainId?: number | null;
};
type ProofDoc = { generatedAt?: string; mode?: string; payments?: ProofPayment[]; counters?: Record<string, number> };

export type Audit = {
  events: AuditEvent[];
  records: LedgerRecord[] | null;
  counters: Record<string, number> | null;
  /** The static site has no node: the log is built from the recorded proof.json instead. */
  recorded: boolean;
  status: "loading" | "ready" | "error";
  generatedAt?: string;
  /** The recorded snapshot's own mode ("live (HSP QA)", "sandbox ..."): a recording is never labelled by guesswork. */
  mode?: string;
};

const MAX_FLOWS = 30;
const byTime = (a: AuditEvent, b: AuditEvent) =>
  b.at.localeCompare(a.at) || a.flowId.localeCompare(b.flowId) || b.seq - a.seq;

/**
 * The audit log's data. Live: the events of the latest flows from the node (`/api/flows`, then `/api/flows/:id` for the events;
 * a flow is read again only when its state changes) and the ledger records (`/api/records`). Static: the payments of the recorded
 * proof.json, one line each (the snapshot has no per-payment time, so none is shown). Nothing is invented: a field the source
 * does not have stays empty.
 */
export function useAudit(): Audit {
  const flows = useJson<FlowRow[]>(STATIC ? null : "/api/flows", 10_000);
  const records = useJson<LedgerRecord[]>(STATIC ? null : "/api/records", 10_000);
  const proof = useJson<ProofDoc>(STATIC ? "./proof.json" : null);
  const [live, setLive] = useState<AuditEvent[] | null>(null);
  const cache = useRef(new Map<string, { state: string; events: AuditEvent[] }>());

  useEffect(() => {
    const list = flows.data;
    if (!list) return;
    let current = true;
    void (async () => {
      const latest = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_FLOWS);
      await Promise.all(
        latest.map(async (f) => {
          if (cache.current.get(f.id)?.state === f.state) return;
          try {
            const d = await get<FlowDetail>(`/api/flows/${encodeURIComponent(f.id)}`);
            cache.current.set(f.id, {
              state: f.state,
              events: (d.events ?? []).map((e) => ({ ...e, scenario: f.scenario })),
            });
          } catch {
            // a flow that cannot be read is left out of this pass and tried again at the next one
          }
        }),
      );
      if (current) setLive(latest.flatMap((f) => cache.current.get(f.id)?.events ?? []).sort(byTime));
    })();
    return () => {
      current = false;
    };
  }, [flows.data]);

  const recorded = useMemo(
    () =>
      (proof.data?.payments ?? []).map(
        (p): AuditEvent => ({
          flowId: p.flowId,
          scenario: p.scenario,
          seq: 1,
          at: "",
          state: p.status ?? "recorded",
          actor: "Recorded snapshot",
          title: { en: `Payment ${p.scenario} Recorded`, ko: `결제 ${p.scenario} 기록됨` },
          proof: p.txHash
            ? { kind: "settlement", txHash: p.txHash, url: explorerTx(p.chainId, p.txHash) ?? undefined }
            : undefined,
          data: p.attributionVerified === undefined ? undefined : { attributionVerified: p.attributionVerified },
        }),
      ),
    [proof.data],
  );

  if (STATIC) {
    return {
      events: [...recorded].sort(byTime),
      records: null,
      counters: proof.data?.counters ?? null,
      recorded: true,
      status: proof.data ? "ready" : proof.error ? "error" : "loading",
      generatedAt: proof.data?.generatedAt,
      mode: proof.data?.mode,
    };
  }
  return {
    events: live ?? [],
    records: records.data,
    counters: null,
    recorded: false,
    status: live ? "ready" : flows.error ? "error" : "loading",
  };
}

/* ───────────────────────────── The belt's items ───────────────────────────── */

export type BeltCard = { key: string; event: AuditEvent | null; json: string; bytes: number; fields: number };

const countFields = (v: unknown): number => {
  if (Array.isArray(v)) return v.reduce<number>((n, x) => n + countFields(x), 0);
  if (v && typeof v === "object") return Object.values(v).reduce<number>((n, x) => n + 1 + countFields(x), 0);
  return 0;
};
const sizeOf = (s: string) => new TextEncoder().encode(s).length;

/** The cards the scene's belt carries: the six latest events, each with its exact JSON (cycled when there are fewer than four). */
export function beltCards(events: readonly AuditEvent[]): BeltCard[] {
  const make = (e: AuditEvent, key: string): BeltCard => {
    const json = JSON.stringify(e, null, 2);
    return { key, event: e, json, bytes: sizeOf(json), fields: countFields(e) };
  };
  if (events.length === 0) {
    const json = JSON.stringify({ events: [] }, null, 2);
    return [{ key: "empty", event: null, json, bytes: sizeOf(json), fields: 1 }];
  }
  const latest = events.slice(0, 6);
  const cards = latest.map((e) => make(e, `${e.flowId}-${e.seq}`));
  for (let i = 0; cards.length < 4; i++) {
    const e = latest[i % latest.length];
    cards.push(make(e, `${e.flowId}-${e.seq}-r${i}`));
  }
  return cards;
}

/* ───────────────────────────── Filtering and export ───────────────────────────── */

export type Filter = { query: string; scenario: string };
export const filterEvents = (events: readonly AuditEvent[], f: Filter): AuditEvent[] => {
  const q = f.query.trim().toLowerCase();
  return events.filter((e) => {
    if (f.scenario && e.scenario !== f.scenario) return false;
    if (!q) return true;
    return [e.flowId, e.scenario, e.state, e.actor, e.title.en, e.title.ko, e.detail ?? "", e.proof?.txHash ?? ""].some(
      (s) => s.toLowerCase().includes(q),
    );
  });
};

/** One CSV cell: quoted when it needs to be, and defused when a spreadsheet would run it as a formula. */

export const eventsCsv = (events: readonly AuditEvent[]) =>
  csv(
    [
      "at",
      "flowId",
      "scenario",
      "seq",
      "state",
      "actor",
      "title_en",
      "title_ko",
      "detail",
      "proofKind",
      "txHash",
      "proofUrl",
    ],
    events.map((e) => [
      e.at,
      e.flowId,
      e.scenario,
      e.seq,
      e.state,
      e.actor,
      e.title.en,
      e.title.ko,
      e.detail,
      e.proof?.kind,
      e.proof?.txHash,
      e.proof?.url,
    ]),
  );

const usdOf = (v: string) => {
  try {
    return usd6(v);
  } catch {
    return "";
  }
};
export const recordsCsv = (records: readonly LedgerRecord[]) =>
  csv(
    [
      "recordId",
      "status",
      "originatorInstitution",
      "beneficiaryInstitution",
      "originatorAgent",
      "beneficiaryAgent",
      "amountUsd",
      "reasonCode",
      "reason_en",
      "reason_ko",
      "settlementTxHash",
      "tokenTotalRaw",
      "createdAt",
      "txs",
    ],
    records.map((r) => [
      r.recordId,
      r.status,
      r.originatorInstitution,
      r.beneficiaryInstitution,
      r.originatorAgent,
      r.beneficiaryAgent,
      usdOf(r.amountUsd6),
      r.reasonCode,
      r.reasonText?.en,
      r.reasonText?.ko,
      r.settlementTxHash,
      r.tokenTotalRaw,
      r.createdAt,
      r.txs.map((t) => `${t.kind}:${t.hash}`).join(";"),
    ]),
  );

/** A JSON export: what the node serves, with the time of the export and where it came from. */
export const exportJson = (
  key: "events" | "records",
  rows: readonly unknown[],
  source: "live" | "recorded",
  filter?: Filter,
) =>
  `${JSON.stringify({ exportedAt: new Date().toISOString(), source, ...(filter ? { filter } : {}), count: rows.length, [key]: rows }, null, 2)}\n`;

export const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");

/** Saves text as a file from the browser itself: nothing is sent anywhere. */
export function download(name: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
