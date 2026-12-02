/// <reference path="../../apps/web/src/vite-env.d.ts" />
import { canonicalHash } from "@travelpass/core";
import { afterEach, expect, it, vi } from "vitest";
import { verifyLive } from "../../apps/web/src/pages/verify/logic";

afterEach(() => vi.unstubAllGlobals());
function fixture(settledRaw: string, quotedRaw: string | undefined) {
  const recordId = canonicalHash("fee-verifier-record");
  const tx = canonicalHash("fee-verifier-settlement");
  const flow = {
    id: "flow_fee_test",
    scenario: "S1",
    state: "DONE",
    data: { recordId, prepared: quotedRaw ? { tokenTotalRaw: quotedRaw } : undefined, verification: { ok: true } },
  };
  const responses: Record<string, unknown> = {
    "/api/records": [
      {
        recordId,
        status: "Settled",
        amountUsd6: "500000",
        tokenTotalRaw: settledRaw,
        settlementTxHash: tx,
        txs: [{ kind: "attest", hash: canonicalHash("attest"), url: null }],
      },
    ],
    "/api/flows": [flow],
    "/api/flows/flow_fee_test": flow,
    "/api/proof": { payments: [] },
    "/api/world": { mode: "sandbox", settlement: { token: { decimals: 6 } } },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (input: string) =>
        new Response(JSON.stringify(responses[String(input)]), { headers: { "content-type": "application/json" } }),
    ),
  );
}
it("a genuine fee-inclusive debit matches its quoted raw total, not nominal USD price", async () => {
  fixture("500150", "500150");
  const result = await verifyLive("flow_fee_test");
  expect(result.outcome).toBe("verified");
  expect(result.checks.find((c) => c.key === "amount")?.ok).toBe(true);
});
it("a different settled raw total fails even when nominal order amount is unchanged", async () => {
  fixture("500151", "500150");
  const result = await verifyLive("flow_fee_test");
  expect(result.outcome).toBe("mismatch");
  expect(result.checks.find((c) => c.key === "amount")?.ok).toBe(false);
});
it("missing authorized debit is unavailable evidence, not a verified amount", async () => {
  fixture("500150", undefined);
  const result = await verifyLive("flow_fee_test");
  expect(result.outcome).toBe("open");
  expect(result.checks.find((c) => c.key === "amount")?.ok).toBe(false);
});
