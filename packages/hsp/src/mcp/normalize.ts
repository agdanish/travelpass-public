import { normalizeChainId } from "@travelpass/core";
import { type Address, getAddress, type Hex, isAddress } from "viem";
import { z } from "zod";
import type { ChainConfig, CreatedOrder, HspOrder, HspPaymentStatus, HspToken, PreparedPayment } from "../types";

/**
 * The ONLY place that knows HSP's raw OUTPUT field names (SDD §7.5). Permissive (passthrough) parsing;
 * known quirks handled here: flat or nested chain config with duplicate rows, hex chainId, results
 * wrapped in `data`/`result`, timestamps as ISO strings or unix seconds/ms.
 */

export class NormalizeError extends Error {
  override name = "NormalizeError";
}

const unwrap = (raw: unknown): Record<string, unknown> => {
  let v = raw;
  for (let i = 0; i < 3; i++) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      const inner = o.data ?? o.result;
      if (inner && typeof inner === "object" && !Array.isArray(inner) && Object.keys(o).length <= 3) {
        v = inner;
        continue;
      }
      return o;
    }
    break;
  }
  if (!v || typeof v !== "object") throw new NormalizeError(`expected an object, got ${JSON.stringify(raw)}`);
  return v as Record<string, unknown>;
};

const str = (v: unknown): string | undefined =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;
const addr = (v: unknown): Address | undefined => (typeof v === "string" && isAddress(v) ? getAddress(v) : undefined);
const reqStr = (o: Record<string, unknown>, k: string): string => {
  const v = str(o[k]);
  if (v === undefined || v === "") throw new NormalizeError(`missing "${k}"`);
  return v;
};
const reqAddr = (o: Record<string, unknown>, k: string): Address => {
  const v = addr(o[k]);
  if (!v) throw new NormalizeError(`missing or invalid address "${k}"`);
  return v;
};

export function parseTimestamp(v: unknown): Date {
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v < 1e12 ? v * 1000 : v);
  if (typeof v === "string") {
    if (/^\d+$/.test(v)) return parseTimestamp(Number(v));
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return new Date(t);
  }
  throw new NormalizeError(`invalid timestamp ${JSON.stringify(v)}`);
}

const protocolOf = (v: unknown): "eip3009" | "permit2" | undefined => {
  const s = String(v ?? "").toLowerCase();
  return s === "eip3009" || s === "eip-3009" ? "eip3009" : s === "permit2" ? "permit2" : undefined;
};

export function normalizeChainConfig(raw: unknown): ChainConfig {
  const o = unwrap(raw);
  const netRows = (Array.isArray(o.networks) ? o.networks : Array.isArray(o.chains) ? o.chains : []) as Record<
    string,
    unknown
  >[];
  const tokenRows: Record<string, unknown>[] = Array.isArray(o.tokens)
    ? [...(o.tokens as Record<string, unknown>[])]
    : [];
  for (const n of netRows) {
    if (Array.isArray(n.tokens)) {
      for (const t of n.tokens as Record<string, unknown>[]) tokenRows.push({ chain_id: n.chain_id, ...t });
    }
  }
  const networks = new Map<number, ChainConfig["networks"][number]>();
  for (const n of netRows) {
    let chainId: number;
    try {
      chainId = normalizeChainId(n.chain_id ?? n.chainId);
    } catch {
      continue;
    }
    if (networks.has(chainId)) continue;
    const gfa = n.gas_fee_advanced;
    networks.set(chainId, {
      network: str(n.network) ?? str(n.name) ?? `eip155:${chainId}`,
      chainId,
      ...(str(n.coin) ? { coin: str(n.coin) } : {}),
      ...(addr(n.contract_address) ? { contractAddress: addr(n.contract_address) } : {}),
      ...(typeof gfa === "boolean" ? { gasFeeAdvanced: gfa } : {}),
    });
  }
  const tokens = new Map<string, HspToken>();
  for (const t of tokenRows) {
    const address = addr(t.address) ?? addr(t.contract_address) ?? addr(t.token_address);
    const protocol = protocolOf(t.payment_protocol ?? t.protocol);
    let chainId: number;
    try {
      chainId = normalizeChainId(t.chain_id ?? t.chainId);
    } catch {
      continue;
    }
    const decimals = Number(t.decimals);
    if (!address || !protocol || !Number.isInteger(decimals)) continue;
    const key = `${chainId}:${address.toLowerCase()}`;
    if (!tokens.has(key)) {
      tokens.set(key, { chainId, address, symbol: str(t.symbol) ?? str(t.coin) ?? "?", decimals, protocol });
    }
  }
  return { networks: [...networks.values()], tokens: [...tokens.values()], raw };
}

export function normalizeCreatedOrder(raw: unknown): CreatedOrder {
  const o = unwrap(raw);
  return {
    flowId: reqStr(o, "flow_id"),
    paymentRequestId: reqStr(o, "payment_request_id"),
    paymentUrl: str(o.payment_url) ?? "",
    raw,
  };
}

const usdValue = (amount: unknown): string | undefined => {
  const a = amount as { value?: unknown; currency?: unknown } | undefined;
  return a && String(a.currency ?? "USD").toUpperCase() === "USD" ? str(a.value) : undefined;
};

/** `fallbackFlowId` is the id we asked for: live get_order does not echo `flow_id` back (seen 2026-11-25). */
export function normalizeOrder(raw: unknown, fallbackFlowId?: string): HspOrder {
  const o = unwrap(raw);
  const cart = ((o.cart_mandate ?? o.cartmandate ?? o.cart) as Record<string, unknown> | undefined) ?? {};
  const contents = (cart.contents as Record<string, unknown> | undefined) ?? {};
  const pr = (contents.payment_request as Record<string, unknown> | undefined) ?? {};
  const details = (pr.details as Record<string, unknown> | undefined) ?? {};
  const total = usdValue((details.total as Record<string, unknown> | undefined)?.amount);
  const items = ((details.display_items as Record<string, unknown>[] | undefined) ?? []).map((i) => ({
    label: str(i.label) ?? "",
    usd: usdValue(i.amount) ?? "",
  }));
  const methods = (pr.method_data as Record<string, unknown>[] | undefined) ?? [];
  const networks = methods.flatMap((m) => {
    const d = (m.data as Record<string, unknown> | undefined) ?? {};
    try {
      const chainId = normalizeChainId(d.chain_id);
      const tokenAddress = addr(d.contract_address);
      return [
        {
          network: str(d.network) ?? "",
          chainId,
          ...(tokenAddress ? { tokenAddress } : {}),
          ...(str(d.coin) ? { coin: str(d.coin) } : {}),
        },
      ];
    } catch {
      return [];
    }
  });
  const gasFeeAdvanced: Record<number, boolean> = {};
  for (const g of (o.gas_fee_configs as Record<string, unknown>[] | undefined) ?? []) {
    try {
      // live rows carry `network` only; resolve the chain id through the cart's method data
      const chainId =
        g.chain_id !== undefined
          ? normalizeChainId(g.chain_id)
          : networks.find((n) => n.network === g.network)?.chainId;
      if (chainId !== undefined && typeof g.gas_fee_advanced === "boolean")
        gasFeeAdvanced[chainId] = g.gas_fee_advanced;
    } catch {
      /* skip malformed row */
    }
  }
  // live get_order has no top-level pay_to: it lives in method_data[].data (cart) and in top-level method_data[]
  const topMethods = (Array.isArray(o.method_data) ? o.method_data : []) as Record<string, unknown>[];
  const payToRaw =
    o.pay_to ??
    methods.map((m) => (m.data as Record<string, unknown> | undefined)?.pay_to).find((v) => addr(v)) ??
    topMethods.map((m) => m.pay_to).find((v) => addr(v));
  if (typeof o.gas_fee_advanced === "boolean")
    for (const n of networks) gasFeeAdvanced[n.chainId] ??= o.gas_fee_advanced;
  if (!total) throw new NormalizeError("order has no USD total");
  return {
    flowId: str(o.flow_id) || fallbackFlowId || reqStr(o, "flow_id"),
    paymentRequestId: str(o.payment_request_id) ?? str(details.id) ?? "",
    merchantName: str(o.merchant_name) ?? "",
    payTo: reqAddr({ pay_to: payToRaw }, "pay_to"),
    totalUsd: total,
    items,
    networks,
    gasFeeAdvanced,
    methodData: methods.map((m) => m.data),
    ...(contents.cart_expiry ? { cartExpiry: parseTimestamp(contents.cart_expiry) } : {}),
    raw,
  };
}

const Eip712Schema = z
  .object({
    domain: z.record(z.string(), z.unknown()),
    types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
    primaryType: z.string(),
    message: z.record(z.string(), z.unknown()),
  })
  .passthrough();

export function normalizePrepared(raw: unknown): PreparedPayment {
  const o = unwrap(raw);
  const eip712Raw = typeof o.eip712 === "string" ? JSON.parse(o.eip712) : o.eip712;
  const parsed = Eip712Schema.safeParse(eip712Raw);
  if (!parsed.success) throw new NormalizeError("prepare_payment: eip712 missing or malformed");
  const total = str(o.token_total_raw);
  if (!total || !/^\d+$/.test(total)) throw new NormalizeError("prepare_payment: token_total_raw missing");
  if (o.payment_payload === undefined || o.payment_mandate_contents === undefined) {
    throw new NormalizeError("prepare_payment: payment_payload / payment_mandate_contents missing");
  }
  return {
    eip712: parsed.data as PreparedPayment["eip712"],
    cartHash: reqStr(o, "cart_hash"),
    tokenTotalRaw: total,
    quoteExpiresAt: parseTimestamp(o.quote_expires_at),
    payTo: reqAddr(o, "pay_to"),
    payer: reqAddr(o, "payer"),
    paymentRequestId: reqStr(o, "payment_request_id"),
    paymentPayload: o.payment_payload,
    paymentMandateContents: o.payment_mandate_contents,
    raw,
  };
}

export function normalizeFinalized(raw: unknown): { paymentMandateJson: unknown; raw: unknown } {
  const o = unwrap(raw);
  if (o.payment_mandate_json === undefined) throw new NormalizeError("finalize_payment: payment_mandate_json missing");
  return { paymentMandateJson: o.payment_mandate_json, raw };
}

export function normalizeSubmitted(raw: unknown): { status: string; raw: unknown } {
  const o = unwrap(raw);
  return { status: str(o.status) ?? "unknown", raw };
}

export function normalizePaymentStatus(raw: unknown): HspPaymentStatus {
  const o = unwrap(raw);
  const p = ((o.payment as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
  const tx = str(p.tx_signature);
  return {
    status: str(o.status) ?? str(p.status) ?? "unknown",
    attributionVerified: typeof o.attribution_verified === "boolean" ? o.attribution_verified : null,
    txHash: tx && /^0x[0-9a-fA-F]{64}$/.test(tx) ? (tx as Hex) : null,
    network: str(p.network) ?? null,
    toPayAddress: addr(p.to_pay_address) ?? null,
    payerAddress: addr(p.payer_address) ?? null,
    statusReason: str(p.status_reason) ?? null,
    raw,
  };
}
