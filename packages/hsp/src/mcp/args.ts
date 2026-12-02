import type { Address, Hex } from "viem";
import type { CartInput, HspClient, HspToolName } from "../types";

/**
 * The ONLY place that knows HSP's raw INPUT field names (SDD §7.5). Names follow the official guide;
 * where the guide does not fix a name, the live input schema decides: `pick()` chooses among candidate
 * property names that the live schema actually declares and refuses to guess otherwise.
 */
export type ToolSchemas = Partial<Record<HspToolName, unknown>>;

function properties(schema: unknown): string[] | null {
  const p = (schema as { properties?: Record<string, unknown> } | undefined)?.properties;
  return p && typeof p === "object" ? Object.keys(p) : null;
}

export class SchemaMismatchError extends Error {
  override name = "SchemaMismatchError";
}

/** Choose the first candidate the live schema declares; without a schema (mock) use the guide's name. */
function pick(schemas: ToolSchemas, tool: HspToolName, candidates: string[]): string {
  const props = properties(schemas[tool]);
  if (!props) return candidates[0] as string;
  const hit = candidates.find((c) => props.includes(c));
  if (!hit) {
    throw new SchemaMismatchError(
      `${tool}: none of [${candidates.join(", ")}] in live schema [${props.join(", ")}] - update packages/hsp/src/mcp/args.ts`,
    );
  }
  return hit;
}

export function cartMandateArg(c: CartInput): Record<string, unknown> {
  const usd = (value: string) => ({ currency: "USD", value });
  return {
    contents: {
      id: c.contentsId,
      cart_expiry: c.cartExpiry.toISOString().replace(/\.\d{3}Z$/, "Z"),
      payment_request: {
        method_data: [
          {
            supported_methods: "https://www.x402.org/",
            data: {
              x402Version: 2,
              network: c.network.network,
              chain_id: c.network.chainId,
              contract_address: c.network.contractAddress ?? c.token.address,
              coin: c.network.coin ?? c.token.symbol,
            },
          },
        ],
        details: {
          id: c.paymentRequestId,
          display_items: c.items.map((i) => ({ label: i.label, amount: usd(i.usd) })),
          total: { label: "Total", amount: usd(c.totalUsd) },
        },
      },
    },
  };
}

export const args = {
  createOrder: (s: ToolSchemas, i: { merchantName: string; payTo: Address; cart: CartInput }) => ({
    [pick(s, "create_order", ["merchant_name"])]: i.merchantName,
    [pick(s, "create_order", ["pay_to"])]: i.payTo,
    [pick(s, "create_order", ["cart_mandate"])]: cartMandateArg(i.cart),
  }),
  getOrder: (s: ToolSchemas, flowId: string) => ({ [pick(s, "get_order", ["flow_id"])]: flowId }),
  estimateFee: (s: ToolSchemas, i: Parameters<HspClient["estimateFee"]>[0]) => {
    if (
      !i.paymentRequestId ||
      !i.merchantName ||
      !i.paymentPayload ||
      (typeof i.paymentPayload !== "string" &&
        (typeof i.paymentPayload !== "object" || Array.isArray(i.paymentPayload)))
    )
      throw new SchemaMismatchError(
        "estimate_fee requires returned payment_request_id, confirmed merchant name and server-returned payment payload",
      );
    // The recorded organizer schema requires standard base64. Serialize the EXISTING returned
    // object unchanged; never construct an x402 object or modify any payment field.
    const payload =
      typeof i.paymentPayload === "string"
        ? i.paymentPayload
        : Buffer.from(JSON.stringify(i.paymentPayload), "utf8").toString("base64");
    return {
      [pick(s, "estimate_fee", ["payment_request_id"])]: i.paymentRequestId,
      [pick(s, "estimate_fee", ["payment_payload"])]: payload,
      [pick(s, "estimate_fee", ["merchant_name"])]: i.merchantName,
    };
  },
  preparePayment: (s: ToolSchemas, i: { flowId: string; payer: Address; protocol: string }) => ({
    [pick(s, "prepare_payment", ["flow_id"])]: i.flowId,
    [pick(s, "prepare_payment", ["payer", "payer_address", "from"])]: i.payer,
    [pick(s, "prepare_payment", ["protocol", "payment_protocol"])]: i.protocol,
  }),
  finalizePayment: (
    s: ToolSchemas,
    i: { signature: Hex; paymentPayload: unknown; paymentMandateContents: unknown; cartHash: string },
  ) => ({
    [pick(s, "finalize_payment", ["signature"])]: i.signature,
    [pick(s, "finalize_payment", ["payment_payload"])]: i.paymentPayload,
    [pick(s, "finalize_payment", ["payment_mandate_contents"])]: i.paymentMandateContents,
    [pick(s, "finalize_payment", ["cart_hash"])]: i.cartHash,
  }),
  submitPayment: (s: ToolSchemas, i: { paymentMandateJson: unknown }) => ({
    [pick(s, "submit_payment", ["payment_mandate_json"])]: i.paymentMandateJson,
  }),
  queryPayment: (s: ToolSchemas, i: { flowId?: string; paymentRequestId?: string; expectedMerchantName: string }) => {
    const out: Record<string, unknown> = {
      [pick(s, "query_payment", ["expected_merchant_name"])]: i.expectedMerchantName,
    };
    if (i.flowId) out[pick(s, "query_payment", ["flow_id"])] = i.flowId;
    else if (i.paymentRequestId) out[pick(s, "query_payment", ["payment_request_id"])] = i.paymentRequestId;
    else throw new Error("query_payment needs flow_id or payment_request_id");
    return out;
  },
};
