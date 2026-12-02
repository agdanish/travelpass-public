import { useMemo } from "react";
import { type FlowRow, STATIC, short, useJson, type World } from "../../api";

/** The principal-signed mandate the node serves (services/node `procurementMandate`: the authority plus its signature). */
export type Mandate = {
  v: number;
  mandateId: string;
  principalRef: string;
  principalSigner: string;
  agent: string;
  purposes: string[];
  maxPerPaymentUsd: string;
  dailyBudgetUsd: string;
  assets: { chainId: number; token: string }[];
  allowedJurisdictions: string[];
  humanPresence: string;
  validFrom: string;
  expiresAt: string;
  signature: string;
};

/** One payment that was checked against the mandate, read from its flow's data (what the node stored while it ran). */
export type Payment = {
  id: string;
  scenario: string;
  state: string;
  reason: string | null;
  createdAt: string;
  /** The HSP order's pay_to. */
  payee: string | null;
  amountUsd: string | null;
  /** The most this payment could be: the one-time step-up amount if one was approved, else the per-payment limit. */
  limitUsd: string | null;
  stepUpUsd: string | null;
  /** When the HSP quote stops being valid. */
  quoteExpiresAt: string | null;
  nonce: string | null;
  payer: string | null;
  purpose: string | null;
};

export type FieldKey = "payee" | "limit" | "expiry" | "nonce" | "signature" | "status";
export const FIELD_KEYS: readonly FieldKey[] = ["payee", "limit", "expiry", "nonce", "signature", "status"];

export type MandateStatus = "valid" | "notYet" | "expired";
export const mandateStatus = (m: Mandate, now = Date.now()): MandateStatus =>
  now < Date.parse(m.validFrom) ? "notYet" : now > Date.parse(m.expiresAt) ? "expired" : "valid";

const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function toPayment(f: FlowRow, mandate: Mandate | null): Payment {
  const order = rec(f.data.order);
  const prepared = rec(f.data.prepared);
  const step = rec(f.data.stepUp);
  const sel = rec(f.data.selected);
  const stepUpUsd = str(step?.amountUsd);
  return {
    id: f.id,
    scenario: f.scenario,
    state: f.state,
    reason: f.reason,
    createdAt: f.createdAt,
    payee: str(prepared?.payTo) ?? str(order?.payTo),
    amountUsd: str(order?.usd) ?? str(sel?.usd),
    limitUsd: stepUpUsd ?? mandate?.maxPerPaymentUsd ?? null,
    stepUpUsd,
    quoteExpiresAt: str(prepared?.quoteExpiresAt),
    nonce: str(prepared?.nonce),
    payer: str(prepared?.payer),
    purpose: str(sel?.purpose),
  };
}

/** The payment shown as JSON: only what the node stored, and the mandate it was checked against by id. */
export const paymentJson = (p: Payment, m: Mandate | null, signature: string | null) =>
  JSON.stringify(
    {
      flowId: p.id,
      scenario: p.scenario,
      state: p.state,
      ...(p.reason ? { reason: p.reason } : {}),
      mandateId: m?.mandateId ?? null,
      payee: p.payee,
      amountUsd: p.amountUsd,
      limitUsd: p.limitUsd,
      ...(p.stepUpUsd ? { stepUpUsd: p.stepUpUsd } : {}),
      quoteExpiresAt: p.quoteExpiresAt,
      nonce: p.nonce,
      authorizationSignature: signature,
    },
    null,
    2,
  );

/** The value each of the six fields shows in the scene, short: null where the node has not given it. */
export function fieldValue(
  key: FieldKey,
  m: Mandate | null,
  p: Payment | null,
  label: (s: MandateStatus) => string,
): string | null {
  switch (key) {
    case "payee":
      return p?.payee ? short(p.payee, 4) : null;
    case "limit":
      return m ? `${m.maxPerPaymentUsd} USD` : null;
    case "expiry":
      return m ? m.expiresAt.slice(0, 10) : null;
    case "nonce":
      return p?.nonce ? short(p.nonce, 4) : null;
    case "signature":
      return m?.signature ? short(m.signature, 4) : null;
    case "status":
      return m ? label(mandateStatus(m)) : null;
  }
}

/** The mandate on file and the payments checked against it. On the static site there is no node, so neither exists. */
export function useMandates() {
  const world = useJson<World>(STATIC ? null : "/api/world", 10_000);
  const flows = useJson<FlowRow[]>(STATIC ? null : "/api/flows", 10_000);
  const mandate = useMemo(() => {
    const m = world.data?.mandate as Partial<Mandate> | undefined;
    return m?.mandateId && m.signature ? (m as Mandate) : null;
  }, [world.data]);
  const payments = useMemo(
    () =>
      [...(flows.data ?? [])]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map((f) => toPayment(f, mandate)),
    [flows.data, mandate],
  );
  return {
    mandate,
    payments,
    /** The newest payment that locked a quote (it has a nonce), else the newest that got as far as an order: what the scene shows the payee and nonce of. */
    latest: payments.find((p) => p.nonce) ?? payments.find((p) => p.payee) ?? null,
    recorded: STATIC,
    loading: !STATIC && !world.data && !world.error,
    error: STATIC ? null : world.error,
    flowsLoading: !STATIC && !flows.data && !flows.error,
  };
}
export type Mandates = ReturnType<typeof useMandates>;
