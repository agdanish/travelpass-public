import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type Services } from "../../services/node/src/app";
import type { Runtime } from "../../services/node/src/runtime";
import { Store } from "../../services/node/src/store";
import { ApiError, IntegrationClient } from "../integration-client";

let server: Server | undefined;
let store: Store | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server?.close((e) => (e ? reject(e) : resolve())));
  store?.db.close();
  server = undefined;
  store = undefined;
});

async function launch(mode: "mock" | "mcp" = "mock") {
  store = new Store();
  let started = 0;
  const rt = {
    baseUrl: "http://127.0.0.1",
    address: () => "0x0000000000000000000000000000000000000001",
    hsp: { mode, health: async () => ({ ok: true }) },
    keys: { tokens: { approver: "test-token" } },
    env: { APPROVAL_MODE: "human" },
    ledger: { chainId: 31337, deployment: { registry: "0x0000000000000000000000000000000000000001" } },
    settlement: { chainId: 31337 },
    store,
  } as unknown as Runtime;
  const services = {
    nodes: {},
    vendors: {},
    runner: { start: () => ({ flowId: `flow-${++started}`, flowIds: [`flow-${started}`] }) },
  } as unknown as Services;
  server = createServer(createApp(rt, services));
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing listener address");
  return { url: `http://127.0.0.1:${address.port}`, started: () => started };
}

describe("external integration client against node HTTP API", () => {
  it("authenticates, creates once per idempotency key, and reports conflicting reuse", async () => {
    const target = await launch();
    const bad = new IntegrationClient(target.url, "wrong-token");
    await expect(bad.startSandboxScenario("S1", "key-1")).rejects.toMatchObject({ status: 401 });
    const client = new IntegrationClient(target.url, "test-token");
    const first = await client.startSandboxScenario("S1", "key-1");
    const second = await client.startSandboxScenario("S1", "key-1");
    expect(second).toEqual(first);
    expect(target.started()).toBe(1);
    await expect(client.startSandboxScenario("S2", "key-1")).rejects.toMatchObject({ status: 409 });
  });

  it("refuses to create a flow when the remote reports live HSP mode", async () => {
    const target = await launch("mcp");
    await expect(new IntegrationClient(target.url, "test-token").startSandboxScenario("S1", "key-2")).rejects.toThrow(
      "sandbox",
    );
    expect(target.started()).toBe(0);
  });

  it("preserves HTTP error status and does not turn a missing proof into success", async () => {
    const target = await launch();
    const client = new IntegrationClient(target.url, "test-token");
    await expect(client.flow("missing")).rejects.toBeInstanceOf(ApiError);
    await expect(client.flow("missing")).rejects.toMatchObject({ status: 404 });
    await expect(client.proof("missing")).rejects.toMatchObject({ status: 404 });
  });

  it("rejects arbitrary intent fields instead of silently running a different payment", async () => {
    const target = await launch();
    for (const body of [
      { scenario: "S1", payee: "0x0000000000000000000000000000000000000002", amount: "1" },
      { scenario: "S1", goal: "x".repeat(201) },
      { scenario: "S1", goal: 12 },
      ["S1"],
    ]) {
      const response = await fetch(`${target.url}/api/flows`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-token" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
    expect(target.started()).toBe(0);
  });

  it("rejects remote plaintext credentials and URL credentials", () => {
    expect(() => new IntegrationClient("http://example.com", "token")).toThrow();
    expect(() => new IntegrationClient("https://name:password@example.com", "token")).toThrow();
  });

  it("runs the example as a separate process against the real HTTP route", async () => {
    const target = await launch();
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "scripts/integration-client.ts", "health"],
      {
        env: { ...process.env, TRAVELPASS_URL: target.url, TRAVELPASS_APPROVER_TOKEN: "test-token" },
      },
    );
    expect(JSON.parse(stdout)).toMatchObject({ mode: "sandbox", hspMode: "mock" });
  });
});
