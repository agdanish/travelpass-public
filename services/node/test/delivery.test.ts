import { describe, expect, it } from "vitest";
import { createDelivery, verifyDelivery } from "../src/delivery";

const terms = { sku: "synthetic-dataset", paymentRequestId: "request-1", payerFlowId: "flow-1" };
const content = { title: "FICTIONAL SAMPLE", rows: [{ value: 1 }] };

describe("fictional artifact delivery", () => {
  it("validates received content against the prepayment commitment and creates a buyer receipt", () => {
    const delivery = createDelivery(terms, content);
    const receipt = verifyDelivery(delivery, { ...terms, contentHash: delivery.contentHash });
    expect(receipt).toMatchObject({ status: "integrity-verified", ...terms, contentHash: delivery.contentHash });
  });
  it("rejects modified content, substituted intent, and a replaced commitment", () => {
    const delivery = createDelivery(terms, content);
    const expected = { ...terms, contentHash: delivery.contentHash };
    expect(() => verifyDelivery({ ...delivery, content: { ...content, rows: [] } }, expected)).toThrow();
    expect(() => verifyDelivery({ ...delivery, paymentRequestId: "other" }, expected)).toThrow();
    const replacement = createDelivery(terms, { title: "different" });
    expect(() => verifyDelivery(replacement, expected)).toThrow();
    expect(() => verifyDelivery(undefined, expected)).toThrow();
    expect(() => verifyDelivery(delivery, { ...expected, contentHash: "invalid" as `0x${string}` })).toThrow();
    expect(() => verifyDelivery(delivery, { ...expected, payerFlowId: "" })).toThrow();
  });
});
