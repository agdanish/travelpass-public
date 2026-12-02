import { describe, expect, it } from "vitest";
import { InstitutionPolicySetSchema, selectEffectivePolicy } from "../src/isolated";

const base = {
  v: 1 as const,
  maxPaymentUsd: "1.00",
  slippageBps: 50,
  maxFeeUsd: "0.05",
  allowedJurisdictions: ["KR", "HK"],
};
const set = [
  { ...base, version: "v1", effectiveUntil: "2027-02-01T00:00:00.000Z" },
  { ...base, version: "v2", maxPaymentUsd: "0.40", effectiveFrom: "2027-02-01T00:00:00.000Z" },
];

describe("versioned institution policy profiles", () => {
  it("applies exactly the version in force at the decision instant (boundary inclusive-from, exclusive-until)", () => {
    expect(selectEffectivePolicy(set, new Date("2027-01-31T23:59:59.999Z")).version).toBe("v1");
    expect(selectEffectivePolicy(set, new Date("2027-02-01T00:00:00.000Z")).version).toBe("v2");
  });
  it("fails closed on a gap or an overlap", () => {
    const gap = [
      { ...base, version: "a", effectiveUntil: "2027-01-01T00:00:00.000Z" },
      { ...base, version: "b", effectiveFrom: "2027-02-01T00:00:00.000Z" },
    ];
    expect(() => selectEffectivePolicy(gap, new Date("2027-01-15T00:00:00.000Z"))).toThrow(/no institution policy/);
    const overlap = [
      { ...base, version: "a" },
      { ...base, version: "b", effectiveFrom: "2026-01-01T00:00:00.000Z" },
    ];
    expect(() => selectEffectivePolicy(overlap, new Date("2027-01-15T00:00:00.000Z"))).toThrow(/overlapping/);
  });
  it("rejects duplicate versions and empty windows", () => {
    expect(
      InstitutionPolicySetSchema.safeParse([
        { ...base, version: "a" },
        { ...base, version: "a" },
      ]).success,
    ).toBe(false);
    expect(
      InstitutionPolicySetSchema.safeParse([
        {
          ...base,
          version: "a",
          effectiveFrom: "2027-02-01T00:00:00.000Z",
          effectiveUntil: "2027-01-01T00:00:00.000Z",
        },
      ]).success,
    ).toBe(false);
    expect(InstitutionPolicySetSchema.safeParse(set).success).toBe(true);
  });
});
