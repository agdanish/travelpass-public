import { describe, expect, it } from "vitest";
import { summarizeAdditionalFees } from "../lib/funding-oracle";

describe("representative oracle cost accounting", () => {
  it("sums both observed fee components by payer and identifies one clearance pair", () => {
    expect(
      summarizeAdditionalFees([
        { role: "deployer", operation: "deploy", additionalFees: { l1FeeWei: "25", operatorFeeWei: "0" } },
        {
          role: "institution",
          operation: "mainnet-demonstration:attest",
          additionalFees: { l1FeeWei: "7", operatorFeeWei: "3" },
        },
        {
          role: "institution",
          operation: "mainnet-demonstration:settle",
          additionalFees: { l1FeeWei: "5", operatorFeeWei: "1" },
        },
      ]),
    ).toEqual({ byRole: { deployer: 25n, institution: 16n }, pair: 16n });
  });
  it("never turns a missing, invalid or partial response into a complete quote", () => {
    expect(summarizeAdditionalFees([])).toBeNull();
    expect(summarizeAdditionalFees([{ role: "deployer", operation: "deploy" }])).toBeNull();
    expect(
      summarizeAdditionalFees([
        { role: "deployer", operation: "deploy", additionalFees: { l1FeeWei: "1", operatorFeeWei: null } },
      ]),
    ).toBeNull();
    expect(
      summarizeAdditionalFees([
        { role: "deployer", operation: "deploy", additionalFees: { l1FeeWei: "-1", operatorFeeWei: "0" } },
      ]),
    ).toBeNull();
  });
});
