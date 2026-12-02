import { HSK_GAS_PRICE_ORACLE, HSK_MAINNET_ID, HSK_TESTNET_ID } from "@travelpass/config";
import { type Address, type Hex, type PublicClient, parseAbi, serializeTransaction } from "viem";

// Published OP Stack GasPriceOracle interfaces, also present in pinned viem/op-stack/abis.ts.
// Address is from HSK's official Contract Addresses directory, not inferred from a token name.
export const hskFeeOracleAbi = parseAbi([
  "function getL1Fee(bytes _data) view returns (uint256)",
  "function getOperatorFee(uint256 _gasUsed) view returns (uint256)",
  "function version() view returns (string)",
]);
/** Read-only, UNSIGNED native transaction fee quote. Unknown components are never replaced with zero. */
export async function quoteHskAdditionalFees(
  pub: PublicClient,
  p: { data: Hex; gas: bigint; gasPrice: bigint; nonce?: number; to?: Address; value?: bigint },
) {
  const chainId = await pub.getChainId();
  if (chainId !== HSK_MAINNET_ID && chainId !== HSK_TESTNET_ID)
    throw new Error("HSK fee oracle requires a configured HSK network");
  const blockNumber = await pub.getBlockNumber({ cacheTime: 0 });
  const code = await pub.getCode({ address: HSK_GAS_PRICE_ORACLE, blockNumber });
  if (!code || code === "0x") throw new Error("Official HSK fee oracle has no code at observation block");
  const unsigned = serializeTransaction({
    type: "eip1559",
    chainId,
    nonce: p.nonce ?? 0,
    gas: p.gas,
    maxFeePerGas: p.gasPrice * 2n,
    maxPriorityFeePerGas: p.gasPrice,
    value: p.value ?? 0n,
    data: p.data,
    ...(p.to ? { to: p.to } : {}),
  });
  const [l1, operator, version] = await Promise.allSettled([
    pub.readContract({
      address: HSK_GAS_PRICE_ORACLE,
      abi: hskFeeOracleAbi,
      functionName: "getL1Fee",
      args: [unsigned],
      blockNumber,
    }),
    pub.readContract({
      address: HSK_GAS_PRICE_ORACLE,
      abi: hskFeeOracleAbi,
      functionName: "getOperatorFee",
      args: [p.gas],
      blockNumber,
    }),
    pub.readContract({ address: HSK_GAS_PRICE_ORACLE, abi: hskFeeOracleAbi, functionName: "version", blockNumber }),
  ]);
  return {
    chainId,
    blockNumber: blockNumber.toString(),
    oracle: HSK_GAS_PRICE_ORACLE,
    l1FeeWei: l1.status === "fulfilled" ? l1.value : null,
    operatorFeeWei: operator.status === "fulfilled" ? operator.value : null,
    oracleVersion: version.status === "fulfilled" ? version.value : "unavailable",
    complete: l1.status === "fulfilled" && operator.status === "fulfilled",
    scope: "Read-only oracle quote for unsigned representative bytes; not a signed transaction or fee guarantee",
  };
}
