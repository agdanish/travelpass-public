import { describe, expect, it } from "vitest";
import { assertProofExpectations } from "../lib/proof-expectations";

describe("proof expected transaction guard", () => {
  const bundle = {
    v: 2,
    mode: "HSP QA",
    preparation: { tokenTotalRaw: "500051" },
    settlement: { txHash: `0x${"ab".repeat(32)}` },
  };
  it("requires the exact transaction and raw debit when requested", () => {
    expect(() =>
      assertProofExpectations(bundle, { txHash: bundle.settlement.txHash, rawAmount: "500051", live: true }),
    ).not.toThrow();
    expect(() => assertProofExpectations({ ...bundle, v: 3 }, { live: true })).not.toThrow();
    expect(() => assertProofExpectations({ ...bundle, v: 4 }, { live: true })).not.toThrow();
    expect(() => assertProofExpectations({ ...bundle, v: 5 }, { live: true })).not.toThrow();
    expect(() => assertProofExpectations({ ...bundle, v: 6 }, { live: true })).toThrow();
    expect(() => assertProofExpectations(bundle, { txHash: `0x${"cd".repeat(32)}` })).toThrow();
    expect(() => assertProofExpectations(bundle, { rawAmount: "500050" })).toThrow();
    expect(() => assertProofExpectations({ ...bundle, mode: "sandbox" }, { live: true })).toThrow();
    expect(() => assertProofExpectations(bundle, { txHash: "invalid" })).toThrow();
  });
});
