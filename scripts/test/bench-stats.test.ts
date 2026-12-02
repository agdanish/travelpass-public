import { describe, expect, it } from "vitest";
import { costModel, stageMs, summarize, unionMs } from "../lib/bench-stats";

describe("benchmark statistics helpers", () => {
  it("summarizes with nearest-rank percentiles and sample stdev", () => {
    expect(summarize([])).toBeNull();
    const s = summarize([5, 1, 4, 2, 3]);
    expect(s).toMatchObject({ n: 5, min: 1, p50: 3, p95: 5, max: 5, mean: 3 });
    expect(s?.stdev).toBeCloseTo(1.6, 1);
    expect(summarize([7])).toMatchObject({ n: 1, p50: 7, p95: 7, stdev: 0 });
  });

  it("unions overlapping intervals without double counting parallel calls", () => {
    expect(unionMs([])).toBe(0);
    expect(
      unionMs([
        [0, 10],
        [5, 15],
        [20, 25],
      ]),
    ).toBe(20);
    expect(
      unionMs([
        [0, 10],
        [2, 3],
      ]),
    ).toBe(10);
  });

  it("measures a stage between the first matching events", () => {
    const ev = [
      { state: "CREATED", at: "2026-11-28T00:00:00.000Z" },
      { state: "SIGNED", at: "2026-11-28T00:00:00.250Z" },
      { state: "DONE", at: "2026-11-28T00:00:01.000Z" },
    ];
    expect(stageMs(ev, "CREATED", "DONE")).toBe(1000);
    expect(stageMs(ev, "SIGNED", (e) => e.state === "DONE")).toBe(750);
    expect(stageMs(ev, "DONE", "SIGNED")).toBeNull();
    expect(stageMs(ev, "VOIDED", "DONE")).toBeNull();
  });

  it("prices measured gas at the recorded gas price plus recorded L1 fees, and refuses unmeasured operations", () => {
    const budget = {
      gasPriceWei: "1000000000",
      lines: [
        { operation: "demo:attest", gas: "1", additionalFees: { l1FeeWei: "5" } },
        { operation: "demo:settle", gas: "1", additionalFees: { l1FeeWei: "7" } },
        { operation: "demo:void", gas: "1" },
      ],
    };
    const m = costModel({ attest: 400_000, settle: 170_000, void: 86_000 }, budget, {
      paid: ["attest", "settle"],
      voided: ["attest", "void"],
    });
    expect(m.paid).toMatchObject({ gas: 570_000, l2Wei: "570000000000000", l1Wei: "12" });
    expect(m.paid?.totalHsk).toBe("0.000570000000000012");
    expect(m.voided?.l1Wei).toBeNull();
    expect(() => costModel({}, budget, { x: ["attest"] })).toThrow(/no measured gas/);
  });
});
