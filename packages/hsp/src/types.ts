import type { Eip712Payload } from "@travelpass/core";
import type { Address, Hex } from "viem";

/** Normalized HSP shapes (SDD §7.5). Raw field names live only in mcp/args.ts and mcp/normalize.ts. */
export type HspNetwork = {
  network: string;
  chainId: number;
  coin?: string;
  contractAddress?: Address;
  gasFeeAdvanced?: boolean;
};

export type HspToken = {
  chainId: number;
  address: Address;
  symbol: string;
  decimals: number;
  protocol: "eip3009" | "permit2";
};

export type ChainConfig = { networks: HspNetwork[]; tokens: HspToken[]; raw: unknown };

export type CartInput = {
  contentsId: string;
  paymentRequestId: string;
  cartExpiry: Date;
  items: { label: string; usd: string }[];
  totalUsd: string;
  network: HspNetwork;
  token: HspToken;
};

export type CreatedOrder = { flowId: string; paymentRequestId: string; paymentUrl: string; raw: unknown };

export type HspOrder = {
  flowId: string;
  paymentRequestId: string;
  merchantName: string;
  payTo: Address;
  totalUsd: string;
  items: { label: string; usd: string }[];
  networks: { network: string; chainId: number; tokenAddress?: Address; coin?: string }[];
  gasFeeAdvanced: Record<number, boolean>;
  cartExpiry?: Date;
  /** Each method_data item's `data`, passed through unchanged (for x402.payment.required on A2A). */
  methodData: unknown[];
  raw: unknown;
};

export type PreparedPayment = {
  eip712: Eip712Payload;
  cartHash: string;
  tokenTotalRaw: string;
  quoteExpiresAt: Date;
  payTo: Address;
  payer: Address;
  paymentRequestId: string;
  /** Opaque - passed back to finalize_payment unchanged. */
  paymentPayload: unknown;
  /** Opaque - passed back to finalize_payment unchanged. */
  paymentMandateContents: unknown;
  raw: unknown;
};

export type HspPaymentStatus = {
  status: string;
  attributionVerified: boolean | null;
  txHash: Hex | null;
  network: string | null;
  toPayAddress: Address | null;
  payerAddress: Address | null;
  statusReason: string | null;
  raw: unknown;
};

export interface HspClient {
  readonly mode: "mock" | "mcp";
  health(): Promise<{ ok: boolean; detail?: string }>;
  listTools(): Promise<{ name: string; inputSchema: unknown }[]>;
  getChainConfig(): Promise<ChainConfig>;
  createOrder(i: { merchantName: string; payTo: Address; cart: CartInput }): Promise<CreatedOrder>;
  getOrder(flowId: string): Promise<HspOrder>;
  estimateFee(i: { paymentRequestId: string; merchantName: string; paymentPayload: unknown }): Promise<unknown>;
  preparePayment(i: { flowId: string; payer: Address; protocol: "eip3009" | "permit2" }): Promise<PreparedPayment>;
  finalizePayment(i: {
    signature: Hex;
    paymentPayload: unknown;
    paymentMandateContents: unknown;
    cartHash: string;
  }): Promise<{ paymentMandateJson: unknown; raw: unknown }>;
  submitPayment(i: { paymentMandateJson: unknown }): Promise<{ status: string; raw: unknown }>;
  queryPayment(i: {
    flowId?: string;
    paymentRequestId?: string;
    expectedMerchantName: string;
  }): Promise<HspPaymentStatus>;
  close?(): Promise<void>;
}

/** An HSP tool error (e.g. 30043 quote expired, 10003 not found / timeout, 30001 invalid). */
export class HspError extends Error {
  override name = "HspError";
  constructor(
    readonly code: string,
    message: string,
    readonly tool?: string,
    readonly raw?: unknown,
  ) {
    super(`HSP ${code}: ${message}`);
  }
}

/** Raised when the endpoint is unreachable/blocked - callers must stop, not retry (rule C7). */
export class HspUnavailableError extends Error {
  override name = "HspUnavailableError";
}

export const HSP_TOOLS = [
  "get_chain_config",
  "create_order",
  "get_order",
  "estimate_fee",
  "prepare_payment",
  "finalize_payment",
  "submit_payment",
  "query_payment",
] as const;
export type HspToolName = (typeof HSP_TOOLS)[number];

/** Low-level transport: raw tool calls (mock server in-process, or MCP over Streamable HTTP). */
export interface HspTransport {
  readonly mode: "mock" | "mcp";
  health(): Promise<{ ok: boolean; detail?: string }>;
  listTools(): Promise<{ name: string; inputSchema: unknown }[]>;
  call(tool: string, args: Record<string, unknown>): Promise<unknown>;
  close?(): Promise<void>;
}

export type HspCallRecord = {
  tool: HspToolName;
  args: unknown;
  result?: unknown;
  error?: { code: string; message: string };
  startedAt: string;
  ms: number;
};
