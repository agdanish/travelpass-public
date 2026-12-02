import type { FlowData } from "@travelpass/node";
import { afterAll, beforeAll, expect, it } from "vitest";
import { freeLocalPort, startSandbox } from "./harness";

/**
 * Regression for the benchmark finding (28 Nov): three CONCURRENT sub-limit payments to one payee previously all
 * settled, because each clearance read the payment history before any recorded its own. Clearance is now serialized
 * per payer-payee pair, so concurrency gives the same result as the sequential STRUCTURING rule.
 */
let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(await freeLocalPort());
}, 120_000);
afterAll(async () => {
  await sb?.stop();
});

it("three concurrent S1 payments to one payee: exactly one is refused as STRUCTURING", async () => {
  const ids = [0, 1, 2].map(() => sb.services.runner.start("S1").flowId);
  await Promise.all(ids.map((id) => sb.services.runner.done(id)));
  const flows = ids.map((id) => sb.rt.store.getFlow(id)!);
  const states = flows.map((f) => `${f.state}${f.reason ? `:${f.reason}` : ""}`).sort();
  expect(states, JSON.stringify(flows.map((f) => (f.data as FlowData).error ?? f.reason))).toEqual([
    "DONE",
    "DONE",
    "REFUSED:STRUCTURING",
  ]);
}, 240_000);
