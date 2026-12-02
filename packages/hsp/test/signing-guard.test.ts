import { HSK_MAINNET_ID } from "@travelpass/config";
import type { LocalAccount } from "viem";
import { afterEach, expect, it, vi } from "vitest";
import { signReturnedTypedData } from "../src/signing";

afterEach(() => vi.unstubAllEnvs());
it("does not issue a reusable mainnet token authorization without human mainnet confirmation", async () => {
  vi.stubEnv("CONFIRM_MAINNET", undefined);
  const signTypedData = vi.fn();
  const account = { address: "0x1111111111111111111111111111111111111111", signTypedData } as unknown as LocalAccount;
  await expect(
    signReturnedTypedData(account, {
      domain: { chainId: HSK_MAINNET_ID },
      types: {},
      primaryType: "TransferWithAuthorization",
      message: {},
    }),
  ).rejects.toThrow("CONFIRM_MAINNET");
  expect(signTypedData).not.toHaveBeenCalled();
});
