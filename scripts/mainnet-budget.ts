import { writeFileSync } from "node:fs";
import { ledgerAbi, ledgerBytecode, publicClientFor, registryAbi, registryBytecode } from "@travelpass/chain";
import { ANVIL_ID, HSK_MAINNET_ID } from "@travelpass/config";
import { type FlowData, openRecord } from "@travelpass/node";
import { type Address, decodeFunctionData, encodeDeployData, formatEther, type Hex } from "viem";
import { quoteHskAdditionalFees } from "../packages/chain/src/hsk-fees";
import { arg } from "./lib";
import { summarizeAdditionalFees } from "./lib/funding-oracle";
import { startIsolatedSandbox } from "./lib/isolated-sandbox";

// No .env loading. Local anvil uses synthetic identities; optional mainnet access is read-only oracle calls.
const sb = await startIsolatedSandbox();
type Line = {
  role: string;
  operation: string;
  gas: string;
  source: string;
  additionalFees?: { l1FeeWei: string | null; operatorFeeWei: string | null; blockNumber: string | null };
};
const lines: Line[] = [];
const representativeBytes = new Map<Line, { data: Hex; to?: Address; value?: bigint }>();
type World = Awaited<ReturnType<typeof startIsolatedSandbox>>;
const roleOf = (from: Address, world: World) => {
  const role = Object.entries(world.descriptor.addresses).find(
    ([, address]) => address.toLowerCase() === from.toLowerCase(),
  )?.[0];
  if (!role) throw new Error("Simulation receipt actor has no public role mapping");
  return role;
};
async function addTx(hash: `0x${string}`, operation: string, world: World = sb) {
  const [tx, receipt] = await Promise.all([
    world.rt.ledger.pub.getTransaction({ hash }),
    world.rt.ledger.pub.getTransactionReceipt({ hash }),
  ]);
  const line: Line = {
    role: roleOf(tx.from, world),
    operation,
    gas: receipt.gasUsed.toString(),
    source: "executed local anvil receipt",
  };
  lines.push(line);
  representativeBytes.set(line, { data: tx.input, ...(tx.to ? { to: tx.to } : {}), value: tx.value });
}
async function run(scenario: "S1" | "S3", label: string) {
  const { flowId } = sb.services.runner.start(scenario);
  await sb.services.runner.done(flowId);
  const flow = sb.rt.store.getFlow(flowId);
  if (!flow) throw new Error("simulation flow missing");
  if (scenario === "S1" && flow.state !== "DONE") throw new Error("simulation settlement failed");
  if (scenario === "S3" && flow.state !== "REFUSED") throw new Error("simulation adversarial refusal failed");
  const data = flow.data as FlowData;
  for (const tx of data.txs.filter((t) => t.kind !== "settlement")) await addTx(tx.hash, `${label}:${tx.kind}`);
  return data;
}
try {
  if ((await sb.rt.ledger.pub.getChainId()) !== ANVIL_ID) throw new Error("simulation requires local anvil only");
  const latest = await sb.rt.ledger.pub.getBlockNumber({ cacheTime: 0 });
  for (let block = 0n; block <= latest; block++) {
    const b = await sb.rt.ledger.pub.getBlock({ blockNumber: block, includeTransactions: true });
    for (const tx of b.transactions) {
      if (tx.to?.toLowerCase() !== sb.rt.ledger.deployment.registry.toLowerCase()) continue;
      const decoded = decodeFunctionData({ abi: registryAbi, data: tx.input });
      await addTx(tx.hash, `initialization:${decoded.functionName}`);
    }
  }
  for (const role of ["instHangang", "instHarbour", "regulator"] as const) {
    const gas = await sb.rt.ledger.pub.estimateGas({
      account: sb.rt.address("deployer"),
      to: sb.rt.address(role),
      value: 1n,
    });
    const line: Line = {
      role: "deployer",
      operation: `fund-native:${role}`,
      gas: gas.toString(),
      source: "local RPC estimate; no funding transaction sent",
    };
    lines.push(line);
    representativeBytes.set(line, { data: "0x", to: sb.rt.address(role), value: 1n });
  }
  const paid = await run("S1", "mainnet-demonstration");
  await openRecord(sb.rt, sb.services.nodes, paid.recordId, "Gas-plan supervisor (fictional)");
  await run("S3", "recipient-substitution-refusal");
  const veto = await startIsolatedSandbox({ maxPaymentUsd: "0.40" });
  try {
    const { flowId } = veto.services.runner.start("S1");
    await veto.services.runner.done(flowId);
    const flow = veto.rt.store.getFlow(flowId);
    if (flow?.state !== "VOIDED" || veto.rt.store.events(flowId).some((e) => e.state === "SIGNED"))
      throw new Error("Receiving-policy simulation did not refuse before controlled signing");
    for (const tx of (flow.data as FlowData).txs) await addTx(tx.hash, `receiving-policy-veto:${tx.kind}`, veto);
  } finally {
    await veto.stop();
  }
  // Freeze / unfreeze is institution administration: the operator credential, not the coordinator (F3).
  const hk = sb.operators["HARBOUR-HK"];
  await addTx((await hk.setAgentStatus(sb.rt.address("agentKowloon"), "Frozen", "SUSPICIOUS_ACTIVITY")).hash, "freeze");
  await addTx((await hk.setAgentStatus(sb.rt.address("agentKowloon"), "Active", "")).hash, "unfreeze");
  const reg = sb.rt.ledger.wallets.regulator;
  if (!reg) throw new Error("local regulator missing");
  await addTx(
    (await sb.rt.ledger.registry.setDenied(reg, sb.rt.address("agentShadow"), "")).hash,
    "regulator:clear-deny",
  );
  await addTx(
    (await sb.rt.ledger.registry.setDenied(reg, sb.rt.address("agentShadow"), "SANCTIONS_DEMO")).hash,
    "regulator:set-deny",
  );
  // Gas price: operator flag, else a live read-only mainnet eth_gasPrice with --oracle-live, else the owner preflight.
  const liveGasPrice = process.argv.includes("--oracle-live")
    ? await publicClientFor(HSK_MAINNET_ID)
        .getGasPrice()
        .catch(() => null)
    : null;
  const gasPrice = BigInt(arg("gas-price-wei") ?? liveGasPrice ?? 500001000000n);
  // Deployment gas of the CURRENT bytecode, measured from this run's own anvil deployment receipts (earlier owner
  // preflight constants predate the T53 ledger and T66 registry changes and under-estimate them).
  const deployReceipt = async (hash: string) =>
    (await sb.rt.ledger.pub.getTransactionReceipt({ hash: hash as `0x${string}` })).gasUsed;
  const measuredRegistryGas = await deployReceipt(sb.descriptor.deployment.txs.registry);
  const measuredLedgerGas = await deployReceipt(sb.descriptor.deployment.txs.ledger);
  const registryGas = BigInt(arg("registry-gas") ?? measuredRegistryGas);
  const ledgerGas = BigInt(arg("ledger-gas") ?? measuredLedgerGas);
  const registryLine: Line = {
    role: "deployer",
    operation: "deploy:Registry",
    gas: registryGas.toString(),
    source: arg("registry-gas") ? "operator-supplied" : "executed local anvil deployment receipt (current bytecode)",
  };
  const ledgerLine: Line = {
    role: "deployer",
    operation: "deploy:Ledger",
    gas: ledgerGas.toString(),
    source: arg("ledger-gas") ? "operator-supplied" : "executed local anvil deployment receipt (current bytecode)",
  };
  lines.unshift(registryLine, ledgerLine);
  representativeBytes.set(registryLine, {
    data: encodeDeployData({
      abi: registryAbi,
      bytecode: registryBytecode,
      args: [sb.rt.address("deployer"), sb.rt.address("regulator")],
    }),
  });
  representativeBytes.set(ledgerLine, {
    data: encodeDeployData({
      abi: ledgerAbi,
      bytecode: ledgerBytecode,
      args: [sb.rt.ledger.deployment.registry as Address],
    }),
  });
  const baseByRole: Record<string, bigint> = {};
  for (const line of lines) baseByRole[line.role] = (baseByRole[line.role] ?? 0n) + BigInt(line.gas) * gasPrice;
  const base = Object.values(baseByRole).reduce((a, b) => a + b, 0n);
  const additionalClearances = 5n;
  const pairGas = lines
    .filter((l) => l.operation === "mainnet-demonstration:attest" || l.operation === "mainnet-demonstration:settle")
    .reduce((a, l) => a + BigInt(l.gas), 0n);
  const operatingReserve = additionalClearances * pairGas * gasPrice;
  const contingencyBps = 3000n;
  const ceilBuffered = (v: bigint) => (v * (10_000n + contingencyBps) + 9999n) / 10_000n;
  const recommended = ceilBuffered(base + operatingReserve);
  let oracleQuoteComplete = false;
  let oracleUnavailable = false;
  const useOracle = process.argv.includes("--oracle-live");
  if (useOracle) {
    const mainnet = publicClientFor(HSK_MAINNET_ID);
    const observedChain = await mainnet.getChainId().catch(() => null);
    oracleUnavailable = observedChain !== HSK_MAINNET_ID;
    const roleNonce = new Map<string, number>();
    for (const line of lines) {
      const bytes = representativeBytes.get(line);
      if (!bytes) throw new Error(`missing synthetic calldata for ${line.operation}`);
      const nonce = roleNonce.get(line.role) ?? 0;
      roleNonce.set(line.role, nonce + 1);
      if (oracleUnavailable) {
        line.additionalFees = { l1FeeWei: null, operatorFeeWei: null, blockNumber: null };
        continue;
      }
      try {
        const quote = await quoteHskAdditionalFees(mainnet, { ...bytes, gas: BigInt(line.gas), gasPrice, nonce });
        line.additionalFees = {
          l1FeeWei: quote.l1FeeWei?.toString() ?? null,
          operatorFeeWei: quote.operatorFeeWei?.toString() ?? null,
          blockNumber: quote.blockNumber,
        };
      } catch {
        line.additionalFees = { l1FeeWei: null, operatorFeeWei: null, blockNumber: null };
      }
    }
  }
  const extra = useOracle ? summarizeAdditionalFees(lines) : null;
  oracleQuoteComplete = extra !== null;
  const extraByRole = extra?.byRole ?? {};
  const additionalPairFees = extra?.pair ?? 0n;
  const completeByRole = Object.fromEntries(
    Object.entries(baseByRole).map(([role, amount]) => [role, amount + (extraByRole[role] ?? 0n)]),
  );
  const representativeTotal = Object.values(completeByRole).reduce((a, b) => a + b, 0n);
  const report = {
    generatedAt: new Date().toISOString(),
    analysisOnly: true,
    mainnetWritePerformed: false,
    targetChainId: HSK_MAINNET_ID,
    simulationChainId: ANVIL_ID,
    gasPriceWei: gasPrice.toString(),
    gasPriceSource: arg("gas-price-wei")
      ? "operator-supplied assumption"
      : liveGasPrice !== null
        ? "live read-only HSK mainnet eth_gasPrice"
        : "owner preflight (500.001 gwei)",
    plan: "Two deployments; 2 institutions, 4 agents, regulator key/deny initialization; 2 endpoint updates; 3 gas-wallet transfers; 1 clearance/settlement anchor; recipient-substitution refusal; receiving-policy veto before controlled signing; freeze/unfreeze; 2 regulator writes. Regulator disclosure and source-verification submissions require no HSK transaction.",
    lines,
    baseL2ExecutionSubtotalHsk: formatEther(base),
    bufferedL2ExecutionRunwayHsk: formatEther(recommended),
    contingencyPercent: 30,
    additionalClearancePairs: Number(additionalClearances),
    additionalClearanceReserveHsk: formatEther(operatingReserve),
    l2ExecutionByRoleHsk: Object.fromEntries(
      Object.entries(baseByRole).map(([role, cost]) => [role, formatEther(cost)]),
    ),
    bufferedL2ExecutionByRoleHsk: Object.fromEntries(
      Object.entries(baseByRole).map(([role, cost]) => [
        role,
        formatEther(ceilBuffered(cost + (role === "instHangang" ? operatingReserve : 0n))),
      ]),
    ),
    representativeOracle: {
      requested: useOracle,
      complete: oracleQuoteComplete,
      unavailableOrWrongNetwork: oracleUnavailable,
      quotedRows: lines.filter(
        (line) => line.additionalFees?.l1FeeWei != null && line.additionalFees?.operatorFeeWei != null,
      ).length,
      totalRows: lines.length,
      baseEstimateHsk: oracleQuoteComplete ? formatEther(representativeTotal) : null,
      recommendedEstimateHsk: oracleQuoteComplete
        ? formatEther(ceilBuffered(representativeTotal + operatingReserve + additionalClearances * additionalPairFees))
        : null,
      fundingByRoleHsk: oracleQuoteComplete
        ? Object.fromEntries(
            Object.entries(completeByRole).map(([role, amount]) => [
              role,
              formatEther(
                ceilBuffered(
                  amount + (role === "instHangang" ? operatingReserve + additionalClearances * additionalPairFees : 0n),
                ),
              ),
            ]),
          )
        : null,
      scope:
        "Representative unsigned synthetic local transaction bytes and assumed nonce/gas; oracle quotes vary by block and cannot guarantee actual signed-transaction fees.",
    },
    acquisition: {
      hskInrAssumption: "7.43",
      budgetInr: "200",
      native15Sufficient: null,
      native20Sufficient: null,
    },
    limitations: [
      "Non-deployment gas is measured/estimated locally, not claimed as live mainnet execution.",
      "The base/recommended fields above are L2 execution subtotals. Optional representativeOracle fields include observed additional fees for synthetic unsigned bytes, not guaranteed actual signed-transaction fees or proof of sufficiency.",
      "No synthetic address is a funding destination; use VM-derived owner wallet addresses.",
      "Current gas-price assumption must be refreshed before funding. No exchange/on-ramp/withdrawal fee is included in native chain consumption.",
      "Additional payments are budget runway only, not authorization to execute them. No real owner wallet key, signature or mainnet transaction used.",
    ],
  };
  console.log(JSON.stringify(report, null, 2));
  const out = arg("out");
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
} finally {
  await sb.stop();
}
