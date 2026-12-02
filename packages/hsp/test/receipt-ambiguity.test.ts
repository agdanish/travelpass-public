import { mockUsdcAbi } from "@travelpass/chain";
import { encodeAbiParameters, encodeEventTopics, type PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { hasUnambiguousPayerEvents, verifySettlement } from "../src/verify";

const payer = "0x0000000000000000000000000000000000000001" as const;
const other = "0x0000000000000000000000000000000000000002" as const;

describe("settlement receipt ambiguity", () => {
  it("accepts a single payer authorization and outgoing transfer", () => {
    expect(hasUnambiguousPayerEvents(payer, [payer], [payer])).toBe(true);
  });
  it("refuses receipts with multiple payer authorizations or outgoing transfers", () => {
    expect(hasUnambiguousPayerEvents(payer, [payer, payer], [payer])).toBe(false);
    expect(hasUnambiguousPayerEvents(payer, [payer], [payer, payer])).toBe(false);
    expect(hasUnambiguousPayerEvents(payer, [], [payer])).toBe(false);
  });
  it("does not confuse unrelated payers with the authorized payer", () => {
    expect(hasUnambiguousPayerEvents(payer, [payer, other], [payer, other])).toBe(true);
  });
  it("refuses a successful receipt that also contains a second payer transfer", async () => {
    const token = "0x0000000000000000000000000000000000000003" as const;
    const nonce = `0x${"11".repeat(32)}` as const;
    const hash = `0x${"22".repeat(32)}` as const;
    const authorization = {
      address: token,
      data: "0x",
      topics: encodeEventTopics({
        abi: mockUsdcAbi,
        eventName: "AuthorizationUsed",
        args: { authorizer: payer, nonce },
      }),
    };
    const transfer = {
      address: token,
      data: encodeAbiParameters([{ type: "uint256" }], [50n]),
      topics: encodeEventTopics({ abi: mockUsdcAbi, eventName: "Transfer", args: { from: payer, to: other } }),
    };
    const receipt = { status: "success", blockNumber: 1n, transactionHash: hash, logs: [authorization, transfer] };
    const pub = {
      readContract: async () => true,
      getTransactionReceipt: async () => receipt,
    } as unknown as PublicClient;
    // Log rules only: a single unchained source, so the explicit `any` corroboration policy (see settlement-evidence).
    const args = { pub, token, payer, payTo: other, value: 50n, nonce, txHash: hash, corroboration: "any" as const };
    expect((await verifySettlement(args)).ok).toBe(true);
    receipt.logs.push(transfer);
    const result = await verifySettlement(args);
    expect(result.checks.transferLog).toBe(true);
    expect(result.checks.authorizationLog).toBe(true);
    expect(result.checks.unambiguousPayerEvents).toBe(false);
    expect(result.ok).toBe(false);
  });
});
