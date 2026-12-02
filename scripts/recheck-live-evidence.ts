import { readFileSync, writeFileSync } from "node:fs";
import { assertSettlementChain, retrieveReceiptEvidence, settlementClientSet } from "@travelpass/chain";
import { chainInfo, findPinnedToken, settlementRpcUrls } from "@travelpass/config";
import { type Address, type Hex, parseAbiItem, parseEventLogs } from "viem";
import { arg } from "./lib";

/**
 * Read-only, independent re-check of recorded live HSP QA settlements against a public Sepolia RPC.
 * It trusts nothing in the snapshot except the transaction hash it names; amounts and parties are compared.
 * Usage: pnpm exec tsx scripts/recheck-live-evidence.ts [--rpc <url>] [--out <file>]
 */
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const AUTH_USED = parseAbiItem("event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)");
type Entry = { label: string; txHash: Hex; tokenTotalRaw?: string; payer?: string; payTo?: string; token?: string };

const snapshot = JSON.parse(readFileSync("apps/web/public/proof.json", "utf8")) as {
  payments: {
    scenario: string;
    txHash: Hex;
    tokenTotalRaw: string;
    payerAddress: string;
    payTo: string;
    token: string;
  }[];
  smoke: { flowId: string; txHash: Hex; tokenTotalRaw: string }[];
};
const entries: Entry[] = [
  {
    label: "S1 v2 (owner-reported, flow 01a2187d-e578-79eb-9494-c81139efbca9)",
    txHash: "0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c",
    tokenTotalRaw: "500051",
  },
  ...snapshot.payments.map((p) => ({
    label: `scenario ${p.scenario}`,
    txHash: p.txHash,
    tokenTotalRaw: p.tokenTotalRaw,
    payer: p.payerAddress,
    payTo: p.payTo,
    token: p.token,
  })),
  ...snapshot.smoke.map((s) => ({ label: `hsp:smoke ${s.flowId}`, txHash: s.txHash, tokenTotalRaw: s.tokenTotalRaw })),
];
const usdc = findPinnedToken(11155111, "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238");
if (!usdc) throw new Error("Sepolia USDC is not pinned");
// Primary plus pinned same-chain fallbacks: a pruned primary no longer serves receipts older than ~8,192 blocks.
const set = settlementClientSet(11155111, settlementRpcUrls(11155111, arg("rpc"), arg("fallback-rpc-urls")));
await assertSettlementChain(set, 11155111);
const pub = set.pub;
const eq = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const results = [];
for (const e of entries) {
  try {
    const evidence = await retrieveReceiptEvidence({
      sources: set.sources,
      txHash: e.txHash,
      expectedChainId: 11155111,
    });
    if (evidence.status !== "found") throw new Error(`${evidence.status}: ${evidence.detail}`);
    const r = evidence.receipt;
    const token = (e.token ?? usdc.address) as Address;
    const logs = r.logs.filter((l) => eq(l.address, token));
    const transfers = parseEventLogs({ abi: [TRANSFER], logs });
    const auths = parseEventLogs({ abi: [AUTH_USED], logs });
    const match = transfers.find(
      (t) =>
        t.args.value.toString() === e.tokenTotalRaw &&
        (!e.payer || eq(t.args.from, e.payer)) &&
        (!e.payTo || eq(t.args.to, e.payTo)),
    );
    const block = await pub.getBlock({ blockNumber: r.blockNumber });
    results.push({
      label: e.label,
      txHash: e.txHash,
      ok: r.status === "success" && !!match && auths.some((a) => !match || eq(a.args.authorizer, match.args.from)),
      receiptStatus: r.status,
      receiptSource: evidence.source,
      receiptBinding: evidence.binding,
      block: r.blockNumber.toString(),
      blockTime: new Date(Number(block.timestamp) * 1000).toISOString(),
      transfer: match
        ? { from: match.args.from, to: match.args.to, valueRaw: match.args.value.toString() }
        : { expectedRaw: e.tokenTotalRaw, found: transfers.map((t) => t.args.value.toString()) },
      authorizationUsed: auths.length,
      partiesChecked: !!(e.payer && e.payTo),
    });
  } catch (error) {
    results.push({ label: e.label, txHash: e.txHash, ok: false, error: (error as Error).message.split("\n")[0] });
  }
}
const report = {
  checkedAt: new Date().toISOString(),
  network: "Ethereum Sepolia (11155111), HSP QA settlement token USDC",
  rpc: arg("rpc") ?? chainInfo(11155111).rpcUrl,
  fallbackRpcs: set.sources.length - 1,
  scope:
    "Independent read-only receipt check. Confirms on-chain success, exact raw transfer amount (and recorded payer/payee where the snapshot has them) and EIP-3009 AuthorizationUsed. It does not prove HSP attribution, institutional approval or that the payment was made by the current code.",
  total: results.length,
  ok: results.filter((r) => r.ok).length,
  results,
};
const out = arg("out");
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify({ total: report.total, ok: report.ok, failed: results.filter((r) => !r.ok).map((r) => r.label) }),
);
if (report.ok !== report.total) process.exitCode = 1;
