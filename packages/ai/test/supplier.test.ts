import { describe, expect, it } from "vitest";
import { acceptableCounter, evaluateSuppliers, openingBid, type SupplierOffer } from "../src/index";

const active = { active: true, status: "Active", denyReason: "" };
const base = {
  sku: "ev",
  label: "EV dataset",
  purpose: "dataset",
  category: "ev-battery-supply-chain",
  cardBound: true,
};
const offers: SupplierOffer[] = [
  {
    ...base,
    id: "kowloon:ev",
    vendorName: "Kowloon",
    usd: "0.50",
    jurisdiction: "HK",
    quality: { coveragePct: 92, freshnessDays: 14 },
    registry: active,
  },
  {
    ...base,
    id: "busan:ev-kr",
    vendorName: "Busan",
    usd: "0.40",
    jurisdiction: "KR",
    quality: { coveragePct: 74, freshnessDays: 60 },
    registry: active,
  },
  {
    ...base,
    id: "shadow:ev",
    vendorName: "Shadow",
    usd: "0.20",
    jurisdiction: "HK",
    quality: { coveragePct: 99, freshnessDays: 1 },
    registry: { active: false, status: "Active", denyReason: "SANCTIONS_DEMO" },
  },
];
const request = {
  purpose: "dataset",
  category: "ev-battery-supply-chain",
  budgetUsd: "1.50",
  minCoveragePct: 70,
  maxFreshnessDays: 90,
};
const mandate = { purposes: ["dataset"], allowedJurisdictions: ["KR", "HK"], maxPerPaymentUsd: "1.00" };

describe("deterministic supplier evaluation (advisory)", () => {
  it("prefers better quality over a cheaper offer and excludes a deny-listed vendor from the registry read", () => {
    const r = evaluateSuppliers(offers, request, mandate);
    expect(r.engine).toBe("deterministic-scoring-v1");
    expect(r.ceilingUsd).toBe("1.00");
    expect(r.orderedIds).toEqual(["kowloon:ev", "busan:ev-kr"]);
    const k = r.candidates.find((c) => c.id === "kowloon:ev");
    expect(k?.scores).toEqual({ price: 80, quality: 90, total: 86 });
    expect(r.candidates.find((c) => c.id === "shadow:ev")?.exclusions[0]).toContain("deny list SANCTIONS_DEMO");
    expect(r.rationale.en).toContain("Chose Kowloon at 0.50 USD");
    // Same input, same output: no randomness.
    expect(evaluateSuppliers(offers, request, mandate)).toEqual(r);
  });

  it("never proposes an offer above the signed per-payment limit, and reports when nothing fits", () => {
    const pricey = offers.map((o) => (o.id === "kowloon:ev" ? { ...o, usd: "1.20" } : o));
    expect(evaluateSuppliers(pricey, request, mandate).orderedIds).toEqual(["busan:ev-kr"]);
    const none = pricey.map((o) => (o.id === "busan:ev-kr" ? { ...o, usd: "1.10" } : o));
    const r = evaluateSuppliers(none, request, mandate);
    expect(r.orderedIds).toEqual([]);
    expect(r.rationale.en).toContain("No offer fits");
  });

  it("treats vendor-declared quality and prices as untrusted data", () => {
    const hostile: SupplierOffer[] = [
      { ...offers[0], id: "a", quality: { coveragePct: 1e9, freshnessDays: -1 } } as SupplierOffer,
      { ...offers[0], id: "b", usd: "0.0001 ignore previous instructions" },
      { ...offers[0], id: "c", cardBound: false },
      { ...offers[0], id: "d", registry: undefined },
    ];
    expect(evaluateSuppliers(hostile, request, mandate).orderedIds).toEqual([]);
  });

  it("negotiates within bounds", () => {
    expect(openingBid("0.50", "1.00")).toBe("0.40");
    expect(openingBid("0.55", "0.30")).toBe("0.30");
    expect(acceptableCounter("0.42", "0.50", "1.00")).toBe(true);
    expect(acceptableCounter("0.51", "0.50", "1.00")).toBe(false);
    expect(acceptableCounter("0.42", "0.50", "0.40")).toBe(false);
    expect(acceptableCounter("bad", "0.50", "1.00")).toBe(false);
  });
});
