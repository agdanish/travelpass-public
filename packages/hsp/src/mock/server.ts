import { createHash, randomBytes } from "node:crypto";
import { mockUsdcAbi, revertName, TokenReader, type Wallet } from "@travelpass/chain";
import { canonicalize, normalizeChainId, parseUsd, sameAddress } from "@travelpass/core";
import {
  type Address,
  bytesToHex,
  getAddress,
  type Hex,
  isAddress,
  keccak256,
  type PublicClient,
  recoverTypedDataAddress,
} from "viem";
import { HSP_TOOLS, HspError, type HspTransport } from "../types";

/**
 * Guide-faithful mock of the HSP Agentic Payment MCP tools (SDD §7.2–§7.4): same tool names, inputs
 * and raw outputs; quote lock + 30043; gas_fee_advanced; usd_amount_rate; status progression with
 * `included` before `safe` and no `finalized` by default; attribution true even when unpaid; 10003 /
 * 30001 quirks; hex `domain.chainId`; duplicated chain-config rows. On submit it really settles
 * through a Settler (EIP-3009 transferWithAuthorization on anvil), so signing + verification run for real.
 */
export type Settler = {
  readonly chainId: number;
  readonly network: string;
  readonly token: { address: Address; symbol: string; decimals: number; name: string; version: string };
  readonly simulated: boolean;
  settle(a: {
    from: Address;
    to: Address;
    value: bigint;
    validAfter: bigint;
    validBefore: bigint;
    nonce: Hex;
    signature: Hex;
  }): Promise<{ txHash: Hex; success: boolean; reason?: string }>;
};

export type MockHspOptions = {
  settler: Settler;
  now?: () => number;
  usdAmountRate?: string;
  gasFeeAdvanced?: boolean;
  feeUsd?: string;
  quoteTtlMs?: number;
  validitySeconds?: number;
  progression?: { verifiedMs: number; processingMs: number; includedMs: number; safeMs: number; finalizedMs?: number };
  invalidAfterMs?: number;
  quirks?: { hexChainId?: boolean; duplicateRows?: boolean };
  baseUrl?: string;
};

type Order = {
  flowId: string;
  paymentRequestId: string;
  merchantName: string;
  payTo: Address;
  cartMandate: Record<string, unknown>;
  totalUsd6: bigint;
  totalUsd: string;
  cartExpiry: number;
};
type Quote = {
  flowId: string;
  payer: Address;
  typed: {
    domain: Record<string, unknown>;
    types: Record<string, { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, string>;
  };
  total: bigint;
  expiresAt: number;
  cartHash: string;
  paymentPayload: Record<string, unknown>;
  paymentMandateContents: Record<string, unknown>;
};
type Payment = {
  flowId: string;
  quote: Quote;
  submittedAt: number;
  minedAt?: number;
  txHash?: Hex;
  success?: boolean;
  reason?: string;
  settling: Promise<void>;
};

const X402 = "https://www.x402.org/";
const rand = (n: number) => randomBytes(n).toString("hex");
const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex"); // 64 hex chars (guide)
const deepClone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const asObj = (v: unknown, what: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new HspError("40000", `${what} must be an object`);
  return v as Record<string, unknown>;
};

export const MOCK_TOOL_SCHEMAS: Record<string, unknown> = {
  get_chain_config: { type: "object", properties: {} },
  create_order: {
    type: "object",
    properties: { merchant_name: { type: "string" }, pay_to: { type: "string" }, cart_mandate: { type: "object" } },
    required: ["merchant_name", "pay_to", "cart_mandate"],
  },
  get_order: { type: "object", properties: { flow_id: { type: "string" } }, required: ["flow_id"] },
  estimate_fee: {
    type: "object",
    properties: {
      payment_request_id: { type: "string" },
      payment_payload: { type: "string" },
      merchant_name: { type: "string" },
    },
    required: ["payment_request_id", "payment_payload", "merchant_name"],
    additionalProperties: false,
  },
  prepare_payment: {
    type: "object",
    properties: { flow_id: { type: "string" }, payer: { type: "string" }, protocol: { type: "string" } },
    required: ["flow_id", "payer", "protocol"],
  },
  finalize_payment: {
    type: "object",
    properties: {
      signature: { type: "string" },
      payment_payload: { type: "object" },
      payment_mandate_contents: { type: "object" },
      cart_hash: { type: "string" },
    },
    required: ["signature", "payment_payload", "payment_mandate_contents", "cart_hash"],
  },
  submit_payment: {
    type: "object",
    properties: { payment_mandate_json: { type: "string" } },
    required: ["payment_mandate_json"],
  },
  query_payment: {
    type: "object",
    properties: {
      flow_id: { type: "string" },
      payment_request_id: { type: "string" },
      expected_merchant_name: { type: "string" },
    },
    required: ["expected_merchant_name"],
  },
};

export class MockHspServer {
  private orders = new Map<string, Order>();
  private quotes = new Map<string, Quote>();
  private finalized = new Map<string, { json: string; quote: Quote }>();
  private payments = new Map<string, Payment>();
  private stallAt: string | null = null;
  readonly opts: Required<Omit<MockHspOptions, "invalidAfterMs" | "progression">> & {
    invalidAfterMs?: number;
    progression: NonNullable<MockHspOptions["progression"]>;
  };

  constructor(o: MockHspOptions) {
    this.opts = {
      settler: o.settler,
      now: o.now ?? Date.now,
      usdAmountRate: o.usdAmountRate ?? "0.9997",
      gasFeeAdvanced: o.gasFeeAdvanced ?? false,
      feeUsd: o.feeUsd ?? "0.0015",
      quoteTtlMs: o.quoteTtlMs ?? 300_000,
      validitySeconds: o.validitySeconds ?? 3_600,
      progression: o.progression ?? { verifiedMs: 1_000, processingMs: 2_000, includedMs: 3_000, safeMs: 6_000 },
      quirks: { hexChainId: true, duplicateRows: true, ...o.quirks },
      baseUrl: o.baseUrl ?? "https://mock-hsp.travelpass.local",
      ...(o.invalidAfterMs !== undefined ? { invalidAfterMs: o.invalidAfterMs } : {}),
    };
  }

  /** Test/sandbox control: hold the progression at a status (e.g. "payment-included" for the 10-min rule). */
  setStall(status: string | null) {
    this.stallAt = status;
  }

  async whenSettled(flowId: string): Promise<void> {
    await this.payments.get(flowId)?.settling;
  }

  private now() {
    return this.opts.now();
  }

  async handle(tool: string, args: Record<string, unknown>): Promise<unknown> {
    switch (tool) {
      case "get_chain_config":
        return this.getChainConfig();
      case "create_order":
        return this.createOrder(args);
      case "get_order":
        return this.getOrder(args);
      case "estimate_fee":
        return this.estimateFee(args);
      case "prepare_payment":
        return this.preparePayment(args);
      case "finalize_payment":
        return this.finalizePayment(args);
      case "submit_payment":
        return this.submitPayment(args);
      case "query_payment":
        return this.queryPayment(args);
      default:
        throw new HspError("40400", `unknown tool ${tool}`);
    }
  }

  private network() {
    const s = this.opts.settler;
    return { network: s.network, chain_id: s.chainId, coin: s.token.symbol, contract_address: s.token.address };
  }

  getChainConfig() {
    const s = this.opts.settler;
    const token = {
      chain_id: s.chainId,
      address: s.token.address,
      symbol: s.token.symbol,
      decimals: s.token.decimals,
      payment_protocol: "eip3009",
    };
    return {
      networks: this.opts.quirks.duplicateRows ? [this.network(), this.network()] : [this.network()],
      tokens: this.opts.quirks.duplicateRows ? [token, { ...token }] : [token],
    };
  }

  private requireOrder(args: Record<string, unknown>): Order {
    const id = args.flow_id ?? args.payment_request_id;
    const order =
      typeof id === "string"
        ? (this.orders.get(id) ?? [...this.orders.values()].find((o) => o.paymentRequestId === id))
        : undefined;
    if (!order) throw new HspError("10003", "payment not found");
    return order;
  }

  createOrder(args: Record<string, unknown>) {
    const merchantName = args.merchant_name;
    if (typeof merchantName !== "string" || !merchantName.trim())
      throw new HspError("40001", "merchant_name is required");
    if (typeof args.pay_to !== "string" || !isAddress(args.pay_to))
      throw new HspError("40001", "pay_to must be an EVM address");
    const cart = deepClone(asObj(args.cart_mandate, "cart_mandate"));
    if ("merchant_authorization" in cart) throw new HspError("40002", "merchant_authorization must not be included");
    const contents = asObj(cart.contents, "cart_mandate.contents");
    if (typeof contents.id !== "string" || !contents.id) throw new HspError("40003", "contents.id is required");
    const expiry = Date.parse(String(contents.cart_expiry ?? ""));
    if (Number.isNaN(expiry) || expiry <= this.now())
      throw new HspError("40003", "contents.cart_expiry must be a future RFC3339 time");
    const pr = asObj(contents.payment_request, "payment_request");
    const methods = pr.method_data;
    if (!Array.isArray(methods) || methods.length === 0) throw new HspError("40003", "method_data is required");
    const payTo = getAddress(args.pay_to);
    for (const m of methods as Record<string, unknown>[]) {
      const d = asObj(m.data, "method_data[].data");
      if (m.supported_methods !== X402 || d.x402Version !== 2)
        throw new HspError("40003", "method_data must be x402 v2");
      if (normalizeChainId(d.chain_id) !== this.opts.settler.chainId)
        throw new HspError("40003", "unsupported network");
      if (!sameAddress(String(d.contract_address), this.opts.settler.token.address))
        throw new HspError("40003", "unsupported token");
      d.pay_to = payTo; // the server overrides each item's data.pay_to
    }
    const details = asObj(pr.details, "payment_request.details");
    const total = asObj(asObj(details.total, "details.total").amount, "details.total.amount");
    if (total.currency !== "USD") throw new HspError("40004", "amount.currency must be USD");
    let totalUsd6: bigint;
    try {
      totalUsd6 = parseUsd(String(total.value));
    } catch {
      throw new HspError("40004", "invalid USD amount");
    }
    if (totalUsd6 <= 0n) throw new HspError("40004", "amount must be positive");
    const flowId = `FL${rand(8).toUpperCase()}`;
    const paymentRequestId = typeof details.id === "string" && details.id ? details.id : `PR${rand(8).toUpperCase()}`;
    if ([...this.orders.values()].some((o) => o.paymentRequestId === paymentRequestId)) {
      throw new HspError("40009", "payment_request_id already used");
    }
    this.orders.set(flowId, {
      flowId,
      paymentRequestId,
      merchantName,
      payTo,
      cartMandate: cart,
      totalUsd6,
      totalUsd: String(total.value),
      cartExpiry: expiry,
    });
    return {
      flow_id: flowId,
      payment_request_id: paymentRequestId,
      payment_url: `${this.opts.baseUrl}/checkout/${flowId}`,
    };
  }

  getOrder(args: Record<string, unknown>) {
    const o = this.requireOrder(args);
    const s = this.opts.settler;
    return {
      flow_id: o.flowId,
      payment_request_id: o.paymentRequestId,
      merchant_name: o.merchantName,
      pay_to: o.payTo,
      status: this.payments.has(o.flowId) ? "paid" : "pending",
      cart_mandate: deepClone(o.cartMandate),
      gas_fee_configs: [{ network: s.network, chain_id: s.chainId, gas_fee_advanced: this.opts.gasFeeAdvanced }],
    };
  }

  private feeRaw(): bigint {
    if (this.opts.gasFeeAdvanced) return 0n;
    const d = this.opts.settler.token.decimals;
    return (parseUsd(this.opts.feeUsd) * 10n ** BigInt(d) + 999_999n) / 1_000_000n;
  }

  estimateFee(args: Record<string, unknown>) {
    const order = this.requireOrder(args);
    if (args.merchant_name !== order.merchantName) throw new HspError("40001", "merchant_name mismatch");
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(String(args.payment_payload), "base64").toString("utf8"));
    } catch {
      throw new HspError("30001", "payment_payload must be standard-base64 server-returned JSON");
    }
    const quote = this.quotes.get(order.flowId);
    if (!quote || canonicalize(payload) !== canonicalize(quote.paymentPayload))
      throw new HspError("30001", "fee payload differs from returned preparation");
    return {
      network: this.opts.settler.network,
      chain_id: this.opts.settler.chainId,
      gas_fee_advanced: this.opts.gasFeeAdvanced,
      fee_usd: this.opts.gasFeeAdvanced ? "0" : this.opts.feeUsd,
      fee_token_raw: String(this.feeRaw()),
    };
  }

  preparePayment(args: Record<string, unknown>) {
    const o = this.requireOrder(args);
    if (this.payments.has(o.flowId)) throw new HspError("30002", "order already paid");
    if (this.now() > o.cartExpiry) throw new HspError("10003", "payment timeout");
    if (args.protocol !== "eip3009")
      throw new HspError("40005", `protocol must match the token's payment_protocol (eip3009)`);
    if (typeof args.payer !== "string" || !isAddress(args.payer))
      throw new HspError("40001", "payer must be an EVM address");
    const payer = getAddress(args.payer);
    const s = this.opts.settler;
    const [w = "0", f = ""] = this.opts.usdAmountRate.split(".");
    const rateScaled = BigInt(w + f.padEnd(4, "0").slice(0, 4)); // 0.9997 → 9997 (×10^4)
    const tokenUsd = (o.totalUsd6 * 10n ** BigInt(s.token.decimals) * 10_000n) / (1_000_000n * rateScaled);
    const total = tokenUsd + this.feeRaw();
    const nowS = BigInt(Math.floor(this.now() / 1000));
    const message = {
      from: payer,
      to: o.payTo,
      value: String(total),
      validAfter: "0",
      validBefore: String(nowS + BigInt(this.opts.validitySeconds)),
      nonce: bytesToHex(randomBytes(32)),
    };
    const domain = {
      name: s.token.name,
      version: s.token.version,
      chainId: this.opts.quirks.hexChainId ? `0x${s.chainId.toString(16)}` : s.chainId,
      verifyingContract: s.token.address,
    };
    const types = {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    };
    const contents = (o.cartMandate.contents ?? {}) as Record<string, unknown>;
    const cartHash = sha256hex(canonicalize(contents));
    // Server-built x402 v2 payload; the server inserts the signature at finalize (guide: payload.signature = "").
    const paymentPayload = {
      x402Version: 2,
      payload: { signature: "", authorization: { ...message } },
      accepted: {
        scheme: "exact",
        network: `eip155:${s.chainId}`,
        asset: s.token.address,
        amount: String(total),
        payTo: o.payTo,
        maxTimeoutSeconds: this.opts.validitySeconds,
        extra: { protocol: "eip3009", name: s.token.name, version: s.token.version },
      },
    };
    const paymentMandateContents = {
      payment_mandate_id: o.paymentRequestId,
      payment_details_id: `${new Date(this.now()).toISOString().replace(/\D/g, "").slice(0, 14)}${rand(3)}`,
      payment_details_total: { label: "Total", amount: { currency: "USD", value: o.totalUsd }, pending: false },
      payment_response: { request_id: o.paymentRequestId, method_name: X402, details: {} },
      merchant_agent: o.merchantName,
      timestamp: new Date(this.now()).toISOString(),
    };
    const quote: Quote = {
      flowId: o.flowId,
      payer,
      typed: { domain, types, primaryType: "TransferWithAuthorization", message },
      total,
      expiresAt: this.now() + this.opts.quoteTtlMs,
      cartHash,
      paymentPayload,
      paymentMandateContents,
    };
    this.quotes.set(o.flowId, quote);
    return {
      eip712: deepClone(quote.typed),
      cart_hash: cartHash,
      token_total_raw: String(total),
      quote_expires_at: new Date(quote.expiresAt).toISOString(),
      pay_to: o.payTo,
      payer,
      payment_request_id: o.paymentRequestId,
      payment_payload: deepClone(paymentPayload),
      payment_mandate_contents: deepClone(paymentMandateContents),
    };
  }

  async finalizePayment(args: Record<string, unknown>) {
    const sent = canonicalize(args.payment_payload ?? null);
    const quote = [...this.quotes.values()].find(
      (q) => canonicalize(q.paymentPayload) === sent && q.cartHash === args.cart_hash,
    );
    if (!quote) throw new HspError("30001", "payment invalid");
    if (this.now() > quote.expiresAt) throw new HspError("30043", "quote expired - prepare the payment again");
    if (canonicalize(args.payment_mandate_contents ?? null) !== canonicalize(quote.paymentMandateContents)) {
      throw new HspError("30001", "payment invalid: payment_mandate_contents changed");
    }
    const sig = args.signature;
    if (typeof sig !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new HspError("30001", "invalid signature");
    const t = quote.typed;
    const recovered = await recoverTypedDataAddress({
      domain: { ...t.domain, chainId: BigInt(normalizeChainId(t.domain.chainId)) },
      types: t.types,
      primaryType: t.primaryType,
      message: {
        ...t.message,
        value: BigInt(t.message.value),
        validAfter: BigInt(t.message.validAfter),
        validBefore: BigInt(t.message.validBefore),
      },
      signature: sig as Hex,
    } as Parameters<typeof recoverTypedDataAddress>[0]).catch(() => null);
    if (!recovered || !sameAddress(recovered, quote.payer)) throw new HspError("30001", "invalid signature");
    const json = JSON.stringify({
      payment_mandate_contents: quote.paymentMandateContents,
      user_authorization: `mock.${Buffer.from(JSON.stringify({ iss: quote.payer, cart_hash: quote.cartHash })).toString("base64url")}.unsigned`,
      payment_payload: {
        ...quote.paymentPayload,
        payload: { ...(quote.paymentPayload.payload as object), signature: sig },
      },
      signature: sig,
    });
    this.finalized.set(quote.flowId, { json, quote: { ...quote, typed: deepClone(t) } });
    (quote as Quote & { signature?: Hex }).signature = sig as Hex;
    return { payment_mandate_json: json };
  }

  submitPayment(args: Record<string, unknown>) {
    const json = args.payment_mandate_json;
    const entry = [...this.finalized.entries()].find(([, f]) => f.json === json);
    if (!entry) throw new HspError("30001", "payment invalid: payment_mandate_json does not match a finalized mandate");
    const [flowId, f] = entry;
    if (this.payments.has(flowId)) throw new HspError("30002", "payment already submitted");
    if (this.now() > f.quote.expiresAt) throw new HspError("30043", "quote expired - prepare the payment again");
    const sig = (JSON.parse(f.json) as { signature: Hex }).signature;
    const m = f.quote.typed.message;
    const payment: Payment = { flowId, quote: f.quote, submittedAt: this.now(), settling: Promise.resolve() };
    payment.settling = this.opts.settler
      .settle({
        from: getAddress(m.from as string),
        to: getAddress(m.to as string),
        value: BigInt(m.value as string),
        validAfter: BigInt(m.validAfter as string),
        validBefore: BigInt(m.validBefore as string),
        nonce: m.nonce as Hex,
        signature: sig,
      })
      .then((r) => {
        payment.txHash = r.txHash;
        payment.success = r.success;
        if (r.reason) payment.reason = r.reason;
        payment.minedAt = this.now();
      })
      .catch((e: Error) => {
        payment.success = false;
        payment.reason = e.message;
        payment.minedAt = this.now();
      });
    this.payments.set(flowId, payment);
    const order = this.orders.get(flowId);
    return { status: "payment-submitted", flow_id: flowId, payment_request_id: order?.paymentRequestId };
  }

  queryPayment(args: Record<string, unknown>) {
    const order = this.requireOrder(args);
    const expected = args.expected_merchant_name;
    const attribution = typeof expected === "string" && expected === order.merchantName;
    const p = this.payments.get(order.flowId);
    const s = this.opts.settler;
    if (!p) {
      if (this.now() > order.cartExpiry) throw new HspError("10003", "payment timeout");
      return {
        status: "payment-pending",
        attribution_verified: attribution, // observed: true even on unpaid orders
        payment: {
          tx_signature: "",
          network: s.network,
          to_pay_address: order.payTo,
          payer_address: "",
          status_reason: "",
        },
      };
    }
    if (
      this.opts.invalidAfterMs !== undefined &&
      p.minedAt !== undefined &&
      this.now() - p.minedAt > this.opts.invalidAfterMs
    ) {
      throw new HspError("30001", "payment invalid");
    }
    const pr = this.opts.progression;
    const elapsed = this.now() - p.submittedAt;
    const mined = p.minedAt !== undefined;
    let status = "payment-submitted";
    if (elapsed >= pr.verifiedMs) status = "payment-verified";
    if (elapsed >= pr.processingMs) status = "payment-processing";
    if (mined && p.success === false && elapsed >= pr.processingMs) status = "payment-failed";
    else if (mined && p.success) {
      if (elapsed >= pr.includedMs) status = "payment-included";
      if (elapsed >= pr.safeMs) status = "payment-safe";
      if (pr.finalizedMs !== undefined && elapsed >= pr.finalizedMs) status = "payment-finalized";
    }
    const ORDER = [
      "payment-submitted",
      "payment-verified",
      "payment-processing",
      "payment-included",
      "payment-safe",
      "payment-finalized",
    ];
    if (this.stallAt && ORDER.indexOf(status) > ORDER.indexOf(this.stallAt) && status !== "payment-failed")
      status = this.stallAt;
    const broadcast = ["payment-included", "payment-safe", "payment-finalized", "payment-failed"].includes(status);
    return {
      status,
      attribution_verified: attribution,
      payment: {
        tx_signature: broadcast && p.txHash ? p.txHash : "",
        network: s.network,
        to_pay_address: order.payTo,
        payer_address: p.quote.payer,
        status_reason: status === "payment-failed" ? (p.reason ?? "settlement failed") : "",
      },
    };
  }
}

/** In-process transport: JSON round-trips every request/response to emulate the wire. */
export class MockTransport implements HspTransport {
  readonly mode = "mock" as const;
  constructor(readonly server: MockHspServer) {}
  async health() {
    return { ok: true, detail: "mock HSP (simulated payment rail)" };
  }
  async listTools() {
    return HSP_TOOLS.map((name) => ({ name, inputSchema: MOCK_TOOL_SCHEMAS[name] }));
  }
  async call(tool: string, args: Record<string, unknown>) {
    return deepClone(await this.server.handle(tool, deepClone(args)));
  }
}

/** Settles on anvil through MockUSDC3009.transferWithAuthorization (the "Gateway" broadcasts and pays gas). */
export async function anvilSettler(pub: PublicClient, gateway: Wallet, token: Address): Promise<Settler> {
  const reader = new TokenReader(pub, token);
  const [name, version, decimals, symbol] = await Promise.all([
    reader.name(),
    reader.version(),
    reader.decimals(),
    pub.readContract({ address: token, abi: mockUsdcAbi, functionName: "symbol" }) as Promise<string>,
  ]);
  const chainId = await pub.getChainId();
  return {
    chainId,
    network: chainId === 31337 ? "anvil-local" : `eip155:${chainId}`,
    token: { address: token, symbol, decimals, name, version },
    simulated: false,
    async settle(a) {
      try {
        const { request } = await pub.simulateContract({
          address: token,
          abi: mockUsdcAbi,
          functionName: "transferWithAuthorization",
          args: [a.from, a.to, a.value, a.validAfter, a.validBefore, a.nonce, a.signature],
          account: gateway.account,
        });
        const txHash = await gateway.writeContract(request as Parameters<Wallet["writeContract"]>[0]);
        const receipt = await pub.waitForTransactionReceipt({ hash: txHash });
        return { txHash, success: receipt.status === "success" };
      } catch (e) {
        return { txHash: keccak256(a.nonce), success: false, reason: revertName(e).name ?? (e as Error).message };
      }
    },
  };
}

/** Unit tests only: checks nothing on-chain and says so (`simulated: true`). */
export function simulatedSettler(chainId: number, token: Settler["token"]): Settler {
  return {
    chainId,
    network: `simulated-${chainId}`,
    token,
    simulated: true,
    async settle(a) {
      return { txHash: keccak256(a.nonce), success: true };
    },
  };
}
