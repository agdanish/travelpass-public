import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { singleDebitBudgetCheck, verifyProofBundle } from "../src/proof";
import { SEPOLIA_USDC } from "./fixtures";

describe("portable proof debit bound", () => {
  const input = { chainId: 11155111, asset: SEPOLIA_USDC, nominalUsd6: 500_000n, dailyBudgetUsd: "0.50" };

  it("detects an exact fee-inclusive debit that exceeds the daily cap by one microdollar", () => {
    expect(singleDebitBudgetCheck({ ...input, tokenTotalRaw: "500000" })).toBe(true);
    expect(singleDebitBudgetCheck({ ...input, tokenTotalRaw: "500001" })).toBe(false);
  });

  it("uses the larger of nominal and exact token debit", () => {
    expect(singleDebitBudgetCheck({ ...input, nominalUsd6: 500_001n, tokenTotalRaw: "499999" })).toBe(false);
  });

  it("does not guess decimals or dollar denomination for unknown assets or chains", () => {
    expect(singleDebitBudgetCheck({ ...input, chainId: 1, tokenTotalRaw: "500001" })).toBeNull();
    expect(
      singleDebitBudgetCheck({
        ...input,
        asset: "0x0000000000000000000000000000000000000001",
        tokenTotalRaw: "500001",
      }),
    ).toBeNull();
  });

  it("exposes a failing debit check in the bundle verifier and keeps cumulative history unavailable", async () => {
    const proof = JSON.parse(readFileSync("apps/web/public/proof-bundles/sandbox.json", "utf8"));
    proof.attestation.asset = SEPOLIA_USDC;
    proof.attestation.settlementChainId = "11155111";
    proof.attestation.amountUsd6 = "500000";
    proof.authority.authority.dailyBudgetUsd = "0.50";
    proof.preparation.tokenTotalRaw = "500001";
    const result = await verifyProofBundle(proof);
    expect(result.checks.find((check) => check.id === "authority-single-debit-limit")?.ok).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.limitations.some((limitation) => limitation.id === "authority-budget")).toBe(true);
  });
});
