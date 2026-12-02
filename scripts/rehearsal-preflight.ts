import { writeFileSync } from "node:fs";
import { LedgerClient, ledgerBytecode, publicClientFor, RegistryClient, registryBytecode } from "@travelpass/chain";
import { HSK_MAINNET_ID, HSK_TESTNET_ID, readDeployment } from "@travelpass/config";
import { type Address, formatEther, type Hex } from "viem";
import { quoteHskAdditionalFees } from "../packages/chain/src/hsk-fees";
import { arg } from "./lib";
import { REHEARSAL_OPS, type RehearsalOp, type RehearsalRole, rehearsalRequirements } from "./lib/rehearsal-preflight";

/**
 * Read-only rehearsal preflight. Uses only public addresses (deployment file, on-chain registry) and public RPC reads;
 * no key, no signature, no transaction. Exit 0 = ready, 2 = not ready (reasons listed), 1 = preflight unavailable.
 *
 *   pnpm rehearsal:preflight --network hsk-testnet [--fresh] [--buffer 200] [--wallet instHangang=0x…] [--out f.json]
 */
const network = arg("network") ?? "hsk-testnet";
const chainId = network === "hsk-mainnet" ? HSK_MAINNET_ID : network === "hsk-testnet" ? HSK_TESTNET_ID : NaN;
const bufferPercent = Number(arg("buffer") ?? "200");
const fresh = process.argv.includes("--fresh");

async function main() {
  if (!Number.isFinite(chainId)) throw new Error("network must be hsk-testnet or hsk-mainnet");
  const deployment = readDeployment(chainId);
  const pub = publicClientFor(chainId, arg("rpc-url"));
  if ((await pub.getChainId()) !== chainId) throw new Error("RPC chain mismatch");
  const [block, gasPriceWei] = await Promise.all([pub.getBlockNumber({ cacheTime: 0 }), pub.getGasPrice()]);
  const reasons: string[] = [];

  // Existing deployment capability: the current node needs the T53 ledger (countersigned settle).
  let ledgerCompatible: boolean | null = null;
  const wallets: Partial<Record<RehearsalRole, Address>> = {};
  if (deployment) {
    ledgerCompatible = (await new LedgerClient(pub, deployment.ledger as Address).capabilities())
      .countersignedSettlement;
    wallets.deployer = deployment.deployer as Address;
    if (deployment.regulator) wallets.regulator = deployment.regulator as Address;
    const registry = new RegistryClient(pub, deployment.registry as Address);
    for (const [role, id] of [
      ["instHangang", "HANGANG-KR"],
      ["instHarbour", "HARBOUR-HK"],
    ] as const) {
      const inst = await registry.getInstitution(id).catch(() => null);
      if (inst?.admin) wallets[role] = inst.admin;
    }
  }
  for (const pair of process.argv.flatMap((a, i) => (a === "--wallet" ? [process.argv[i + 1] ?? ""] : []))) {
    const [role, address] = pair.split("=");
    if (
      !["deployer", "instHangang", "instHarbour", "regulator"].includes(role ?? "") ||
      !/^0x[0-9a-fA-F]{40}$/.test(address ?? "")
    )
      throw new Error("--wallet expects role=0xaddress");
    wallets[role as RehearsalRole] = address as Address;
  }
  if (!fresh && ledgerCompatible !== true)
    reasons.push(
      deployment
        ? `LEDGER_INCOMPATIBLE: ${deployment.ledger} predates countersigned settlement (T53). A payment would succeed and then fail to anchor. Re-run with --fresh and deploy the current contracts (owner-approved) first.`
        : "NO_DEPLOYMENT: no deployment file for this network; re-run with --fresh",
    );

  const l1 = new Map<RehearsalOp, bigint | null>();
  const filler = (n: number) => `0x${"a5".repeat(n)}` as Hex;
  for (const op of REHEARSAL_OPS.filter((o) => fresh || o.phase === "run")) {
    const data =
      op.bytecode === "registry"
        ? (`${registryBytecode}${"ff".repeat(64)}` as Hex)
        : op.bytecode === "ledger"
          ? (`${ledgerBytecode}${"ff".repeat(64)}` as Hex)
          : filler(op.calldataBytes);
    try {
      const q = await quoteHskAdditionalFees(pub, {
        data,
        gas: op.gas,
        gasPrice: gasPriceWei,
        ...(op.bytecode ? {} : { to: "0x000000000000000000000000000000000000dEaD" as Address }),
      });
      l1.set(op, q.l1FeeWei === null ? null : q.l1FeeWei + (q.operatorFeeWei ?? 0n));
    } catch {
      l1.set(op, null);
    }
  }
  const balances: Partial<Record<RehearsalRole, { address: string; balanceWei: bigint }>> = {};
  for (const [role, address] of Object.entries(wallets) as [RehearsalRole, Address][])
    balances[role] = { address, balanceWei: await pub.getBalance({ address, blockNumber: block }) };
  const roles = rehearsalRequirements({ fresh, gasPriceWei, bufferPercent, l1FeeWei: l1, balances });
  for (const r of roles)
    if (!r.ok)
      reasons.push(
        r.balanceWei === null
          ? `WALLET_UNKNOWN: ${r.role} address not resolvable; pass --wallet ${r.role}=0x…`
          : r.l1Wei === null
            ? `L1_QUOTE_UNAVAILABLE: ${r.role}`
            : `INSUFFICIENT_FUNDS: ${r.role} holds ${formatEther(BigInt(r.balanceWei))}, needs ${formatEther(BigInt(r.requiredWei))} at ${bufferPercent}% buffer`,
      );
  const report = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    network,
    chainId,
    block: block.toString(),
    gasPriceWei: gasPriceWei.toString(),
    mode: fresh ? "fresh deployment + seed + one S1" : "existing deployment + one S1",
    bufferPercent,
    deployment: deployment
      ? { registry: deployment.registry, ledger: deployment.ledger, gitCommit: deployment.gitCommit }
      : null,
    ledgerCountersignedSettlement: ledgerCompatible,
    roles: roles.map((r) => ({
      ...r,
      requiredHsk: formatEther(BigInt(r.requiredWei)),
      balanceHsk: r.balanceWei === null ? null : formatEther(BigInt(r.balanceWei)),
    })),
    ready: reasons.length === 0,
    reasons,
    scope:
      "Gas units from executed local receipts of the current bytecode; L1 fee quoted by the official oracle for representative unsigned bytes. Not a guarantee of signed-transaction fees. Settlement-chain (Sepolia) payer USDC balance is not checked here.",
  };
  console.log(JSON.stringify(report, null, 2));
  const out = arg("out");
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  if (!report.ready) process.exitCode = 2;
}
void main().catch((error: { name?: string }) => {
  console.error(`Rehearsal preflight unavailable [${error?.name ?? "error"}]; no transaction was sent.`);
  process.exitCode = 1;
});
