import {
  type Corroboration,
  defaultCorroboration,
  mockUsdcAbi,
  type ReceiptSource,
  retrieveReceiptEvidence,
  TokenReader,
} from "@travelpass/chain";
import { sameAddress } from "@travelpass/core";
import { type Address, type Hex, type PublicClient, parseEventLogs } from "viem";

/** Why a settlement is (not) established. Only "verified" means ok; every other value fails closed. */
export type SettlementEvidence =
  | "verified"
  | "authorization-unused"
  | "transaction-not-found"
  | "receipt-unavailable"
  | "transaction-unknown"
  | "rpc-unavailable"
  | "inconsistent"
  | "unverifiable"
  | "insufficient-corroboration"
  | "transaction-failed"
  | "logs-invalid"
  | "ambiguous-payer-events";

export type SettlementCheck = {
  ok: boolean;
  txHash: Hex | null;
  blockNumber: bigint | null;
  checks: {
    authorizationUsed: boolean;
    receiptSuccess: boolean;
    transferLog: boolean;
    authorizationLog: boolean;
    unambiguousPayerEvents: boolean;
  };
  evidence: SettlementEvidence;
  /** Which configured RPC served the receipt and how it was bound (see receipt-evidence.ts). */
  receiptSource?: string;
  receiptBinding?: string;
  detail: string;
};

const AUTH_USED = {
  type: "event",
  name: "AuthorizationUsed",
  inputs: [
    { name: "authorizer", type: "address", indexed: true },
    { name: "nonce", type: "bytes32", indexed: true },
  ],
} as const;

/** Conservative filter for same-payer batched activity, not a call-trace proof. */
export function hasUnambiguousPayerEvents(payer: Address, authorizers: Address[], transferSenders: Address[]): boolean {
  return (
    authorizers.filter((a) => sameAddress(a, payer)).length === 1 &&
    transferSenders.filter((a) => sameAddress(a, payer)).length === 1
  );
}

/**
 * SDD §7.6 - independent settlement verification on the settlement chain:
 * authorizationState(payer, nonce) == true and the tx receipt holds Transfer(payer → payTo, value)
 * and AuthorizationUsed(payer, nonce) from the token. Without a tx hash, AuthorizationUsed is searched
 * by both indexed topics from `fromBlock` in windows of ≤ 2,000 blocks.
 *
 * `pub` reads state and logs (use a fallback-transport client from settlementClientSet in production). `sources` are
 * the individual operator-configured RPCs used for receipt evidence (primary first); a null receipt is retried,
 * tried on fallbacks and classified instead of being reported as "bad logs".
 *
 * Corroboration (F4): on every chain except local anvil the receipt must be corroborated by an RPC of another operator
 * (or come from an operator-trusted own node); otherwise the result is `insufficient-corroboration`. `corroboration`
 * overrides the chain default; security-critical callers leave it unset.
 */
export async function verifySettlement(p: {
  pub: PublicClient;
  token: Address;
  payer: Address;
  payTo: Address;
  value: bigint;
  nonce: Hex;
  txHash?: Hex | null;
  fromBlock?: bigint;
  sources?: ReceiptSource[];
  expectedChainId?: number;
  corroboration?: Corroboration;
  retry?: { attempts?: number; baseDelayMs?: number; maxDelayMs?: number; sleep?: (ms: number) => Promise<void> };
}): Promise<SettlementCheck> {
  const reader = new TokenReader(p.pub, p.token);
  const authorizationUsed = await reader.authorizationState(p.payer, p.nonce);
  let txHash = p.txHash ?? null;
  if (!txHash && authorizationUsed) {
    const latest = await p.pub.getBlockNumber();
    let from = p.fromBlock ?? (latest > 2_000n ? latest - 2_000n : 0n);
    while (!txHash && from <= latest) {
      const to = from + 1_999n < latest ? from + 1_999n : latest;
      const logs = await p.pub.getLogs({
        address: p.token,
        event: AUTH_USED,
        args: { authorizer: p.payer, nonce: p.nonce },
        fromBlock: from,
        toBlock: to,
      });
      txHash = logs[0]?.transactionHash ?? null;
      from = to + 1n;
    }
  }
  const checks = {
    authorizationUsed,
    receiptSuccess: false,
    transferLog: false,
    authorizationLog: false,
    unambiguousPayerEvents: false,
  };
  let blockNumber: bigint | null = null;
  let evidence: SettlementEvidence = !authorizationUsed
    ? "authorization-unused"
    : !txHash
      ? "transaction-not-found"
      : "logs-invalid";
  let detail = "";
  let receiptSource: string | undefined;
  let receiptBinding: string | undefined;
  if (txHash) {
    // A local anvil has no load-balanced backends: one attempt. Public chains get bounded retries with backoff.
    const chainId = p.expectedChainId ?? p.pub.chain?.id;
    const found = await retrieveReceiptEvidence({
      sources: p.sources?.length ? p.sources : [{ label: "primary", pub: p.pub }],
      txHash,
      ...(p.expectedChainId !== undefined ? { expectedChainId: p.expectedChainId } : {}),
      corroboration: p.corroboration ?? defaultCorroboration(chainId),
      attempts: chainId === 31337 ? 1 : 4,
      ...p.retry,
    });
    if (found.status !== "found") {
      evidence = found.status;
      detail = found.detail;
    } else {
      const receipt = found.receipt;
      receiptSource = found.source;
      receiptBinding = found.binding;
      blockNumber = receipt.blockNumber;
      checks.receiptSuccess = receipt.status === "success";
      const logs = parseEventLogs({
        abi: mockUsdcAbi,
        logs: receipt.logs.filter((l) => sameAddress(l.address, p.token)),
      });
      checks.transferLog = logs.some((l) => {
        if (l.eventName !== "Transfer") return false;
        const a = l.args as { from: Address; to: Address; value: bigint };
        return sameAddress(a.from, p.payer) && sameAddress(a.to, p.payTo) && a.value === p.value;
      });
      checks.authorizationLog = logs.some((l) => {
        if (l.eventName !== "AuthorizationUsed") return false;
        const a = l.args as { authorizer: Address; nonce: Hex };
        return sameAddress(a.authorizer, p.payer) && a.nonce.toLowerCase() === p.nonce.toLowerCase();
      });
      const authorizers = logs
        .filter((l) => l.eventName === "AuthorizationUsed")
        .map((l) => (l.args as { authorizer: Address }).authorizer);
      const senders = logs.filter((l) => l.eventName === "Transfer").map((l) => (l.args as { from: Address }).from);
      checks.unambiguousPayerEvents = hasUnambiguousPayerEvents(p.payer, authorizers, senders);
      evidence = !checks.receiptSuccess
        ? "transaction-failed"
        : !checks.transferLog || !checks.authorizationLog
          ? "logs-invalid"
          : !checks.unambiguousPayerEvents
            ? "ambiguous-payer-events"
            : "verified";
      // The token's own authorization state takes precedence: a receipt cannot prove an unused authorization.
      if (!checks.authorizationUsed) evidence = "authorization-unused";
    }
  }
  const ok =
    evidence === "verified" &&
    checks.authorizationUsed &&
    checks.receiptSuccess &&
    checks.transferLog &&
    checks.authorizationLog &&
    checks.unambiguousPayerEvents;
  if (!detail)
    detail = ok
      ? `Transfer ${p.value} raw ${p.payer} → ${p.payTo} and AuthorizationUsed found in ${txHash}${receiptBinding && receiptBinding !== "primary" ? ` (receipt from ${receiptSource}, ${receiptBinding})` : ""}`
      : evidence === "authorization-unused"
        ? "authorization not used on-chain yet"
        : evidence === "transaction-not-found"
          ? "authorization used, transaction not found"
          : evidence === "transaction-failed"
            ? "settlement transaction reverted"
            : evidence === "ambiguous-payer-events"
              ? "transaction contains ambiguous same-payer events"
              : "transaction lacks the exact Transfer and AuthorizationUsed logs from the token";
  return {
    ok,
    txHash,
    blockNumber,
    checks,
    evidence,
    ...(receiptSource ? { receiptSource } : {}),
    ...(receiptBinding ? { receiptBinding } : {}),
    detail,
  };
}
