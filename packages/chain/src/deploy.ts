import { assertWriteAllowed, HSK_MAINNET_ID, HSK_TESTNET_ID } from "@travelpass/config";
import { type Address, encodeDeployData, getContractAddress, type Hash, keccak256, type PublicClient } from "viem";
import { ledgerAbi, ledgerBytecode, mockUsdcAbi, mockUsdcBytecode, registryAbi, registryBytecode } from "./abi/index";
import type { Wallet } from "./clients";
import { quoteHskAdditionalFees } from "./hsk-fees";

export type DeployResult = {
  registry: Address;
  ledger: Address;
  mockUsdc: Address | null;
  deployBlock: number;
  txs: { registry: Hash; ledger: Hash; mockUsdc: Hash | null };
};

/** Read-only RPC measurements. Predicted CREATE address is conditional on no intervening deployer transaction. */
export async function deploymentPreflight(
  pub: PublicClient,
  i: { expectedChainId: number; deployer: Address; regulator: Address },
) {
  const chainId = await pub.getChainId();
  if (chainId !== i.expectedChainId) throw new Error("Deployment preflight network mismatch");
  const [nonce, balance, gasPrice] = await Promise.all([
    pub.getTransactionCount({ address: i.deployer, blockTag: "pending" }),
    pub.getBalance({ address: i.deployer, blockTag: "pending" }),
    pub.getGasPrice(),
  ]);
  const predictedRegistry = getContractAddress({ from: i.deployer, nonce: BigInt(nonce) });
  const registryData = encodeDeployData({
    abi: registryAbi,
    bytecode: registryBytecode,
    args: [i.deployer, i.regulator],
  });
  const ledgerData = encodeDeployData({ abi: ledgerAbi, bytecode: ledgerBytecode, args: [predictedRegistry] });
  const gas = await Promise.allSettled([
    pub.estimateGas({ account: i.deployer, data: registryData }),
    pub.estimateGas({ account: i.deployer, data: ledgerData }),
  ]);
  const registryGas = gas[0].status === "fulfilled" ? gas[0].value : null;
  const ledgerGas = gas[1].status === "fulfilled" ? gas[1].value : null;
  const estimatedFee = registryGas !== null && ledgerGas !== null ? (registryGas + ledgerGas) * gasPrice : null;
  const hsk = chainId === HSK_MAINNET_ID || chainId === HSK_TESTNET_ID;
  const supplemental =
    hsk && registryGas !== null && ledgerGas !== null
      ? await Promise.allSettled([
          quoteHskAdditionalFees(pub, { data: registryData, gas: registryGas, gasPrice, nonce }),
          quoteHskAdditionalFees(pub, { data: ledgerData, gas: ledgerGas, gasPrice, nonce: nonce + 1 }),
        ])
      : [];
  const feesComplete =
    !hsk || (supplemental.length === 2 && supplemental.every((x) => x.status === "fulfilled" && x.value.complete));
  const additional =
    feesComplete && hsk
      ? supplemental.reduce(
          (sum, x) =>
            x.status === "fulfilled" ? sum + (x.value.l1FeeWei ?? 0n) + (x.value.operatorFeeWei ?? 0n) : sum,
          0n,
        )
      : 0n;
  const totalFee = estimatedFee !== null && feesComplete ? estimatedFee + additional : null;
  return {
    writePerformed: false,
    observedAt: new Date().toISOString(),
    chainId,
    deployer: i.deployer,
    regulator: i.regulator,
    nonce,
    predictedRegistry,
    balanceWei: balance.toString(),
    gasPriceWei: gasPrice.toString(),
    registryGas: registryGas?.toString() ?? null,
    ledgerGas: ledgerGas?.toString() ?? null,
    gasStatus: estimatedFee === null ? "unavailable" : "estimated",
    estimatedDeploymentFeeWei: estimatedFee?.toString() ?? null,
    estimatedL2ExecutionFeeWei: estimatedFee?.toString() ?? null,
    additionalFees: supplemental.map((item) =>
      item.status === "fulfilled"
        ? {
            ...item.value,
            l1FeeWei: item.value.l1FeeWei?.toString() ?? null,
            operatorFeeWei: item.value.operatorFeeWei?.toString() ?? null,
          }
        : { complete: false },
    ),
    estimatedTotalFeeWei: totalFee?.toString() ?? null,
    balanceCoversCurrentEstimate: totalFee === null ? null : balance >= totalFee,
    creationBytecodeHashes: { registry: keccak256(registryBytecode), ledger: keccak256(ledgerBytecode) },
    scope:
      "Read-only representative estimate, not a deployment. HSK total requires oracle L1/operator quotes; excludes seed/funding transactions and future fee changes. No signature or transaction sent.",
  };
}

async function deployOne(pub: PublicClient, wallet: Wallet, abi: unknown, bytecode: `0x${string}`, args: unknown[]) {
  const hash = await wallet.deployContract({ abi: abi as never, bytecode, args: args as never });
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deployment reverted: ${hash}`);
  return { address: receipt.contractAddress, hash, block: Number(receipt.blockNumber) };
}

/**
 * Deploys TravelPassRegistry (admin = deployer, regulator role = `regulator`) and ComplianceLedger.
 * MockUSDC3009 only on anvil (its constructor also refuses chain 177).
 */
export async function deployTravelPass(
  pub: PublicClient,
  wallet: Wallet,
  opts: { regulator: Address; withMockUsdc: boolean },
): Promise<DeployResult> {
  const chainId = await pub.getChainId();
  assertWriteAllowed(chainId, process.env.CONFIRM_MAINNET);
  if (wallet.chain.id !== chainId) throw new Error("Wallet/RPC network mismatch; refusing deployment");
  if (opts.withMockUsdc && chainId !== 31337) throw new Error("MockUSDC3009 is deployed on anvil (31337) only");
  const registry = await deployOne(pub, wallet, registryAbi, registryBytecode, [
    wallet.account.address,
    opts.regulator,
  ]);
  const ledger = await deployOne(pub, wallet, ledgerAbi, ledgerBytecode, [registry.address]);
  const mock = opts.withMockUsdc ? await deployOne(pub, wallet, mockUsdcAbi, mockUsdcBytecode, []) : null;
  return {
    registry: registry.address,
    ledger: ledger.address,
    mockUsdc: mock?.address ?? null,
    deployBlock: registry.block,
    txs: { registry: registry.hash, ledger: ledger.hash, mockUsdc: mock?.hash ?? null },
  };
}
