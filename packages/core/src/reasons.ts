import { type Hex, hexToString, stringToHex, trim } from "viem";

/** SDD §5.4 - the same ASCII strings are stored on-chain as bytes32. */
export const REASON_CODES = [
  "DENYLIST_ORIGINATOR",
  "DENYLIST_BENEFICIARY",
  "WATCHLIST_ORIGINATOR",
  "WATCHLIST_BENEFICIARY",
  "AGENT_NOT_REGISTERED",
  "AGENT_FROZEN",
  "INSTITUTION_INACTIVE",
  "COUNTERPARTY_RISK",
  "JURISDICTION_BLOCKED",
  "AUTHORITY_INVALID",
  "MANDATE_EXCEEDED",
  "STRUCTURING",
  "PAYEE_MISMATCH",
  "AMOUNT_MISMATCH",
  "TOKEN_MISMATCH",
  "CHAIN_MISMATCH",
  "BALANCE_INSUFFICIENT",
  "TRAVEL_RULE_INCOMPLETE",
  "TRAVEL_RULE_INVALID",
  "SCREENING_REVIEW",
  "USER_DECLINED",
  "HSP_FAILED",
  "FEE_UNAVAILABLE",
  "EXPIRED",
  "SUSPICIOUS_ACTIVITY",
] as const;

export type ReasonCode = (typeof REASON_CODES)[number];

export function isReasonCode(s: string): s is ReasonCode {
  return (REASON_CODES as readonly string[]).includes(s);
}

/** Left-aligned, zero-padded - identical to Solidity `bytes32("CODE")`. */
export function toBytes32Text(text: string): Hex {
  if (text.length === 0 || text.length > 32 || !/^[\x20-\x7e]+$/.test(text)) {
    throw new Error(`"${text}" is not 1–32 printable ASCII characters`);
  }
  return stringToHex(text, { size: 32 });
}

export function fromBytes32Text(value: Hex): string {
  if (/^0x0*$/.test(value)) return "";
  return hexToString(trim(value, { dir: "right" }));
}

export const reasonToBytes32 = (code: ReasonCode): Hex => toBytes32Text(code);

export const REASON_TEXT: Record<ReasonCode, { en: string; ko: string }> = {
  DENYLIST_ORIGINATOR: {
    en: "Originator wallet is on the regulator's deny list",
    ko: "송금인 지갑이 감독기관의 거래금지 목록에 있습니다",
  },
  DENYLIST_BENEFICIARY: {
    en: "Beneficiary wallet is on the regulator's deny list",
    ko: "수취인 지갑이 감독기관의 거래금지 목록에 있습니다",
  },
  WATCHLIST_ORIGINATOR: { en: "Originator name matches the watch-list", ko: "송금인 이름이 감시 목록과 일치합니다" },
  WATCHLIST_BENEFICIARY: { en: "Beneficiary name matches the watch-list", ko: "수취인 이름이 감시 목록과 일치합니다" },
  AGENT_NOT_REGISTERED: {
    en: "Agent is not registered with a TravelPass institution",
    ko: "에이전트가 TravelPass 기관에 등록되어 있지 않습니다",
  },
  AGENT_FROZEN: {
    en: "Agent is frozen or revoked on HSK Chain",
    ko: "에이전트가 HSK 체인에서 동결 또는 취소되었습니다",
  },
  INSTITUTION_INACTIVE: { en: "Institution is suspended", ko: "기관이 정지 상태입니다" },
  COUNTERPARTY_RISK: {
    en: "Counterparty institution is rated high-risk",
    ko: "상대 기관이 고위험으로 분류되어 있습니다",
  },
  JURISDICTION_BLOCKED: { en: "Jurisdiction is blocked", ko: "차단된 관할 지역입니다" },
  AUTHORITY_INVALID: { en: "The agent's mandate is invalid", ko: "에이전트 위임장이 유효하지 않습니다" },
  MANDATE_EXCEEDED: { en: "Payment exceeds the agent's mandate", ko: "결제가 에이전트 위임 범위를 초과합니다" },
  STRUCTURING: {
    en: "Possible structuring: split payments at machine speed",
    ko: "기계 속도의 분할 결제(구조화)가 의심됩니다",
  },
  PAYEE_MISMATCH: {
    en: "Payee does not match the registered vendor",
    ko: "수취 주소가 등록된 판매자 주소와 다릅니다",
  },
  AMOUNT_MISMATCH: { en: "Amount does not match the agreed terms", ko: "금액이 합의된 조건과 다릅니다" },
  TOKEN_MISMATCH: { en: "Token or signing format is not allowed", ko: "허용되지 않은 토큰 또는 서명 형식입니다" },
  CHAIN_MISMATCH: { en: "Network does not match", ko: "네트워크가 일치하지 않습니다" },
  BALANCE_INSUFFICIENT: {
    en: "Payer balance is insufficient - a human must fund the wallet",
    ko: "잔액이 부족합니다 - 사람이 직접 지갑을 충전해야 합니다",
  },
  TRAVEL_RULE_INCOMPLETE: { en: "Travel Rule data is incomplete", ko: "트래블룰 정보가 불완전합니다" },
  TRAVEL_RULE_INVALID: { en: "Travel Rule data failed verification", ko: "트래블룰 정보 검증에 실패했습니다" },
  SCREENING_REVIEW: { en: "Screening requires manual review", ko: "심사 결과 수동 검토가 필요합니다" },
  USER_DECLINED: { en: "A human declined the payment", ko: "사람이 결제를 거절했습니다" },
  HSP_FAILED: { en: "HSP reported the payment as failed", ko: "HSP가 결제 실패를 보고했습니다" },
  FEE_UNAVAILABLE: {
    en: "Fee estimation unavailable; signing refused",
    ko: "수수료 추정이 불가능하여 서명을 거절했습니다",
  },
  EXPIRED: { en: "Quote or authorization expired", ko: "견적 또는 승인 기한이 만료되었습니다" },
  SUSPICIOUS_ACTIVITY: { en: "Suspicious activity", ko: "의심 거래 활동" },
};
