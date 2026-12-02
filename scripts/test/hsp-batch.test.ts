import { describe, expect, it } from "vitest";
import { type BatchDeps, isVerifiedPayment, MAX_COUNT, parseCount, type Receipt, runBatch } from "../hsp-batch-lib";

const good = (i: number): Receipt => ({
  flowId: `f${i}`,
  status: "payment-safe",
  attributionVerified: true,
  verifiedOnChain: true,
  txHash: `0x${i}`,
});

/** A fake world: each runOne call appends whatever receipts `script[n-1]` says. */
function world(script: { code?: number; add?: Receipt[] }[], over: Partial<BatchDeps> = {}) {
  const receipts: Receipt[] = [];
  const calls = { run: [] as [number, boolean][], push: 0, sleep: 0 };
  const deps: BatchDeps = {
    count: script.length,
    pushEvery: 0,
    pauseMs: 1,
    runOne: async (n, identityConfirmed) => {
      calls.run.push([n, identityConfirmed]);
      const step = script[n - 1] ?? {};
      receipts.push(...(step.add ?? []));
      return step.code ?? 0;
    },
    readReceipts: () => receipts,
    push: async () => {
      calls.push++;
      return 0;
    },
    sleep: async () => {
      calls.sleep++;
    },
    stopRequested: () => false,
    log: () => {},
    ...over,
  };
  return { deps, calls, receipts };
}

describe("parseCount", () => {
  it("defaults to 5 and accepts 1..MAX_COUNT", () => {
    expect(parseCount(undefined)).toBe(5);
    expect(parseCount("19")).toBe(19);
    expect(parseCount(String(MAX_COUNT))).toBe(MAX_COUNT);
  });
  it("rejects anything else", () => {
    for (const bad of ["0", "-1", "26", "2.5", "abc", ""]) expect(() => parseCount(bad)).toThrow(/--count/);
  });
});

describe("isVerifiedPayment", () => {
  it("needs safe/finalized AND attribution AND on-chain", () => {
    expect(isVerifiedPayment(good(1))).toBe(true);
    expect(isVerifiedPayment({ ...good(1), status: "payment-finalized" })).toBe(true);
    expect(isVerifiedPayment({ ...good(1), status: "payment-included" })).toBe(false);
    expect(isVerifiedPayment({ ...good(1), status: "payment-failed" })).toBe(false);
    expect(isVerifiedPayment({ ...good(1), status: null })).toBe(false);
    expect(isVerifiedPayment({ ...good(1), attributionVerified: false })).toBe(false);
    expect(isVerifiedPayment({ ...good(1), attributionVerified: null })).toBe(false);
    expect(isVerifiedPayment({ ...good(1), verifiedOnChain: false })).toBe(false);
    expect(isVerifiedPayment({ status: "payment-safe", attributionVerified: true })).toBe(false);
    expect(isVerifiedPayment(undefined)).toBe(false);
  });
});

describe("runBatch", () => {
  it("runs every payment, asks the identity checks only on the first, pauses between, pushes once at the end", async () => {
    const w = world([{ add: [good(1)] }, { add: [good(2)] }, { add: [good(3)] }]);
    const r = await runBatch(w.deps);
    expect(r).toEqual({ done: 3, stoppedBecause: null });
    expect(w.calls.run).toEqual([
      [1, false],
      [2, true],
      [3, true],
    ]);
    expect(w.calls.sleep).toBe(2);
    expect(w.calls.push).toBe(1);
  });

  it("publishes proof every N verified payments, not after the last one twice", async () => {
    const w = world([{ add: [good(1)] }, { add: [good(2)] }, { add: [good(3)] }], { pushEvery: 2 });
    await runBatch(w.deps);
    expect(w.calls.push).toBe(2); // after payment 2, then at the end
  });

  it("stops at the first payment that is not safe, never retries, still publishes the receipt", async () => {
    const failed: Receipt = { ...good(2), status: "payment-failed" };
    const w = world([{ add: [good(1)] }, { add: [failed] }, { add: [good(3)] }]);
    const r = await runBatch(w.deps);
    expect(r.done).toBe(1);
    expect(r.stoppedBecause).toMatch(/payment 2 ended as "payment-failed"/);
    expect(r.stoppedBecause).toMatch(/replacement order/);
    expect(w.calls.run.length).toBe(2);
    expect(w.calls.push).toBe(1);
  });

  it("stops when a payment is still only payment-included", async () => {
    const w = world([{ add: [{ ...good(1), status: "payment-included" }] }, { add: [good(2)] }]);
    const r = await runBatch(w.deps);
    expect(r.done).toBe(0);
    expect(r.stoppedBecause).toMatch(/payment-included/);
    expect(w.calls.run.length).toBe(1);
  });

  it("stops on a non-zero exit with no receipt and publishes nothing", async () => {
    const w = world([{ code: 1 }, { add: [good(2)] }]);
    const r = await runBatch(w.deps);
    expect(r).toEqual({ done: 0, stoppedBecause: expect.stringMatching(/exit code 1/) });
    expect(w.calls.run.length).toBe(1);
    expect(w.calls.push).toBe(0);
  });

  it("stops when a clean exit left no receipt, and when two receipts appear", async () => {
    const none = await runBatch(world([{}]).deps);
    expect(none.stoppedBecause).toMatch(/left no receipt/);
    const two = await runBatch(world([{ add: [good(1), good(2)] }]).deps);
    expect(two.stoppedBecause).toMatch(/2 receipts/);
  });

  it("does not count a verified receipt when the process exited non-zero", async () => {
    const r = await runBatch(world([{ code: 1, add: [good(1)] }]).deps);
    expect(r.done).toBe(0);
    expect(r.stoppedBecause).toMatch(/exit code 1/);
  });

  it("starts nothing once the human asked to stop, and a failed push is only a warning", async () => {
    const w = world([{ add: [good(1)] }, { add: [good(2)] }], { stopRequested: () => true });
    expect(await runBatch(w.deps)).toEqual({ done: 0, stoppedBecause: "stopped by you" });
    expect(w.calls.run.length).toBe(0);

    const lines: string[] = [];
    const w2 = world([{ add: [good(1)] }], { push: async () => 1, log: (l) => lines.push(l) });
    expect((await runBatch(w2.deps)).done).toBe(1);
    expect(lines.join("\n")).toMatch(/run `pnpm proof:push` yourself/);
  });
});
