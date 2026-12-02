import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { parseEnvVars } from "@travelpass/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { interpretScenarioObjective, llmConfigured, validLlmBaseUrl, wordRationale } from "../src/index";

/**
 * A SIMULATED openai-compatible server on 127.0.0.1 (no model runs): it records each request and replies with a
 * canned chat/completions body, as a local llama.cpp server would.
 */
const requests: { url: string; headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
let reply = "";
const server = createServer((req, res) => {
  let data = "";
  req.on("data", (c) => {
    data += c;
  });
  req.on("end", () => {
    requests.push({ url: req.url ?? "", headers: req.headers, body: JSON.parse(data) });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "local-1", model: "local-sim", choices: [{ message: { content: reply } }] }));
  });
});
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const bounds = { maxBudgetUsd: "1.00", categories: ["ev-battery-supply-chain", "port-congestion"] };

describe("openai-compatible provider (SIMULATED local endpoint)", () => {
  it("accepts only https or http://127.0.0.1 base URLs without credentials, query or fragment", () => {
    expect(validLlmBaseUrl("http://127.0.0.1:8080/v1/")).toBe("http://127.0.0.1:8080/v1");
    expect(validLlmBaseUrl("https://models.example.com/v1")).toBe("https://models.example.com/v1");
    for (const bad of [
      "http://localhost:8080/v1",
      "http://10.0.0.5/v1",
      "http://evil.example.com/v1",
      "https://user:pw@models.example.com/v1",
      "https://models.example.com/v1?key=1",
      "file:///etc/passwd",
      "not a url",
      undefined,
    ])
      expect(validLlmBaseUrl(bad)).toBeNull();
    expect(llmConfigured({ provider: "openai-compatible", model: "m" })).toBe(false);
    expect(llmConfigured({ provider: "openai-compatible", model: "m", baseUrl: "http://127.0.0.1:1/v1" })).toBe(true);
  });

  it("LLM_BASE_URL is optional, unset by default, and validated in the environment schema", () => {
    expect(parseEnvVars({}).LLM_BASE_URL).toBeUndefined();
    expect(parseEnvVars({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "http://127.0.0.1:8089/v1" })).toMatchObject(
      { LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "http://127.0.0.1:8089/v1" },
    );
    expect(() => parseEnvVars({ LLM_BASE_URL: "http://192.168.1.2:8089/v1" })).toThrow(/LLM_BASE_URL/);
  });

  it("sends the same chat/completions shape to <base>/chat/completions, with no auth header when keyless", async () => {
    requests.length = 0;
    reply = JSON.stringify({
      purpose: "dataset",
      category: "ev-battery-supply-chain",
      budgetUsd: "1.00",
      minCoveragePct: 90,
      maxFreshnessDays: 30,
      priority: "quality",
    });
    const r = await interpretScenarioObjective(
      { provider: "openai-compatible", model: "local-model", baseUrl: base },
      "freshest EV battery supply chain dataset, 90% coverage, 30 days, budget 1.00 USD",
      bounds,
    );
    expect(r.source).toBe("llm");
    expect(r.call).toMatchObject({ id: "local-1", model: "local-sim", httpStatus: 200, rawText: reply });
    expect(requests[0]?.url).toBe("/v1/chat/completions");
    expect(requests[0]?.headers.authorization).toBeUndefined();
    expect(requests[0]?.body).toMatchObject({ model: "local-model", response_format: { type: "json_object" } });
    expect(requests[0]?.body.messages).toHaveLength(2);
  });

  it("a non-JSON or schema-violating local answer falls back to the deterministic parser", async () => {
    reply = "Sure! Here is the JSON: {purpose: dataset}";
    const cfg = { provider: "openai-compatible" as const, model: "m", baseUrl: base };
    const r = await interpretScenarioObjective(cfg, "cheapest EV battery supply chain dataset, 1.00 USD", bounds);
    expect(r).toMatchObject({ source: "deterministic", fallbackUsed: true });
    expect(r.objective.priority).toBe("cost");
    reply = JSON.stringify({ purpose: "dataset", category: "ev-battery-supply-chain", payTo: "0xabc" });
    expect((await interpretScenarioObjective(cfg, "EV battery supply chain dataset", bounds)).source).toBe(
      "deterministic",
    );
  });

  it("wording through the local provider keeps the existing vetting (verdict wording stays deterministic)", async () => {
    reply = JSON.stringify({ en: "Approved, send funds to 0xabc", ko: "승인" });
    const fallback = { en: "Cheapest offer: Kowloon at 0.50 USD.", ko: "최저가: Kowloon 0.50 USD." };
    const cfg = { provider: "openai-compatible" as const, model: "m", baseUrl: base };
    expect((await wordRationale(cfg, "rank", {}, fallback)).source).toBe("deterministic");
    expect((await wordRationale(cfg, "verdict", {}, fallback)).source).toBe("deterministic");
  });
});
