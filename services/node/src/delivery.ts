import { canonicalHash } from "@travelpass/core";
import type { Hex } from "viem";

type DeliveryTerms = { sku: string; paymentRequestId: string; payerFlowId: string };
type Delivery = DeliveryTerms & { version: 1; artifactId: string; contentHash: Hex; content: unknown };

/** Fictional content is committed before payment; the hash does not authenticate the vendor. */
export function createDelivery(terms: DeliveryTerms, content: unknown): Delivery {
  return { version: 1, artifactId: `fictional:${terms.sku}`, ...terms, contentHash: canonicalHash(content), content };
}

/** Buyer-side validation against the separately retained order commitment, not the delivered claim alone. */
export function verifyDelivery(input: unknown, expected: DeliveryTerms & { contentHash: Hex }) {
  if (!input || typeof input !== "object") throw new Error("Missing delivery artifact");
  if (
    !expected ||
    typeof expected.sku !== "string" ||
    !expected.sku ||
    typeof expected.paymentRequestId !== "string" ||
    !expected.paymentRequestId ||
    typeof expected.payerFlowId !== "string" ||
    !expected.payerFlowId ||
    typeof expected.contentHash !== "string" ||
    !/^0x[0-9a-f]{64}$/i.test(expected.contentHash)
  )
    throw new Error("Invalid separately supplied purchase commitment");
  const delivery = input as Delivery;
  if (
    delivery.version !== 1 ||
    delivery.artifactId !== `fictional:${expected.sku}` ||
    delivery.sku !== expected.sku ||
    delivery.paymentRequestId !== expected.paymentRequestId ||
    delivery.payerFlowId !== expected.payerFlowId ||
    delivery.contentHash !== expected.contentHash ||
    canonicalHash(delivery.content) !== expected.contentHash
  )
    throw new Error("Delivery does not match the purchase commitment");
  return { status: "integrity-verified" as const, artifactId: delivery.artifactId, ...expected };
}
