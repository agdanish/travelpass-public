import { createHash } from "node:crypto";
import { canonicalJson } from "./util";

/**
 * Operation-bound owner approvals for the deployment controller.
 *
 * An approval covers exactly one reviewed operation: its digest is the SHA-256 of the canonical operation terms
 * (stage, network, chain, wallet role and address, recipient or contract, amount, fee cap, the binding facts such as
 * the deployer nonce and the artifact hash, and the release commit). The owner approves by typing the code derived
 * from that digest, so an approval typed for one request can never apply to another. Before execution the terms are
 * re-derived from live state; any change produces a different digest and a new approval request. An approval expires
 * after its TTL and is consumed (write-ahead, before the operation starts), so it can never be replayed.
 *
 * This is the controller's own gate only. It never replaces the existing cryptographic approvals: payments still need
 * the typed approvals of coordinator:approve and the owner's EIP-712 signature through signer:approve, and mainnet
 * scripts keep their own CONFIRM_MAINNET guard and confirmation prompts.
 */
export type Operation = {
  stage: string;
  operation: string;
  network: string;
  chainId: number | null;
  walletRole: string;
  wallet: string | null;
  target: string;
  amount: string;
  maxFeeHsk: string | null;
  details: string[];
  scope: string;
  expected: string;
  /** Facts that must still hold at execution time (nonce, artifact digest, balances); part of the digest. */
  bindings: Record<string, string>;
  releaseSha: string;
};

export const APPROVAL_TTL_MS = 15 * 60_000;

export function operationDigest(op: Operation): string {
  return createHash("sha256").update(canonicalJson(op)).digest("hex");
}

export function approvalCode(digest: string): string {
  const c = digest.slice(0, 8).toUpperCase();
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

export function renderApproval(op: Operation, code: string, expiresAt: string): string {
  const rows: [string, string][] = [
    ["OPERATION", op.operation],
    ["NETWORK", op.network],
    ["CHAIN ID", op.chainId === null ? "n/a" : String(op.chainId)],
    ["WALLET ROLE", op.wallet ? `${op.walletRole} (${op.wallet})` : op.walletRole],
    ["RECIPIENT / CONTRACT", op.target],
    ["AMOUNT", op.amount],
    ["ESTIMATED MAXIMUM COST", op.maxFeeHsk === null ? "none (no chain write)" : `${op.maxFeeHsk} HSK (cap)`],
    ["APPROVAL SCOPE", op.scope],
    ["EXPECTED RESULT", op.expected],
    ["RELEASE", op.releaseSha.slice(0, 12)],
  ];
  const width = 24;
  const lines = [
    "",
    "=".repeat(78),
    " OWNER APPROVAL REQUIRED",
    "=".repeat(78),
    ...rows.map(([k, v]) => ` ${k.padEnd(width)}${v}`),
    " TRANSACTION DETAILS",
    ...op.details.map((d) => `   - ${d}`),
    ...Object.entries(op.bindings).map(([k, v]) => `   - bound: ${k} = ${v}`),
    "-".repeat(78),
    ` APPROVAL CODE           ${code}   (valid until ${expiresAt})`,
    " ACTION REQUIRED         Type the approval code to approve, or 'reject'.",
    "                         Press Enter to leave it pending (nothing runs).",
    "=".repeat(78),
  ];
  return lines.join("\n");
}

export type Decision = { kind: "approved" } | { kind: "rejected" } | { kind: "pending" };

/** The owner's typed answer. Only the exact code approves; anything else never does. */
export function interpretAnswer(answer: string, code: string): Decision {
  const a = answer.trim().toUpperCase().replace(/\s+/g, "");
  if (a === code || a === code.replace("-", "")) return { kind: "approved" };
  if (a === "REJECT" || a === "NO" || a === "DECLINE") return { kind: "rejected" };
  return { kind: "pending" };
}

export type ApprovalCheck = { ok: true } | { ok: false; reason: "changed" | "expired" | "replayed" | "not-approved" };

/** Checks a recorded approval against freshly derived operation terms immediately before execution. */
export function checkApproval(
  record: { digest: string; status: string; expiresAt: string } | undefined,
  fresh: Operation,
  consumed: readonly string[],
  now = new Date(),
): ApprovalCheck {
  if (record?.status !== "approved") return { ok: false, reason: "not-approved" };
  if (consumed.includes(record.digest)) return { ok: false, reason: "replayed" };
  if (Date.parse(record.expiresAt) <= now.getTime()) return { ok: false, reason: "expired" };
  if (operationDigest(fresh) !== record.digest) return { ok: false, reason: "changed" };
  return { ok: true };
}
