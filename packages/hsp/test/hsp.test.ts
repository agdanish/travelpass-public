import { verifyBeforeSign } from "@travelpass/core";
import { type Address, keccak256, stringToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { HspAdapter } from "../src/client";
import { args, SchemaMismatchError } from "../src/mcp/args";
import {
  normalizeChainConfig,
  normalizeOrder,
  normalizePaymentStatus,
  normalizePrepared,
  parseTimestamp,
} from "../src/mcp/normalize";
import { MockHspServer, MockTransport, simulatedSettler } from "../src/mock/server";
import { signReturnedTypedData, toSignable } from "../src/signing";
import { classifyStatus, formatResultReport, pollPayment } from "../src/status";
import { type CartInput, HspError } from "../src/types";

const TOKEN: Address = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
const payer = privateKeyToAccount(keccak256(stringToBytes("hsp-test/payer")));
const vendor = privateKeyToAccount(keccak256(stringToBytes("hsp-test/vendor")));
const T0 = Date.parse("2026-11-27T03:00:00Z");

function setup(over: Partial<ConstructorParameters<typeof MockHspServer>[0]> = {}) {
  const clock = { t: T0 };
  const server = new MockHspServer({
    settler: simulatedSettler(11155111, { address: TOKEN, symbol: "USDC", decimals: 6, name: "USDC", version: "2" }),
    now: () => clock.t,
    ...over,
  });
  const calls: string[] = [];
  const hsp = new HspAdapter(new MockTransport(server), { onCall: (r) => calls.push(r.tool) });
  return { clock, server, hsp, calls };
}

async function order(hsp: HspAdapter, usd = "0.50") {
  const cfg = await hsp.getChainConfig();
  const network = cfg.networks[0]!;
  const token = cfg.tokens[0]!;
  const cart: CartInput = {
    contentsId: "tp-flow-1",
    paymentRequestId: "tp-pr-1",
    cartExpiry: new Date(T0 + 30 * 60_000),
    items: [{ label: "Asia EV battery supply-chain dataset (Q4 2026)", usd }],
    totalUsd: usd,
    network,
    token,
  };
  const created = await hsp.createOrder({ merchantName: "TravelPass", payTo: vendor.address, cart });
  return { cfg, network, token, created };
}

describe("normalizers (SDD §7.4 quirks)", () => {
  it("flattens, dedupes and normalizes chain config (flat or nested, hex chain ids)", () => {
    const flat = normalizeChainConfig({
      networks: [
        { network: "ethereum-sepolia", chain_id: "0xaa36a7", coin: "USDC" },
        { network: "ethereum-sepolia", chain_id: 11155111 },
      ],
      tokens: [
        { chain_id: 11155111, address: TOKEN, symbol: "USDC", decimals: 6, payment_protocol: "eip3009" },
        {
          chain_id: "11155111",
          address: TOKEN.toLowerCase(),
          symbol: "USDC",
          decimals: 6,
          payment_protocol: "eip3009",
        },
        { chain_id: 11155111, address: "nope", decimals: 6, payment_protocol: "eip3009" },
      ],
    });
    expect(flat.networks).toEqual([{ network: "ethereum-sepolia", chainId: 11155111, coin: "USDC" }]);
    expect(flat.tokens).toHaveLength(1);
    const nested = normalizeChainConfig({
      data: {
        networks: [
          {
            network: "base-sepolia",
            chain_id: 84532,
            tokens: [{ address: TOKEN, decimals: 6, payment_protocol: "EIP3009" }],
          },
        ],
      },
    });
    expect(nested.tokens[0]).toMatchObject({ chainId: 84532, protocol: "eip3009" });
  });

  it("get_order falls back to the requested flow id when the response omits it", () => {
    const raw = {
      merchant_name: "TravelPass",
      pay_to: vendor.address,
      cart_mandate: {
        contents: { payment_request: { details: { id: "pr", total: { amount: { currency: "USD", value: "0.01" } } } } },
      },
    };
    expect(normalizeOrder(raw, "FLOW-1").flowId).toBe("FLOW-1");
    expect(normalizeOrder({ ...raw, flow_id: "F2" }, "FLOW-1").flowId).toBe("F2");
    expect(() => normalizeOrder(raw)).toThrow(/flow_id/);
  });

  it("reads the live get_order shape (pay_to in method_data, gas config by network name)", () => {
    const md = {
      chain_id: 11155111,
      coin: "USDC",
      contract_address: TOKEN,
      network: "sepolia",
      pay_to: vendor.address,
    };
    const o = normalizeOrder(
      {
        merchant_name: "TravelPass",
        payment_request_id: "pr",
        gas_fee_configs: [{ gas_fee_advanced: false, network: "sepolia" }],
        method_data: [md],
        cartmandate: {
          contents: {
            payment_request: {
              details: { id: "pr", total: { amount: { currency: "USD", value: "0.01" } } },
              method_data: [{ data: md }],
            },
          },
        },
      },
      "F",
    );
    expect(o.payTo).toBe(vendor.address);
    expect(o.gasFeeAdvanced).toEqual({ 11155111: false });
  });

  it("parses timestamps and statuses and refuses incomplete quotes", () => {
    expect(parseTimestamp(1_800_000_000).toISOString()).toBe("2027-01-15T08:00:00.000Z");
    expect(parseTimestamp("1800000000000").getTime()).toBe(1_800_000_000_000);
    expect(() => parseTimestamp("soon")).toThrow();
    const st = normalizePaymentStatus({
      status: "payment-included",
      attribution_verified: true,
      payment: { tx_signature: "" },
    });
    expect(st).toMatchObject({ status: "payment-included", attributionVerified: true, txHash: null });
    expect(() => normalizePrepared({ token_total_raw: "1" })).toThrow(/eip712/);
  });

  it("args follow the live schema and refuse to guess", () => {
    const live = { prepare_payment: { properties: { flow_id: {}, payer_address: {}, payment_protocol: {} } } };
    expect(args.preparePayment(live, { flowId: "F", payer: payer.address, protocol: "eip3009" })).toEqual({
      flow_id: "F",
      payer_address: payer.address,
      payment_protocol: "eip3009",
    });
    expect(() =>
      args.preparePayment(
        { prepare_payment: { properties: { flow: {} } } },
        { flowId: "F", payer: payer.address, protocol: "eip3009" },
      ),
    ).toThrow(SchemaMismatchError);
  });

  it("classifies statuses per the guide", () => {
    expect(classifyStatus("payment-included")).toBe("keep-polling");
    expect(classifyStatus("payment-timeout")).toBe("keep-polling");
    expect(classifyStatus("payment-safe")).toBe("success");
    expect(classifyStatus("payment-failed")).toBe("failure");
    expect(classifyStatus("weird")).toBe("unknown");
  });
});

describe("guide-faithful mock + adapter", () => {
  it("runs the full call contract: order → prepare → VBS → sign → finalize → submit → poll to safe", async () => {
    const { hsp, clock, server, calls } = setup();
    const { created, network, token } = await order(hsp);
    expect(created.paymentRequestId).toBe("tp-pr-1");
    const o = await hsp.getOrder(created.flowId);
    expect(o).toMatchObject({ payTo: vendor.address, totalUsd: "0.50", merchantName: "TravelPass" });
    expect(o.gasFeeAdvanced[11155111]).toBe(false);

    const prepared = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    expect(prepared.eip712.domain.chainId).toBe("0xaa36a7"); // quirk
    expect(prepared.cartHash).toMatch(/^[0-9a-f]{64}$/);
    expect((prepared.paymentPayload as { payload: { signature: string } }).payload.signature).toBe("");
    expect(prepared.tokenTotalRaw).toBe(String(500_150n + 1_500n)); // 0.50 / 0.9997 + payer-borne fee
    const vbs = verifyBeforeSign({
      prepared,
      network: { chainId: network.chainId, tokenAddress: token.address, decimals: 6, protocol: "eip3009" },
      allowlisted: { address: TOKEN, decimals: 6, protocols: ["eip3009"] },
      protocol: "eip3009",
      expected: {
        vendorRegisteredAddress: vendor.address,
        attestationBeneficiaryAgent: vendor.address,
        payer: payer.address,
        orderUsd6: 500_000n,
        allowedUsd6: 1_000_000n,
      },
      slippageBps: 100,
      feeCeilingRaw: 10_000n,
      now: new Date(clock.t),
      nonceUsed: () => false,
      onchain: { name: "USDC", version: "2", balance: 10_000_000n },
    });
    expect(vbs.ok).toBe(true);

    const payloadBefore = JSON.stringify(prepared.paymentPayload);
    const signature = await signReturnedTypedData(payer, prepared.eip712);
    const fin = await hsp.finalizePayment({
      signature,
      paymentPayload: prepared.paymentPayload,
      paymentMandateContents: prepared.paymentMandateContents,
      cartHash: prepared.cartHash,
    });
    expect(JSON.stringify(prepared.paymentPayload)).toBe(payloadBefore);
    expect((await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson })).status).toBe("payment-submitted");
    await server.whenSettled(created.flowId);

    const seen: string[] = [];
    const out = await pollPayment({
      client: hsp,
      flowId: created.flowId,
      paymentRequestId: created.paymentRequestId,
      expectedMerchantName: "TravelPass",
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      intervalMs: 1_000,
      onUpdate: (u) => u.kind === "status" && seen.push(u.status.status),
    });
    expect(out.kind).toBe("success");
    expect(seen).toEqual([
      "payment-submitted",
      "payment-verified",
      "payment-processing",
      "payment-included",
      "payment-included",
      "payment-included",
      "payment-safe",
    ]);
    if (out.kind === "success") {
      expect(out.status.attributionVerified).toBe(true);
      expect(out.status.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(out.status.payerAddress).toBe(payer.address);
    }
    expect(calls.slice(0, 7)).toEqual([
      "get_chain_config",
      "create_order",
      "get_order",
      "prepare_payment",
      "finalize_payment",
      "submit_payment",
      "query_payment",
    ]);
    await expect(hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson })).rejects.toMatchObject({
      code: "30002",
    });
  });

  it("enforces the quote lock (30043) and requires a fresh prepare + signature", async () => {
    const { hsp, clock } = setup();
    const { created } = await order(hsp);
    const p1 = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    const s1 = await signReturnedTypedData(payer, p1.eip712);
    clock.t += 301_000;
    await expect(
      hsp.finalizePayment({
        signature: s1,
        paymentPayload: p1.paymentPayload,
        paymentMandateContents: p1.paymentMandateContents,
        cartHash: p1.cartHash,
      }),
    ).rejects.toMatchObject({ code: "30043" });
    const p2 = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    expect(p2.eip712.message.nonce).not.toBe(p1.eip712.message.nonce);
    await expect(
      hsp.finalizePayment({
        signature: s1,
        paymentPayload: p2.paymentPayload,
        paymentMandateContents: p2.paymentMandateContents,
        cartHash: p2.cartHash,
      }),
    ).rejects.toMatchObject({ code: "30001" });
    const s2 = await signReturnedTypedData(payer, p2.eip712);
    const fin = await hsp.finalizePayment({
      signature: s2,
      paymentPayload: p2.paymentPayload,
      paymentMandateContents: p2.paymentMandateContents,
      cartHash: p2.cartHash,
    });
    expect(typeof fin.paymentMandateJson).toBe("string");
  });

  it("refuses tampered opaque objects and invalid carts", async () => {
    const { hsp } = setup();
    const { created } = await order(hsp);
    const p = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    const s = await signReturnedTypedData(payer, p.eip712);
    const tampered = { ...(p.paymentMandateContents as object), merchant_agent: "Someone else" };
    await expect(
      hsp.finalizePayment({
        signature: s,
        paymentPayload: p.paymentPayload,
        paymentMandateContents: tampered,
        cartHash: p.cartHash,
      }),
    ).rejects.toMatchObject({ code: "30001" });
    await expect(hsp.submitPayment({ paymentMandateJson: '{"forged":true}' })).rejects.toBeInstanceOf(HspError);
    await expect(
      hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "permit2" }),
    ).rejects.toMatchObject({
      code: "40005",
    });
    await expect(hsp.getOrder("FLNOPE")).rejects.toMatchObject({ code: "10003" });
  });

  it("reports attribution even when unpaid (quirk) and 10003 after cart expiry", async () => {
    const { hsp, clock } = setup();
    const { created } = await order(hsp);
    const q = await hsp.queryPayment({ flowId: created.flowId, expectedMerchantName: "TravelPass" });
    expect(q).toMatchObject({ status: "payment-pending", attributionVerified: true });
    expect(
      (await hsp.queryPayment({ flowId: created.flowId, expectedMerchantName: "Other" })).attributionVerified,
    ).toBe(false);
    clock.t += 31 * 60_000;
    await expect(
      hsp.queryPayment({ flowId: created.flowId, expectedMerchantName: "TravelPass" }),
    ).rejects.toMatchObject({
      code: "10003",
    });
  });

  it("fires 'Pending confirmation' after 10 minutes and keeps polling until safe", async () => {
    const { hsp, clock, server } = setup();
    const { created } = await order(hsp);
    const p = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    const s = await signReturnedTypedData(payer, p.eip712);
    const fin = await hsp.finalizePayment({
      signature: s,
      paymentPayload: p.paymentPayload,
      paymentMandateContents: p.paymentMandateContents,
      cartHash: p.cartHash,
    });
    await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson });
    await server.whenSettled(created.flowId);
    server.setStall("payment-included");
    let pendingAt = 0;
    const out = await pollPayment({
      client: hsp,
      flowId: created.flowId,
      paymentRequestId: created.paymentRequestId,
      expectedMerchantName: "TravelPass",
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
        if (pendingAt && clock.t - pendingAt > 60_000) server.setStall(null);
      },
      onPending: () => {
        pendingAt = clock.t;
      },
    });
    expect(pendingAt - T0).toBeGreaterThanOrEqual(600_000);
    expect(out).toMatchObject({ kind: "success", pending: true });
  });

  it("returns unresolved after 60 minutes of a stalled gateway status, never success", async () => {
    const { hsp, clock, server } = setup();
    const { created } = await order(hsp);
    const p = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    const s = await signReturnedTypedData(payer, p.eip712);
    const fin = await hsp.finalizePayment({
      signature: s,
      paymentPayload: p.paymentPayload,
      paymentMandateContents: p.paymentMandateContents,
      cartHash: p.cartHash,
    });
    await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson });
    await server.whenSettled(created.flowId);
    server.setStall("payment-included");
    const started = clock.t;
    let pendingFired = false;
    const out = await pollPayment({
      client: hsp,
      flowId: created.flowId,
      paymentRequestId: created.paymentRequestId,
      expectedMerchantName: "TravelPass",
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      onPending: () => {
        pendingFired = true;
      },
    });
    expect(out.kind).toBe("unresolved");
    expect(pendingFired).toBe(true);
    expect(clock.t - started).toBeGreaterThanOrEqual(3_600_000);
    expect(out.kind === "unresolved" ? out.last?.status : null).toBe("payment-included");
  });

  it("uses the independent on-chain check when HSP answers 10003/30001 after payment", async () => {
    const { hsp, clock, server } = setup({ invalidAfterMs: 20 * 60_000 });
    const { created } = await order(hsp);
    const p = await hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    const s = await signReturnedTypedData(payer, p.eip712);
    const fin = await hsp.finalizePayment({
      signature: s,
      paymentPayload: p.paymentPayload,
      paymentMandateContents: p.paymentMandateContents,
      cartHash: p.cartHash,
    });
    await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson });
    await server.whenSettled(created.flowId);
    server.setStall("payment-included");
    clock.t += 21 * 60_000;
    let checked = 0;
    const out = await pollPayment({
      client: hsp,
      flowId: created.flowId,
      paymentRequestId: created.paymentRequestId,
      expectedMerchantName: "TravelPass",
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      verifyOnChain: async () => {
        checked++;
        return true;
      },
    });
    expect(checked).toBe(1);
    expect(out.kind).toBe("verified-onchain");
  });

  it("prints the guide's result report with 'unavailable' for missing values", () => {
    expect(
      formatResultReport({
        merchantName: "TravelPass",
        status: "payment-safe",
        attributionVerified: true,
        tokenTotalRaw: "501650",
      }),
    ).toBe(
      [
        "HSP Agentic Payment - QA Result",
        "Payment status: payment-safe",
        "Hackathon team: TravelPass",
        "Team attribution verified: true",
        "Network: unavailable",
        "Raw authorization amount (raw units): 501650",
        "Recipient address: unavailable",
        "Payer address: unavailable",
        "Transaction hash: unavailable",
      ].join("\n"),
    );
  });

  it("signs hex-chainId typed data without changing values", () => {
    const t = toSignable({
      domain: { name: "USDC", version: "2", chainId: "0x14a34", verifyingContract: TOKEN },
      types: {
        TransferWithAuthorization: [
          { name: "value", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: { value: "10003", nonce: `0x${"11".repeat(32)}` },
    }) as unknown as { domain: { chainId: bigint }; message: { value: bigint; nonce: string } };
    expect(t.domain.chainId).toBe(84532n);
    expect(t.message.value).toBe(10003n);
    expect(t.message.nonce).toBe(`0x${"11".repeat(32)}`);
  });
});
