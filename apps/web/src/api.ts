import { useCallback, useEffect, useRef, useState } from "react";

export const STATIC = import.meta.env.VITE_STATIC === "1";
export const API = ((import.meta.env.VITE_API_BASE as string | undefined) ?? "").replace(/\/$/, "");
/**
 * Browser demo (Pages build): the same pages and API calls, answered in the browser by replays of the real sandbox
 * node (src/demo/engine.ts). Simulated payment rail; the shell labels it on every page.
 */
export const DEMO = import.meta.env.VITE_DEMO === "1";
const demo = () => import("./demo/engine").then((m) => m.demoEngine());

export type Bi = { en: string; ko: string };
export type FlowEvent = {
  flowId: string;
  seq: number;
  at: string;
  state: string;
  actor: string;
  title: Bi;
  detail?: string;
  proof?: {
    kind: string;
    chainId?: number;
    txHash?: string;
    url?: string;
    paymentRequestId?: string;
    flowIdHsp?: string;
  };
  data?: Record<string, unknown>;
};
export type Approval = {
  id: string;
  flowId: string;
  kind: "step-up" | "pre-sign" | "pre-submit";
  status: string;
  createdAt: string;
  /** Set by the node once the approval is decided (approved, declined or expired). */
  decidedAt?: string;
  decidedBy?: string;
  shown: {
    payTo: string;
    payer: string;
    tokenTotalRaw: string;
    tokenAmountHuman: string;
    network: string;
    merchantName: string;
    usd: string;
    krwIndicative?: string;
    checks: { label: string; ok: boolean }[];
    quoteExpiresAt?: string;
  };
};
export type FlowRow = {
  id: string;
  scenario: string;
  state: string;
  reason: string | null;
  createdAt: string;
  data: Record<string, unknown>;
};
export type AgentInfo = {
  id: string;
  name: string;
  role: string;
  institutionId: string;
  principal: { id: string; legalName: string };
  address: string;
  addressUrl?: string;
  offers: { sku: string; label: string; usd: string; labelKo?: string; purpose?: string; description?: string }[];
  cardUrl: string;
  onchain: { status: string; active: boolean; denyReason: string; institutionId: string };
  freeze: { txHash: string; blockTime: string; by: string } | null;
};
export type World = {
  mode: "sandbox" | "live";
  merchantName: string;
  fictional: string;
  ledger: {
    chainId: number;
    label: string;
    registry: string;
    ledger: string;
    registryUrl?: string;
    ledgerUrl?: string;
  };
  settlement: { chainId: number; label: string; token: { address: string; symbol: string; decimals: number } };
  mandate: Record<string, unknown>;
  institutions: {
    id: string;
    name: string;
    jurisdiction: string;
    /** The node sends the rest of its `INSTITUTIONS` entry too (services/node/src/world.ts). */
    legalName?: string;
    town?: string;
    lei?: string;
    riskTier?: string;
    onchain: { status: string; signer: string } | null;
  }[];
  agents: AgentInfo[];
};
export type LedgerRecord = {
  recordId: string;
  status: string;
  originatorInstitution: string;
  beneficiaryInstitution: string;
  originatorAgent: string;
  beneficiaryAgent: string;
  amountUsd6: string;
  reasonCode: string;
  reasonText: Bi | null;
  settlementTxHash: string;
  tokenTotalRaw: string;
  createdAt: string | null;
  txs: { hash: string; kind: string; url: string | null }[];
};

const TOKEN_KEY = (k: string) => `travelpass.token.${k}`;
export const tokens = {
  get: (k: "approver" | "admin" | "regulator") => {
    try {
      return localStorage.getItem(TOKEN_KEY(k)) ?? "";
    } catch {
      return "";
    }
  },
  set: (k: "approver" | "admin" | "regulator", v: string) => {
    try {
      localStorage.setItem(TOKEN_KEY(k), v);
    } catch {
      /* storage unavailable */
    }
  },
};

export async function get<T>(path: string): Promise<T> {
  if (DEMO) {
    const r = await (await demo()).handle("GET", path, undefined);
    if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.json)}`);
    return r.json as T;
  }
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function post<T>(path: string, body: unknown, token?: string): Promise<T> {
  if (DEMO) {
    const r = await (await demo()).handle("POST", path, body);
    const json = r.json as T & { error?: string };
    if (r.status >= 400) throw Object.assign(new Error(json.error ?? `HTTP ${r.status}`), { status: r.status });
    return json;
  }
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(json.error ?? `HTTP ${res.status}`), { status: res.status });
  return json;
}

export function useJson<T>(path: string | null, intervalMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await get<T>(path));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    if (!intervalMs) return;
    const t = setInterval(() => void reload(), intervalMs);
    return () => clearInterval(t);
  }, [reload, intervalMs]);
  return { data, error, reload };
}

/** Live FlowEvents over SSE (all flows). */
export function useEvents(onEvent: (e: FlowEvent) => void) {
  const cb = useRef(onEvent);
  cb.current = onEvent;
  useEffect(() => {
    if (STATIC) return;
    if (DEMO) {
      let off: (() => void) | undefined;
      let gone = false;
      void demo().then((e) => {
        if (!gone) off = e.subscribe((ev) => cb.current(ev)) as () => void;
      });
      return () => {
        gone = true;
        off?.();
      };
    }
    const es = new EventSource(`${API}/api/events`);
    es.onmessage = (m) => {
      try {
        cb.current(JSON.parse(m.data) as FlowEvent);
      } catch {
        /* ignore */
      }
    };
    return () => es.close();
  }, []);
}

export const short = (h?: string | null, n = 6) =>
  !h ? "-" : h.length <= 2 + 2 * n ? h : `${h.slice(0, 2 + n)}…${h.slice(-n)}`;
export const usd6 = (v: string | number | bigint) => {
  const n = BigInt(v);
  const s = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${n / 1_000_000n}.${s}`;
};
