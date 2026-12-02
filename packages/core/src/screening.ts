import type { Address, Hex } from "viem";
import { z } from "zod";
import { formatUsd } from "./money";
import type { ReasonCode } from "./reasons";

/** SDD §6.6 - deterministic screening. The AI may only add an explanation afterwards. */
export const CHECK_IDS = [
  "REGISTRY_AGENT_ACTIVE",
  "REGISTRY_INSTITUTION_ACTIVE",
  "DENYLIST",
  "WATCHLIST_NAME",
  "COUNTERPARTY_RISK",
  "JURISDICTION",
  "AMOUNT_LIMIT",
  "AUTHORITY_VALID",
  "STRUCTURING",
  "TRAVEL_RULE_COMPLETE",
  "KYC_PROOF",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];
export type CheckResult = "PASS" | "FAIL" | "WARN" | "SKIP";

export type Check = { id: CheckId; result: CheckResult; detail: string; code?: ReasonCode };

export const ScreeningReportSchema = z.object({
  v: z.literal(1),
  recordId: z.string(),
  screeningInstitutionId: z.string(),
  subjectRole: z.enum(["originator", "beneficiary"]),
  subjectAgent: z.string(),
  checks: z.array(
    z.object({
      id: z.enum(CHECK_IDS),
      result: z.enum(["PASS", "FAIL", "WARN", "SKIP"]),
      detail: z.string(),
      code: z.string().optional(),
    }),
  ),
  verdict: z.enum(["APPROVE", "REFUSE", "REVIEW"]),
  reasonCode: z.string().optional(),
  screenedAt: z.string(),
  engine: z.literal("travelpass-screening@1"),
  explanation: z.object({ en: z.string(), ko: z.string() }).optional(),
});
export type ScreeningReport = z.infer<typeof ScreeningReportSchema>;

// ---------------------------------------------------------------- names

const LEGAL_SUFFIXES = new Set(["LTD", "LIMITED", "LLC", "INC", "CO", "CORP", "CORPORATION", "COMPANY", "PLC"]);

/** Uppercase; strip the demo "(fictional)" label, punctuation, Korean and Latin legal-form words; collapse spaces. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/\(fictional\)|\(가상\)/gi, " ")
    .replace(/주식회사|\(주\)|㈜/g, " ")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w && !LEGAL_SUFFIXES.has(w))
    .join(" ")
    .trim();
}

/** Jaro–Winkler similarity (prefix scale 0.1, max prefix 4). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 1;
  if (!a.length || !b.length) return 0;
  const s1 = [...a];
  const s2 = [...b];
  const range = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array<boolean>(s1.length).fill(false);
  const m2 = new Array<boolean>(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, s2.length);
    for (let j = lo; j < hi; j++) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = true;
      m2[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < s1.length && prefix < s2.length && s1[prefix] === s2[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

export type WatchlistEntry = { id: string; name: string; list: string; note?: string };
export const WATCHLIST_THRESHOLD = 0.92;

export function matchWatchlist(
  name: string,
  entries: readonly WatchlistEntry[],
): { entry: WatchlistEntry; score: number; exact: boolean } | null {
  const n = normalizeName(name);
  if (!n) return null;
  let best: { entry: WatchlistEntry; score: number; exact: boolean } | null = null;
  for (const entry of entries) {
    const e = normalizeName(entry.name);
    const exact = e === n;
    const score = exact ? 1 : jaroWinkler(n, e);
    if (score >= WATCHLIST_THRESHOLD && (!best || score > best.score)) best = { entry, score, exact };
  }
  return best;
}

// ---------------------------------------------------------------- structuring

export type VelocityEntry = { atMs: number; amountUsd6: bigint };

export const STRUCTURING_COUNT = 3;
export const STRUCTURING_COUNT_WINDOW_MS = 120_000;

/**
 * Structuring at machine speed, per (originator agent → beneficiary agent): ≥ 3 payments that each stay
 * BELOW the mandate's per-payment limit within 120 s (this one included). A payment at or above the
 * limit took the step-up path and is not a split. (Errata 2026-11-24: the 10-minute cumulative rule
 * flagged ordinary repeat purchases and was dropped.)
 */
export function detectStructuring(
  history: readonly VelocityEntry[],
  current: VelocityEntry,
  maxPerPaymentUsd6: bigint,
): { flagged: boolean; detail: string } {
  if (current.amountUsd6 >= maxPerPaymentUsd6) {
    return { flagged: false, detail: "at or above the per-payment limit (step-up path), not a split" };
  }
  const recent = history.filter(
    (h) =>
      h.atMs <= current.atMs &&
      current.atMs - h.atMs <= STRUCTURING_COUNT_WINDOW_MS &&
      h.amountUsd6 < maxPerPaymentUsd6,
  );
  const count = recent.length + 1;
  const total = recent.reduce((s, h) => s + h.amountUsd6, current.amountUsd6);
  if (count >= STRUCTURING_COUNT) {
    return {
      flagged: true,
      detail: `${count} sub-limit payments to the same payee within 120 s (total ${formatUsd(total)} USD)`,
    };
  }
  return { flagged: false, detail: `${count} sub-limit payment(s) to this payee within 120 s` };
}

// ---------------------------------------------------------------- report

export function decideVerdict(checks: readonly Check[]): {
  verdict: ScreeningReport["verdict"];
  reasonCode?: ReasonCode;
} {
  const fail = checks.find((c) => c.result === "FAIL");
  if (fail) return { verdict: "REFUSE", reasonCode: fail.code ?? "SCREENING_REVIEW" };
  const warn = checks.find((c) => c.result === "WARN");
  if (warn) return { verdict: "REVIEW", reasonCode: warn.id === "STRUCTURING" ? "STRUCTURING" : "SCREENING_REVIEW" };
  return { verdict: "APPROVE" };
}

/** P0 policy: REVIEW is treated as a refusal. */
export function isApproved(report: Pick<ScreeningReport, "verdict">): boolean {
  return report.verdict === "APPROVE";
}

export type RegistryView = {
  agentStatus(
    agent: Address,
  ): Promise<{ registered: boolean; status: "None" | "Active" | "Frozen" | "Revoked"; institutionId: string }>;
  institutionActive(institutionId: string): Promise<boolean>;
  denyReason(account: Address): Promise<string>;
};

export type ScreeningInput = {
  recordId: Hex;
  screeningInstitutionId: string;
  subjectRole: "originator" | "beneficiary";
  subjectAgent: Address;
  subjectLegalName: string;
  subjectInstitutionId: string;
  subjectInstitutionRiskTier: "LOW" | "MEDIUM" | "HIGH" | undefined;
  jurisdictions: string[];
  blockedJurisdictions: readonly string[];
  watchlist: readonly WatchlistEntry[];
  amountUsd6: bigint;
  institutionLimitUsd6: bigint;
  travelRule: { complete: boolean; missing: string[] };
  authority?: { ok: boolean; code?: ReasonCode; detail: string };
  structuring?: { flagged: boolean; detail: string };
  kyc?: { hasRecord: boolean; nexaIdVerified?: boolean };
  now: Date;
};

const roleCode = <A extends ReasonCode, B extends ReasonCode>(role: "originator" | "beneficiary", o: A, b: B) =>
  role === "originator" ? o : b;

export async function screen(input: ScreeningInput, registry: RegistryView): Promise<ScreeningReport> {
  const checks: Check[] = [];
  const agent = await registry.agentStatus(input.subjectAgent);
  if (!agent.registered) {
    checks.push({
      id: "REGISTRY_AGENT_ACTIVE",
      result: "FAIL",
      detail: "agent not registered",
      code: "AGENT_NOT_REGISTERED",
    });
  } else if (agent.status !== "Active") {
    checks.push({
      id: "REGISTRY_AGENT_ACTIVE",
      result: "FAIL",
      detail: `agent is ${agent.status} on HSK`,
      code: "AGENT_FROZEN",
    });
  } else {
    checks.push({ id: "REGISTRY_AGENT_ACTIVE", result: "PASS", detail: "agent active on HSK" });
  }
  const instActive = agent.registered ? await registry.institutionActive(agent.institutionId) : false;
  checks.push(
    instActive
      ? { id: "REGISTRY_INSTITUTION_ACTIVE", result: "PASS", detail: `${agent.institutionId} active` }
      : {
          id: "REGISTRY_INSTITUTION_ACTIVE",
          result: "FAIL",
          detail: "institution not active",
          code: "INSTITUTION_INACTIVE",
        },
  );
  const deny = await registry.denyReason(input.subjectAgent);
  checks.push(
    deny
      ? {
          id: "DENYLIST",
          result: "FAIL",
          detail: `wallet deny-listed by regulator (${deny})`,
          code: roleCode(input.subjectRole, "DENYLIST_ORIGINATOR", "DENYLIST_BENEFICIARY"),
        }
      : { id: "DENYLIST", result: "PASS", detail: "not on deny list" },
  );
  const hit = matchWatchlist(input.subjectLegalName, input.watchlist);
  checks.push(
    hit
      ? {
          id: "WATCHLIST_NAME",
          result: "FAIL",
          detail: `matches ${hit.entry.list} entry ${hit.entry.id} (${hit.exact ? "exact" : `score ${hit.score.toFixed(3)}`})`,
          code: roleCode(input.subjectRole, "WATCHLIST_ORIGINATOR", "WATCHLIST_BENEFICIARY"),
        }
      : { id: "WATCHLIST_NAME", result: "PASS", detail: "no watch-list match ≥ 0.92" },
  );
  const tier = input.subjectInstitutionRiskTier;
  checks.push(
    tier === "HIGH"
      ? {
          id: "COUNTERPARTY_RISK",
          result: "FAIL",
          detail: `${input.subjectInstitutionId} rated HIGH`,
          code: "COUNTERPARTY_RISK",
        }
      : tier
        ? { id: "COUNTERPARTY_RISK", result: "PASS", detail: `${input.subjectInstitutionId} rated ${tier}` }
        : {
            id: "COUNTERPARTY_RISK",
            result: "FAIL",
            detail: "institution has no risk rating",
            code: "COUNTERPARTY_RISK",
          },
  );
  const blocked = input.jurisdictions.filter((j) => input.blockedJurisdictions.includes(j));
  checks.push(
    blocked.length
      ? { id: "JURISDICTION", result: "FAIL", detail: `blocked: ${blocked.join(", ")}`, code: "JURISDICTION_BLOCKED" }
      : { id: "JURISDICTION", result: "PASS", detail: input.jurisdictions.join(" → ") },
  );
  checks.push(
    input.amountUsd6 > input.institutionLimitUsd6
      ? {
          id: "AMOUNT_LIMIT",
          result: "FAIL",
          detail: "above institution agent-payment limit",
          code: "MANDATE_EXCEEDED",
        }
      : { id: "AMOUNT_LIMIT", result: "PASS", detail: "within institution agent-payment limit" },
  );
  if (input.authority) {
    checks.push(
      input.authority.ok
        ? { id: "AUTHORITY_VALID", result: "PASS", detail: input.authority.detail }
        : {
            id: "AUTHORITY_VALID",
            result: "FAIL",
            detail: input.authority.detail,
            code: input.authority.code ?? "AUTHORITY_INVALID",
          },
    );
  } else {
    checks.push({
      id: "AUTHORITY_VALID",
      result: "SKIP",
      detail: "mandate is verified by the counterparty institution",
    });
  }
  if (input.structuring) {
    checks.push(
      input.structuring.flagged
        ? { id: "STRUCTURING", result: "WARN", detail: input.structuring.detail, code: "STRUCTURING" }
        : { id: "STRUCTURING", result: "PASS", detail: input.structuring.detail },
    );
  } else {
    checks.push({ id: "STRUCTURING", result: "SKIP", detail: "velocity is tracked by the beneficiary institution" });
  }
  checks.push(
    input.travelRule.complete
      ? { id: "TRAVEL_RULE_COMPLETE", result: "PASS", detail: "IVMS101 + KR profile complete" }
      : {
          id: "TRAVEL_RULE_COMPLETE",
          result: "FAIL",
          detail: `missing ${input.travelRule.missing.join(", ")}`,
          code: "TRAVEL_RULE_INCOMPLETE",
        },
  );
  if (input.kyc) {
    checks.push(
      input.kyc.hasRecord
        ? {
            id: "KYC_PROOF",
            result: "PASS",
            detail: input.kyc.nexaIdVerified ? "KYC record on file · NexaID zkTLS proof ✓" : "KYC record on file",
          }
        : {
            id: "KYC_PROOF",
            result: "FAIL",
            detail: "no KYC record for the principal",
            code: "TRAVEL_RULE_INCOMPLETE",
          },
    );
  } else {
    checks.push({ id: "KYC_PROOF", result: "SKIP", detail: "KYC is held by the counterparty institution" });
  }
  const { verdict, reasonCode } = decideVerdict(checks);
  return {
    v: 1,
    recordId: input.recordId,
    screeningInstitutionId: input.screeningInstitutionId,
    subjectRole: input.subjectRole,
    subjectAgent: input.subjectAgent,
    checks,
    verdict,
    ...(reasonCode ? { reasonCode } : {}),
    screenedAt: input.now.toISOString(),
    engine: "travelpass-screening@1",
  };
}
