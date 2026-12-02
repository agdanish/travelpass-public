import { readFileSync } from "node:fs";
import { fromRoot } from "@travelpass/config";
import { expect, it } from "vitest";
import { args } from "../src/mcp/args";

it("fee estimation follows the recorded organizer schema and preserves the server-returned opaque payload", () => {
  const tools = JSON.parse(readFileSync(fromRoot("packages", "hsp", "fixtures", "live", "tools.json"), "utf8")) as {
    name: string;
    inputSchema: unknown;
  }[];
  const fee = tools.find((t) => t.name.endsWith("estimate_fee"));
  if (!fee) throw new Error("recorded fee schema missing");
  const input = {
    paymentRequestId: "returned-payment-id",
    merchantName: "TravelPass",
    paymentPayload: { x402Version: 2, payload: { signature: "" }, opaqueServerValue: "untouched" },
  };
  const before = JSON.stringify(input.paymentPayload);
  const actual = args.estimateFee({ estimate_fee: fee.inputSchema }, input);
  expect(Object.keys(actual).sort()).toEqual(["merchant_name", "payment_payload", "payment_request_id"]);
  expect(actual.merchant_name).toBe("TravelPass");
  expect(actual.payment_request_id).toBe(input.paymentRequestId);
  expect(Buffer.from(actual.payment_payload as string, "base64").toString("utf8")).toBe(before);
  expect(JSON.stringify(input.paymentPayload)).toBe(before);
});
