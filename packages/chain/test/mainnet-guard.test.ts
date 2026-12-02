import { ANVIL_ID, HSK_MAINNET_ID } from "@travelpass/config";
import type { PublicClient } from "viem";
import { afterEach, expect, it, vi } from "vitest";
import { type Wallet, write } from "../src/clients";
import { deployTravelPass } from "../src/deploy";

afterEach(() => vi.unstubAllEnvs());
it("refuses mainnet service writes and deployments without the human confirmation", async () => {
  vi.stubEnv("CONFIRM_MAINNET", undefined);
  const simulateContract = vi.fn();
  const deployContract = vi.fn();
  const writeContract = vi.fn();
  const pub = { getChainId: async () => HSK_MAINNET_ID, simulateContract } as unknown as PublicClient;
  const wallet = {
    chain: { id: HSK_MAINNET_ID },
    account: { address: "0x1111111111111111111111111111111111111111" },
    deployContract,
    writeContract,
  } as unknown as Wallet;
  await expect(write(pub, wallet, { address: wallet.account.address, abi: [], functionName: "test" })).rejects.toThrow(
    "CONFIRM_MAINNET",
  );
  await expect(
    deployTravelPass(pub, wallet, { regulator: wallet.account.address, withMockUsdc: false }),
  ).rejects.toThrow("CONFIRM_MAINNET");
  expect(simulateContract).not.toHaveBeenCalled();
  expect(deployContract).not.toHaveBeenCalled();
  expect(writeContract).not.toHaveBeenCalled();
});
it("refuses a wallet and RPC network mismatch before sending", async () => {
  vi.stubEnv("CONFIRM_MAINNET", "yes");
  const simulateContract = vi.fn();
  const pub = { getChainId: async () => HSK_MAINNET_ID, simulateContract } as unknown as PublicClient;
  const wallet = {
    chain: { id: ANVIL_ID },
    account: { address: "0x1111111111111111111111111111111111111111" },
  } as unknown as Wallet;
  await expect(write(pub, wallet, { address: wallet.account.address, abi: [], functionName: "test" })).rejects.toThrow(
    "network mismatch",
  );
  expect(simulateContract).not.toHaveBeenCalled();
});
