import { expect, it } from "vitest";
import { feeEvidenceAvailable } from "../src/fee-evidence";

it("rejects empty, text-only and nested upstream failure envelopes without guessing fee fields", () => {
  for (const bad of [
    null,
    {},
    [],
    { text: "upstream failure" },
    { error: { message: "unavailable" } },
    { success: false },
    { result: { error: "gateway error" } },
    { data: { result: { isError: true } } },
    { data: {} },
  ])
    expect(feeEvidenceAvailable(bad)).toBe(false);
  expect(feeEvidenceAvailable({ fee_usd: "0" })).toBe(true);
  expect(feeEvidenceAvailable({ result: { rate: "0.9997", fee: "0" } })).toBe(true);
});
