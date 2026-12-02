import { describe, expect, it } from "vitest";
import { regulatoryProfile } from "../src/regulatory-profile";

const base = {
  asOf: "2026-11-27",
  jurisdiction: "KR" as const,
  institution: "kr-registered-vasp" as const,
  counterparty: "kr-registered-vasp" as const,
  transfer: "virtual-asset" as const,
  amountKrw: "1000000",
  fictional: false,
};

describe("non-adjudicative regulatory reference profiles", () => {
  it("distinguishes the KRW 1m boundary without declaring smaller transfers exempt", () => {
    expect(regulatoryProfile(base).legal.relevance).toBe("candidate");
    expect(regulatoryProfile({ ...base, amountKrw: "999999" }).legal.relevance).toBe("not-established");
    expect(regulatoryProfile({ ...base, amountKrw: "1000001" }).legal.relevance).toBe("candidate");
  });
  it("never extrapolates the reviewed snapshot to unreviewed dates", () => {
    expect(regulatoryProfile({ ...base, asOf: "2026-08-10" }).legal.relevance).toBe("unknown");
    expect(regulatoryProfile({ ...base, asOf: "2026-11-28" }).legal.relevance).toBe("unknown");
    expect(regulatoryProfile(base).future.relevance).toBe("announced-future");
  });
  it("does not assume unprovided institutional status, location or transfer classification", () => {
    expect(regulatoryProfile({ ...base, institution: "unknown" }).legal.relevance).toBe("unknown");
    expect(regulatoryProfile({ ...base, counterparty: "other" }).legal.relevance).toBe("not-established");
    expect(regulatoryProfile({ ...base, transfer: "unknown" }).legal.relevance).toBe("unknown");
  });
  it("keeps fictional policy separate from law and rejects invalid dates/amounts", () => {
    const fictional = regulatoryProfile({ ...base, fictional: true, prototypeZeroThreshold: true });
    expect(fictional.legal.relevance).toBe("unknown");
    expect(fictional.prototype.category).toBe("prototype-policy");
    expect(fictional.enforcement).toBe(false);
    expect(() => regulatoryProfile({ ...base, asOf: "2026-02-30" })).toThrow();
    expect(() => regulatoryProfile({ ...base, amountKrw: "-1" })).toThrow();
  });
  it("scopes Hong Kong issuer guidance to the submitted facts, not HKD 8,000", () => {
    const hk = {
      ...base,
      jurisdiction: "HK" as const,
      institution: "hk-licensed-stablecoin-issuer" as const,
      counterparty: "institution" as const,
      transfer: "own-issued-stablecoin-on-behalf" as const,
    };
    expect(regulatoryProfile(hk).legal.relevance).toBe("candidate");
    expect(regulatoryProfile({ ...hk, transfer: "virtual-asset" }).legal.relevance).toBe("not-established");
  });
});
