/**
 * pnpm ledger:check [--network hsk-testnet]
 * READ-ONLY: reads every record straight from the ComplianceLedger contract on the chosen chain and prints
 * a one-line-per-record table plus totals. No keys, no writes. Compare with /proof (apps/web/public/proof.json).
 */

import { ledgerAbi, publicClientFor } from "@travelpass/chain";
import { requireDeployment } from "@travelpass/config";
import { hexToString } from "viem";
import { info, env as loadEnv, network, ok } from "./lib";

const STATUS = ["None", "Cleared", "Settled", "Refused", "Voided"] as const;

const env = loadEnv();
const { network: net, chainId, rpcUrl } = network(env);
const dep = requireDeployment(chainId);
const pub = publicClientFor(chainId, rpcUrl);
const ledger = dep.ledger as `0x${string}`;

const count = Number(await pub.readContract({ address: ledger, abi: ledgerAbi, functionName: "recordCount" }));
info(`${net} (chain ${chainId}) · ledger ${ledger} · ${count} record(s)`);

const totals: Record<string, number> = {};
for (let i = 0; i < count; i++) {
  const id = await pub.readContract({ address: ledger, abi: ledgerAbi, functionName: "recordIdAt", args: [BigInt(i)] });
  const r = await pub.readContract({ address: ledger, abi: ledgerAbi, functionName: "getRecord", args: [id] });
  const status = STATUS[Number(r.status)] ?? String(r.status);
  totals[status] = (totals[status] ?? 0) + 1;
  const reason =
    r.reasonCode === `0x${"0".repeat(64)}` ? "" : hexToString(r.reasonCode, { size: 32 }).replace(/\0+$/, "");
  const usd = (Number(r.tokenTotalRaw) / 1e6).toFixed(6);
  const to = `${r.beneficiaryAgent.slice(0, 6)}…${r.beneficiaryAgent.slice(-4)}`;
  console.log(
    `${String(i + 1).padStart(2)}  ${id.slice(0, 10)}…  ${status.padEnd(8)} ${reason.padEnd(22)} ${status === "Settled" ? `${usd} USDC → ${to}` : ""}`,
  );
}
ok(
  `totals: ${
    Object.entries(totals)
      .map(([k, v]) => `${k} ${v}`)
      .join(" · ") || "none"
  }`,
);
