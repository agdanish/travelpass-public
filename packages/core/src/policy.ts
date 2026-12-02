import type { Address } from "viem";
import type { AgentAuthority } from "./authority";
import { parseUsd, tokenRawBounds } from "./money";
import type { ReasonCode } from "./reasons";
import { normalizeChainId, sameAddress } from "./util";

// ---------------------------------------------------------------- policy (SDD §6.7)

export type PolicyResult =
  | { kind: "ALLOW"; detail: string }
  | { kind: "STEP_UP_REQUIRED"; detail: string }
  | { kind: "REFUSE"; code: ReasonCode; detail: string };

export function evaluatePolicy(input: {
  authority: AgentAuthority;
  amountUsd6: bigint;
  purpose: string;
  asset: { chainId: number; token: Address };
  counterpartyJurisdictions: string[];
  spentTodayUsd6: bigint;
  now: Date;
}): PolicyResult {
  const a = input.authority;
  const t = input.now.getTime();
  if (t < Date.parse(a.validFrom) || t > Date.parse(a.expiresAt)) {
    return { kind: "REFUSE", code: "AUTHORITY_INVALID", detail: "mandate is outside its validity window" };
  }
  if (!a.purposes.includes(input.purpose)) {
    return { kind: "REFUSE", code: "MANDATE_EXCEEDED", detail: `purpose "${input.purpose}" not allowed` };
  }
  if (!a.assets.some((x) => x.chainId === input.asset.chainId && sameAddress(x.token, input.asset.token))) {
    return { kind: "REFUSE", code: "MANDATE_EXCEEDED", detail: "asset not allowed by the mandate" };
  }
  const notAllowed = input.counterpartyJurisdictions.filter((j) => !a.allowedJurisdictions.includes(j));
  if (notAllowed.length) {
    return { kind: "REFUSE", code: "MANDATE_EXCEEDED", detail: `jurisdiction ${notAllowed.join(", ")} not allowed` };
  }
  const daily = parseUsd(a.dailyBudgetUsd);
  if (input.spentTodayUsd6 + input.amountUsd6 > daily) {
    return { kind: "REFUSE", code: "MANDATE_EXCEEDED", detail: "daily budget would be exceeded" };
  }
  if (input.amountUsd6 > parseUsd(a.maxPerPaymentUsd)) {
    return { kind: "STEP_UP_REQUIRED", detail: `above the ${a.maxPerPaymentUsd} USD per-payment limit` };
  }
  return { kind: "ALLOW", detail: "within mandate" };
}

// ---------------------------------------------------------------- verify-before-sign

export type Eip712Payload = {
  domain: { name?: string; version?: string; chainId?: unknown; verifyingContract?: string; salt?: string };
  types: Record<string, readonly { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
};

/** Supported EIP-3009 schema, checked against the installed mock and historical HSP prepare response. */
export function validEip3009SigningSchema(p: Eip712Payload): boolean {
  const transfer = [
    ["from", "address"],
    ["to", "address"],
    ["value", "uint256"],
    ["validAfter", "uint256"],
    ["validBefore", "uint256"],
    ["nonce", "bytes32"],
  ];
  const domain = [
    ["name", "string"],
    ["version", "string"],
    ["chainId", "uint256"],
    ["verifyingContract", "address"],
  ];
  const exact = (fields: readonly { name: string; type: string }[] | undefined, expected: string[][]) =>
    !!fields &&
    fields.length === expected.length &&
    fields.every((f, n) => f.name === expected[n][0] && f.type === expected[n][1]);
  return (
    p.primaryType === "TransferWithAuthorization" &&
    exact(p.types.TransferWithAuthorization, transfer) &&
    (p.types.EIP712Domain === undefined || exact(p.types.EIP712Domain, domain)) &&
    Object.keys(p.types).every((k) => k === "TransferWithAuthorization" || k === "EIP712Domain") &&
    Object.keys(p.message).length === transfer.length &&
    transfer.every(([name]) => name in p.message) &&
    Object.keys(p.domain).length === domain.length &&
    domain.every(([name]) => name in p.domain)
  );
}

export type VbsId = `VBS-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`;
export type VbsResult = { id: VbsId; ok: boolean; label: string; detail: string; code?: ReasonCode };

export type VbsInput = {
  prepared: {
    eip712: Eip712Payload;
    tokenTotalRaw: string;
    quoteExpiresAt: Date;
    payTo: string;
    payer: string;
  };
  /** Selected network + token from get_chain_config (normalized). */
  network: { chainId: number; tokenAddress: string; decimals: number; protocol: "eip3009" | "permit2" };
  /** The pinned allowlist entry for that token, or undefined when not allowlisted. */
  allowlisted: { address: string; decimals: number; protocols: readonly ("eip3009" | "permit2")[] } | undefined;
  protocol: "eip3009" | "permit2";
  expected: {
    vendorRegisteredAddress: string;
    attestationBeneficiaryAgent: string;
    payer: string;
    orderUsd6: bigint;
    /** Max USD the mandate allows for this payment (per-payment limit, or the approved step-up amount). */
    allowedUsd6: bigint;
  };
  slippageBps: number;
  /** Fee ceiling in raw token units; null when the platform advances the fee (gas_fee_advanced = true). */
  feeCeilingRaw: bigint | null;
  now: Date;
  nonceUsed: (nonce: string) => boolean;
  onchain: { name: string; version: string; balance: bigint };
};

const asBig = (v: unknown): bigint | null => {
  try {
    if (typeof v === "bigint") return v;
    if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
    if (typeof v === "string" && /^(0x[0-9a-fA-F]+|\d+)$/.test(v.trim())) return BigInt(v.trim());
  } catch {
    /* fallthrough */
  }
  return null;
};

/** SDD §6.7 VBS-1…VBS-10 over the prepare_payment result. Pure: on-chain values are passed in. */
export function verifyBeforeSign(input: VbsInput): { ok: boolean; results: VbsResult[]; firstFailure?: VbsResult } {
  const { prepared, network, expected } = input;
  const d = prepared.eip712.domain;
  const m = prepared.eip712.message;
  const r: VbsResult[] = [];
  const push = (id: VbsId, ok: boolean, label: string, detail: string, code: ReasonCode) =>
    r.push(ok ? { id, ok, label, detail } : { id, ok, label, detail, code });

  // VBS-1 chain id
  let chainOk = false;
  let chainDetail = "domain.chainId missing";
  try {
    const cid = normalizeChainId(d.chainId);
    chainOk = cid === network.chainId;
    chainDetail = `domain ${cid} vs network ${network.chainId}`;
  } catch (e) {
    chainDetail = (e as Error).message;
  }
  push("VBS-1", chainOk, "Network matches", chainDetail, "CHAIN_MISMATCH");

  // VBS-2 verifying contract = config token = pinned allowlist
  const vc = d.verifyingContract ?? "";
  const tokenOk =
    input.protocol === "eip3009"
      ? sameAddress(vc, network.tokenAddress) && !!input.allowlisted && sameAddress(input.allowlisted.address, vc)
      : !!input.allowlisted && sameAddress(input.allowlisted.address, network.tokenAddress);
  push(
    "VBS-2",
    tokenOk,
    "Token is allowlisted",
    tokenOk ? `token ${vc}` : `token ${vc || "?"} not allowlisted`,
    "TOKEN_MISMATCH",
  );

  // VBS-3 payee
  const to = String(m.to ?? "");
  const payeeOk =
    sameAddress(to, prepared.payTo) &&
    sameAddress(prepared.payTo, expected.vendorRegisteredAddress) &&
    sameAddress(prepared.payTo, expected.attestationBeneficiaryAgent);
  push(
    "VBS-3",
    payeeOk,
    "Recipient is the registered vendor",
    payeeOk ? `to ${to}` : `to ${to} ≠ registered vendor`,
    "PAYEE_MISMATCH",
  );

  // VBS-4 amount
  const value = asBig(m.value);
  let total: bigint | null = null;
  try {
    total = BigInt(prepared.tokenTotalRaw);
  } catch {
    total = null;
  }
  const bounds = tokenRawBounds({
    orderUsd6: expected.orderUsd6,
    decimals: network.decimals,
    slippageBps: input.slippageBps,
    feeCeilingRaw: input.feeCeilingRaw ?? 0n,
  });
  const exact = value !== null && total !== null && value === total;
  const inBand = total !== null && total >= bounds.min && total <= bounds.max;
  const withinMandate = expected.orderUsd6 <= expected.allowedUsd6;
  push(
    "VBS-4",
    exact && inBand && withinMandate,
    "Amount matches the order and mandate",
    !exact
      ? "message.value ≠ token_total_raw"
      : !inBand
        ? `token_total_raw ${total} outside [${bounds.min}, ${bounds.max}]`
        : !withinMandate
          ? "order exceeds the mandate"
          : `${total} raw within [${bounds.min}, ${bounds.max}]`,
    exact && inBand ? "MANDATE_EXCEEDED" : "AMOUNT_MISMATCH",
  );

  // VBS-5 payer
  const from = String(m.from ?? "");
  const payerOk =
    sameAddress(from, prepared.payer) &&
    sameAddress(prepared.payer, expected.payer) &&
    !sameAddress(prepared.payer, prepared.payTo);
  push(
    "VBS-5",
    payerOk,
    "Payer is our agent (≠ recipient)",
    payerOk ? `from ${from}` : `from ${from} unexpected`,
    "PAYEE_MISMATCH",
  );

  // VBS-6 time window
  const nowS = BigInt(Math.floor(input.now.getTime() / 1000));
  const validAfter = asBig(m.validAfter);
  const validBefore = asBig(m.validBefore);
  const timeOk =
    validAfter !== null &&
    validBefore !== null &&
    validAfter <= nowS &&
    validBefore > nowS &&
    validBefore - nowS <= 3_660n &&
    prepared.quoteExpiresAt.getTime() > input.now.getTime();
  push(
    "VBS-6",
    timeOk,
    "Authorization window and quote are current",
    timeOk
      ? `valid for ${validBefore! - nowS} s; quote until ${prepared.quoteExpiresAt.toISOString()}`
      : "expired or window too long",
    "EXPIRED",
  );

  // VBS-7 nonce
  const nonce = String(m.nonce ?? "");
  const nonceOk = /^0x[0-9a-fA-F]{64}$/.test(nonce) && !input.nonceUsed(nonce.toLowerCase());
  push(
    "VBS-7",
    nonceOk,
    "Nonce is fresh",
    nonceOk ? "32-byte nonce, never used" : "nonce malformed or reused",
    "TRAVEL_RULE_INVALID",
  );

  // VBS-8 primary type
  const typeOk =
    input.protocol === "eip3009" ? validEip3009SigningSchema(prepared.eip712) && network.protocol === "eip3009" : false; // permit2 settlement is not enabled in this build (P0 = EIP-3009)
  push(
    "VBS-8",
    typeOk,
    "Signing format is EIP-3009",
    typeOk ? "TransferWithAuthorization" : `${prepared.eip712.primaryType} via ${input.protocol} not enabled`,
    "TOKEN_MISMATCH",
  );

  // VBS-9 domain name/version = on-chain
  const domOk = d.name === input.onchain.name && String(d.version ?? "") === input.onchain.version;
  push(
    "VBS-9",
    domOk,
    "Token domain matches the chain",
    domOk
      ? `${d.name} v${d.version}`
      : `domain ${d.name}/${d.version} ≠ on-chain ${input.onchain.name}/${input.onchain.version}`,
    "TOKEN_MISMATCH",
  );

  // VBS-10 balance
  const balOk = total !== null && input.onchain.balance >= total;
  push(
    "VBS-10",
    balOk,
    "Payer balance covers the amount",
    balOk
      ? `balance ${input.onchain.balance} ≥ ${total}`
      : `balance ${input.onchain.balance} < ${total} - a human must fund it`,
    "BALANCE_INSUFFICIENT",
  );

  const firstFailure = r.find((x) => !x.ok);
  return firstFailure ? { ok: false, results: r, firstFailure } : { ok: true, results: r };
}
