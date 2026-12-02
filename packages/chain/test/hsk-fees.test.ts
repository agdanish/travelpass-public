import { ANVIL_ID, HSK_GAS_PRICE_ORACLE, HSK_MAINNET_ID } from "@travelpass/config";
import type { PublicClient } from "viem";
import { expect, it, vi } from "vitest";
import { deploymentPreflight } from "../src/deploy";
import { quoteHskAdditionalFees } from "../src/hsk-fees";

const input = { data: "0x1234" as const, gas: 100_000n, gasPrice: 500n };
function fixture(chainId: number = HSK_MAINNET_ID) {
  const readContract = vi.fn(async ({ functionName }: { functionName: string }) =>
    functionName === "version" ? "test" : functionName === "getL1Fee" ? 45n : 7n,
  );
  return {
    readContract,
    pub: {
      getChainId: async () => chainId,
      getBlockNumber: async () => 123n,
      getCode: async () => "0x12",
      readContract,
    } as unknown as PublicClient,
  };
}
it("quotes L1 and operator components at one observed HSK block without signing", async () => {
  const { pub, readContract } = fixture();
  const result = await quoteHskAdditionalFees(pub, input);
  expect(result).toMatchObject({
    blockNumber: "123",
    oracle: HSK_GAS_PRICE_ORACLE,
    l1FeeWei: 45n,
    operatorFeeWei: 7n,
    complete: true,
  });
  expect(
    readContract.mock.calls.every(([call]) => (call as unknown as { blockNumber: bigint }).blockNumber === 123n),
  ).toBe(true);
});
it("marks unavailable operator evidence incomplete rather than silently assuming zero", async () => {
  const { pub, readContract } = fixture();
  readContract.mockImplementation(async ({ functionName }) => {
    if (functionName === "getOperatorFee") throw new Error("RPC unavailable");
    return functionName === "version" ? "test" : 45n;
  });
  const result = await quoteHskAdditionalFees(pub, input);
  expect(result.complete).toBe(false);
  expect(result.operatorFeeWei).toBeNull();
});
it("refuses an unrelated chain before querying a fee oracle", async () => {
  const { pub, readContract } = fixture(ANVIL_ID);
  await expect(quoteHskAdditionalFees(pub, input)).rejects.toThrow("HSK fee oracle");
  expect(readContract).not.toHaveBeenCalled();
});

it("deployment readiness includes both oracle fees and is unknown when either is unavailable", async () => {
  const { pub, readContract } = fixture();
  Object.assign(pub, {
    getTransactionCount: async () => 0,
    getBalance: async () => 2100n,
    getGasPrice: async () => 10n,
    estimateGas: async () => 100n,
  });
  const address = "0x1111111111111111111111111111111111111111" as const;
  const report = await deploymentPreflight(pub, {
    expectedChainId: HSK_MAINNET_ID,
    deployer: address,
    regulator: address,
  });
  expect(report.estimatedL2ExecutionFeeWei).toBe("2000");
  expect(report.estimatedTotalFeeWei).toBe("2104");
  expect(report.balanceCoversCurrentEstimate).toBe(false);
  readContract.mockImplementation(async ({ functionName }) => {
    if (functionName === "getL1Fee") throw new Error("offline");
    return functionName === "version" ? "test" : 7n;
  });
  const unavailable = await deploymentPreflight(pub, {
    expectedChainId: HSK_MAINNET_ID,
    deployer: address,
    regulator: address,
  });
  expect(unavailable.estimatedTotalFeeWei).toBeNull();
  expect(unavailable.balanceCoversCurrentEstimate).toBeNull();
});
