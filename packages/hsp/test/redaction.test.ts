import { expect, it } from "vitest";
import { publicHspRecord } from "../src/redaction";
import type { HspCallRecord } from "../src/types";

it("public recording omits reusable authorizations without changing the actual gateway objects", () => {
  const record = {
    tool: "finalize_payment",
    args: { signature: "sensitive-wallet-signature", payment_payload: { payload: { signature: "nested-signature" } } },
    result: { payment_mandate_json: "opaque-finalized-mandate-with-jwt" },
    startedAt: new Date().toISOString(),
    ms: 1,
  } as HspCallRecord;
  const before = JSON.stringify(record);
  const copy = publicHspRecord(record);
  const text = JSON.stringify(copy);
  for (const sensitive of ["sensitive-wallet-signature", "nested-signature", "opaque-finalized-mandate-with-jwt"])
    expect(text).not.toContain(sensitive);
  expect(JSON.stringify(record)).toBe(before);
  expect(copy.redaction.fields).toHaveLength(3);
  expect(copy.redaction.sourceJsonHash).toMatch(/^0x[0-9a-f]{64}$/);
});
