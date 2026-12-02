import type { HspClient, HspPaymentStatus } from "./types";
import { HspError } from "./types";

/** SDD §7.3 - HSP status rules from the official guide. */
export const KEEP_POLLING = [
  "payment-submitted",
  "payment-verified",
  "payment-processing",
  "payment-included",
  "payment-timeout",
] as const;
export const SUCCESS = ["payment-safe", "payment-finalized"] as const;
export const FAILURE = ["payment-failed"] as const;

export type StatusClass = "keep-polling" | "success" | "failure" | "unknown";

export function classifyStatus(status: string): StatusClass {
  if ((KEEP_POLLING as readonly string[]).includes(status)) return "keep-polling";
  if ((SUCCESS as readonly string[]).includes(status)) return "success";
  if ((FAILURE as readonly string[]).includes(status)) return "failure";
  return "unknown";
}

/** Guide wording for reports - never call an authorization amount "funds received". */
export const STATUS_REPORT: Record<string, { en: string; ko: string }> = {
  "payment-submitted": { en: "Submitted - not final", ko: "제출됨 - 최종 아님" },
  "payment-verified": { en: "Verified by HSP - not final", ko: "HSP 검증됨 - 최종 아님" },
  "payment-processing": { en: "Processing - not final", ko: "처리 중 - 최종 아님" },
  "payment-included": { en: "Included in a block - not final", ko: "블록에 포함됨 - 최종 아님" },
  "payment-timeout": { en: "Timeout (recoverable) - still polling", ko: "시간 초과(복구 가능) - 계속 조회 중" },
  "payment-safe": {
    en: "On-chain with half of the required block confirmations - not yet finalized",
    ko: "온체인에 기록되었고 필요한 블록 확인의 절반을 받았습니다 - 아직 최종 확정 아님",
  },
  "payment-finalized": { en: "Reached final confirmation (irreversible)", ko: "최종 확인 완료(되돌릴 수 없음)" },
  "payment-failed": { en: "Failed", ko: "실패" },
};

export type PollUpdate =
  | { kind: "status"; at: Date; status: HspPaymentStatus; class: StatusClass }
  | { kind: "error"; at: Date; code: string; message: string };

export type PollOutcome =
  | { kind: "success"; status: HspPaymentStatus; pending: boolean }
  | { kind: "failed"; status: HspPaymentStatus; reason: string }
  | { kind: "verified-onchain"; lastError: string; pending: boolean }
  | { kind: "unresolved"; last?: HspPaymentStatus; lastError?: string };

/**
 * Polls query_payment every `intervalMs` (15 s) with the same ids; keeps polling on submitted /
 * verified / processing / included / timeout and on unknown statuses (shown verbatim); stops on
 * safe / finalized / failed. After `pendingAfterMs` (10 min) fires onPending once ("Pending
 * confirmation") and keeps polling. On 10003/30001 errors runs the independent on-chain check before
 * deciding. Never creates a replacement order and never resubmits.
 */
export async function pollPayment(o: {
  client: HspClient;
  flowId: string;
  paymentRequestId: string;
  expectedMerchantName: string;
  intervalMs?: number;
  pendingAfterMs?: number;
  maxMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onUpdate?: (u: PollUpdate) => void;
  onPending?: () => void;
  verifyOnChain?: () => Promise<boolean>;
  signal?: AbortSignal;
}): Promise<PollOutcome> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const interval = o.intervalMs ?? 15_000;
  const pendingAfter = o.pendingAfterMs ?? 600_000;
  const maxMs = o.maxMs ?? 3_600_000;
  const started = now();
  let pending = false;
  let last: HspPaymentStatus | undefined;
  let lastError: string | undefined;
  for (;;) {
    if (o.signal?.aborted)
      return { kind: "unresolved", ...(last ? { last } : {}), ...(lastError ? { lastError } : {}) };
    try {
      const s = await o.client.queryPayment({
        flowId: o.flowId,
        expectedMerchantName: o.expectedMerchantName,
      });
      last = s;
      const cls = classifyStatus(s.status);
      o.onUpdate?.({ kind: "status", at: new Date(now()), status: s, class: cls });
      if (cls === "success") return { kind: "success", status: s, pending };
      if (cls === "failure") return { kind: "failed", status: s, reason: s.statusReason ?? "unavailable" };
    } catch (e) {
      const code = e instanceof HspError ? e.code : "QUERY_ERROR";
      lastError = (e as Error).message;
      o.onUpdate?.({ kind: "error", at: new Date(now()), code, message: lastError });
      if ((code === "10003" || code === "30001") && o.verifyOnChain && (await o.verifyOnChain())) {
        return { kind: "verified-onchain", lastError, pending };
      }
    }
    const elapsed = now() - started;
    if (!pending && elapsed >= pendingAfter) {
      pending = true;
      o.onPending?.();
    }
    if (elapsed >= maxMs) return { kind: "unresolved", ...(last ? { last } : {}), ...(lastError ? { lastError } : {}) };
    await sleep(interval);
  }
}

/** The guide's result report ("HSP Agentic Payment - QA Result"); missing values say "unavailable". */
export function formatResultReport(r: {
  status?: string | null;
  merchantName: string;
  attributionVerified?: boolean | null;
  network?: string | null;
  tokenTotalRaw?: string | null;
  toPayAddress?: string | null;
  payerAddress?: string | null;
  txHash?: string | null;
}): string {
  const v = (x: unknown) => (x === undefined || x === null || x === "" ? "unavailable" : String(x));
  return [
    "HSP Agentic Payment - QA Result",
    `Payment status: ${v(r.status)}`,
    `Hackathon team: ${v(r.merchantName)}`,
    `Team attribution verified: ${v(r.attributionVerified)}`,
    `Network: ${v(r.network)}`,
    `Raw authorization amount (raw units): ${v(r.tokenTotalRaw)}`,
    `Recipient address: ${v(r.toPayAddress)}`,
    `Payer address: ${v(r.payerAddress)}`,
    `Transaction hash: ${v(r.txHash)}`,
  ].join("\n");
}
