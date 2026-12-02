import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { keccak256, stringToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { HspAdapter } from "../src/client";
import { isSessionExpired, McpTransport } from "../src/mcp/transport";
import { MockHspServer, simulatedSettler } from "../src/mock/server";
import { signReturnedTypedData } from "../src/signing";
import { HSP_TOOLS, type HspError } from "../src/types";

const TOKEN = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;

/** A fake MCP server exposing the mock's 8 tools under a client-added prefix, linked in memory. */
async function fakeMcp() {
  return new McpTransport({ transportFactory: await fakeServerPair(newMock()) });
}

function newMock() {
  return new MockHspServer({
    settler: simulatedSettler(11155111, { address: TOKEN, symbol: "USDC", decimals: 6, name: "USDC", version: "2" }),
  });
}

/** One fake MCP server session over the given mock; returns a factory for its (single) client-side transport. */
async function fakeServerPair(mock: MockHspServer): Promise<() => Transport> {
  const server = new McpServer({ name: "fake-hsp", version: "0.0.0" });
  const o = z.record(z.string(), z.any());
  const shapes: Record<string, Record<string, z.ZodType>> = {
    get_chain_config: {},
    create_order: { merchant_name: z.string(), pay_to: z.string(), cart_mandate: o },
    get_order: { flow_id: z.string() },
    estimate_fee: { payment_request_id: z.string(), payment_payload: z.string(), merchant_name: z.string() },
    prepare_payment: { flow_id: z.string(), payer: z.string(), protocol: z.string() },
    finalize_payment: { signature: z.string(), payment_payload: o, payment_mandate_contents: o, cart_hash: z.string() },
    submit_payment: { payment_mandate_json: z.string() },
    query_payment: {
      flow_id: z.string().optional(),
      payment_request_id: z.string().optional(),
      expected_merchant_name: z.string(),
    },
  };
  for (const tool of HSP_TOOLS) {
    server.registerTool(
      `hsp-agentic-payment__${tool}`,
      { description: tool, inputSchema: shapes[tool] ?? {}, annotations: {} },
      async (args: Record<string, unknown>) => {
        try {
          const result = await mock.handle(tool, JSON.parse(JSON.stringify(args)));
          return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
        } catch (e) {
          const err = e as HspError;
          return { isError: true, content: [{ type: "text" as const, text: `error ${err.code}: ${err.message}` }] };
        }
      },
    );
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  return () => clientSide;
}

describe("McpHspClient over a real MCP connection (in-memory fake server)", () => {
  it("resolves prefixed tools and surfaces HSP error codes", async () => {
    const hsp = new HspAdapter(await fakeMcp());
    expect((await hsp.listTools()).map((t) => t.name)).toContain("hsp-agentic-payment__finalize_payment");
    const cfg = await hsp.getChainConfig();
    expect(cfg.tokens[0]?.address).toBe(TOKEN);
    await expect(hsp.getOrder("FLNOPE")).rejects.toMatchObject({ code: "10003" });
    await hsp.close();
  });

  it("stops when a required tool is missing", async () => {
    const server = new McpServer({ name: "partial", version: "0.0.0" });
    server.registerTool("get_chain_config", { description: "x" }, async () => ({
      content: [{ type: "text" as const, text: "{}" }],
    }));
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const hsp = new HspAdapter(new McpTransport({ transportFactory: () => c }));
    await expect(hsp.getChainConfig()).rejects.toThrow(/missing tools: create_order/);
  });

  it("pays end-to-end through MCP with the payment objects passed through unchanged", async () => {
    const hsp = new HspAdapter(await fakeMcp());
    const payer = privateKeyToAccount(keccak256(stringToBytes("mcp/payer")));
    const vendor = privateKeyToAccount(keccak256(stringToBytes("mcp/vendor")));
    const cfg = await hsp.getChainConfig();
    const order = await hsp.createOrder({
      merchantName: "TravelPass",
      payTo: vendor.address,
      cart: {
        contentsId: "tp-1",
        paymentRequestId: "tp-pr-1",
        cartExpiry: new Date(Date.now() + 1_800_000),
        items: [{ label: "dataset", usd: "0.01" }],
        totalUsd: "0.01",
        network: cfg.networks[0]!,
        token: cfg.tokens[0]!,
      },
    });
    const p = await hsp.preparePayment({ flowId: order.flowId, payer: payer.address, protocol: "eip3009" });
    const untouched = JSON.stringify(p.paymentPayload);
    expect(
      await hsp.estimateFee({
        paymentRequestId: order.paymentRequestId,
        merchantName: "TravelPass",
        paymentPayload: p.paymentPayload,
      }),
    ).toMatchObject({ fee_usd: "0.0015" });
    await expect(
      hsp.estimateFee({
        paymentRequestId: order.paymentRequestId,
        merchantName: "Wrong merchant",
        paymentPayload: p.paymentPayload,
      }),
    ).rejects.toMatchObject({ code: "40001" });
    await expect(
      hsp.estimateFee({
        paymentRequestId: order.paymentRequestId,
        merchantName: "TravelPass",
        paymentPayload: { tampered: true },
      }),
    ).rejects.toMatchObject({ code: "30001" });
    expect(JSON.stringify(p.paymentPayload)).toBe(untouched);
    expect(p.tokenTotalRaw).toBe(String(10_003n + 1_500n));
    const signature = await signReturnedTypedData(payer, p.eip712);
    const fin = await hsp.finalizePayment({
      signature,
      paymentPayload: p.paymentPayload,
      paymentMandateContents: p.paymentMandateContents,
      cartHash: p.cartHash,
    });
    expect((await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson })).status).toBe("payment-submitted");
    const q = await hsp.queryPayment({ flowId: order.flowId, expectedMerchantName: "TravelPass" });
    expect(q.attributionVerified).toBe(true);
    await hsp.close();
  });
});

describe("MCP session expiry (HSP QA, 2 Dec 07:52 UTC: 'session not found' after a long idle)", () => {
  /** Wraps a client transport so that, once `expired` is set, every tool call fails like Streamable HTTP's 404. */
  const expiring = (inner: Transport, state: { expired: boolean; rejected: number }): Transport => {
    const t = inner as Transport & { send: Transport["send"] };
    const send = t.send.bind(t);
    t.send = async (message, options) => {
      if (state.expired && (message as { method?: string }).method === "tools/call") {
        state.rejected++;
        throw Object.assign(new Error("Streamable HTTP error: Error POSTing to endpoint: session not found\n"), {
          code: 404,
        });
      }
      return send(message, options);
    };
    return t;
  };

  it("classifies only an unknown-session answer as session expiry", () => {
    expect(
      isSessionExpired(Object.assign(new Error("Streamable HTTP error: Error POSTing to endpoint: x"), { code: 404 })),
    ).toBe(true);
    expect(
      isSessionExpired(
        new Error("HSP TRANSPORT: Streamable HTTP error: Error POSTing to endpoint: session not found\n"),
      ),
    ).toBe(true);
    expect(
      isSessionExpired(
        Object.assign(new Error("Streamable HTTP error: Error POSTing to endpoint: bad"), { code: 500 }),
      ),
    ).toBe(false);
    expect(isSessionExpired(new Error("error 30043: quote expired"))).toBe(false);
  });

  it("opens exactly one new session and resends the call once; the dead session's request never reached a tool", async () => {
    const mock = newMock();
    const first = { expired: false, rejected: 0 };
    const factories = [await fakeServerPair(mock), await fakeServerPair(mock)];
    let opened = 0;
    const transport = new McpTransport({
      transportFactory: () => {
        const f = factories[opened++];
        if (!f) throw new Error("a third session was opened");
        return opened === 1 ? expiring(f(), first) : f();
      },
    });
    const hsp = new HspAdapter(transport);
    expect((await hsp.getChainConfig()).networks.length).toBeGreaterThan(0);
    first.expired = true; // the server forgets the session while the coordinator idles
    const cfg = await hsp.getChainConfig();
    expect(cfg.tokens.some((t) => t.address.toLowerCase() === TOKEN.toLowerCase())).toBe(true);
    expect(first.rejected).toBe(1);
    expect(opened).toBe(2);
    await transport.close();
  });

  it("does not loop: a second session failure is thrown unchanged", async () => {
    const mock = newMock();
    const states = [
      { expired: false, rejected: 0 },
      { expired: true, rejected: 0 },
    ];
    const factories = [await fakeServerPair(mock), await fakeServerPair(mock)];
    let opened = 0;
    const transport = new McpTransport({
      transportFactory: () => {
        const i = opened++;
        const f = factories[i];
        if (!f) throw new Error("a third session was opened");
        return expiring(f(), states[i] as { expired: boolean; rejected: number });
      },
    });
    const hsp = new HspAdapter(transport);
    await hsp.getChainConfig();
    (states[0] as { expired: boolean }).expired = true;
    await expect(hsp.getChainConfig()).rejects.toThrow(/session not found/);
    expect(opened).toBe(2);
    expect(states[0]?.rejected).toBe(1);
    expect(states[1]?.rejected).toBe(1);
  });
});
