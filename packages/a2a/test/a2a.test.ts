import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { A2AClient, a2aRouter, buildAgentCard, X402_EXTENSION_URI } from "../src/index";

describe("A2A v1.0 over JSON-RPC (@a2a-js/sdk)", () => {
  let server: ReturnType<ReturnType<typeof express>["listen"]>;
  let base = "";
  let calls = 0;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a2a/agents/kowloon`;
    const card = buildAgentCard({
      name: "Kowloon Data Labs agent (fictional)",
      description: "Sells datasets",
      url: base,
      skills: [{ id: "quote", name: "Quote", description: "Quote a dataset" }],
      travelpassExtUri: "https://example.test/ext",
      travelpass: {
        institutionId: "HARBOUR-HK",
        agentAddress: "0x0000000000000000000000000000000000000001",
        registry: { chainId: 31337, address: "0x0000000000000000000000000000000000000002" },
        travelRuleThresholdUsd: "0",
        kya: true,
      },
      x402: true,
    });
    app.use(
      "/a2a/agents/kowloon",
      a2aRouter(card, async (i) => {
        calls++;
        if (i.metadata["travelpass.intent"]) {
          return {
            state: "input-required",
            metadata: { "x402.payment.status": "payment-required" },
            data: { sku: "x" },
          };
        }
        return {
          state: "completed",
          metadata: { "x402.payment.status": "payment-completed", seenTask: i.existingTask?.id ?? null },
          artifacts: [{ name: "dataset", description: "fictional", data: { rows: 3 } }],
        };
      }),
    );
  });

  afterAll(() => {
    server.close();
  });

  it("serves the Agent Card with both extensions", async () => {
    const card = await new A2AClient().card(base);
    expect(card.name).toContain("(fictional)");
    expect(card.capabilities?.extensions.map((e) => e.uri)).toEqual(["https://example.test/ext", X402_EXTENSION_URI]);
    expect(card.supportedInterfaces[0]?.protocolBinding).toBe("JSONRPC");
  });

  it("runs a multi-turn task: input-required → completed with an artifact", async () => {
    const c = new A2AClient();
    const first = await c.send(base, { metadata: { "travelpass.intent": { sku: "x", maxUsd: "1.00" } } });
    expect(first.state).toBe("input-required");
    expect(first.metadata["x402.payment.status"]).toBe("payment-required");
    expect(first.data).toEqual({ sku: "x" });
    const second = await c.send(base, {
      metadata: { "travelpass.status": "paid" },
      taskId: first.taskId,
      contextId: first.contextId,
    });
    expect(second.state).toBe("completed");
    expect(second.taskId).toBe(first.taskId);
    expect(second.metadata.seenTask).toBe(first.taskId);
    expect(c.artifactData(second.task)).toEqual([{ rows: 3 }]);
    expect(calls).toBe(2);
  });
});
