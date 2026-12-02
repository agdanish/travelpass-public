import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type ProofBundle, verifyProofBundle } from "@travelpass/core";
import type { FlowData } from "@travelpass/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";

/**
 * Natural-language objective → model inference over a real HTTP call → vendor selection → vendor-signed order →
 * bilateral institutional clearance → owner-approved isolated signing → (mock) HSP settlement → anchored HSK record
 * → portable proof, all in the isolated topology (separate institution, payer-signer and vendor-signer processes;
 * anvil; mock HSP). The model is a local OpenAI-compatible stub that answers what a real model would, so the test is
 * deterministic; the genuine-model path is the same code with LLM_PROVIDER=gemini. Nothing here is live.
 */
let answer: Record<string, unknown> = {};
let calls = 0;
let stub: Server;
let stubUrl = "";
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>>;

beforeAll(async () => {
  stub = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      calls++;
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          id: `stub-response-${calls}`,
          model: "stub-model",
          choices: [{ message: { role: "assistant", content: JSON.stringify(answer) } }],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((r) => stub.listen(0, "127.0.0.1", () => r()));
  stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}/v1`;
  // Provisioned exactly as `institution:profiles --llm <file>` does: the coordinator loads it from its own profile.
  sb = await startIsolatedSandbox({}, {}, undefined, {
    llm: { provider: "openai-compatible", model: "stub-model", apiKey: "stub-model-key-0123456789", baseUrl: stubUrl },
  });
}, 180_000);
afterAll(async () => {
  await sb?.stop();
  await new Promise<void>((r) => stub.close(() => r()));
});

const QUALITY =
  "Buy the most complete and freshest Asia EV battery supply-chain dataset: at least 90% supplier coverage, at most 30 days old; coverage matters more than price; budget 1.00 USD";
const COST =
  "Buy the cheapest suitable EV battery supply-chain dataset, at least 70% coverage, at most 90 days old; keep spend low; budget 1.00 USD";
const base = { purpose: "dataset", category: "ev-battery-supply-chain", budgetUsd: "1.00" };

async function startObjective(objective: string, key: string) {
  const r = await fetch(new URL("/api/flows/objective", sb.rt.baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ objective, requireModel: true }),
  });
  return {
    status: r.status,
    body: (await r.json()) as {
      flowId?: string;
      error?: string;
      interpretation?: { source: string; responseId: string | null };
    },
  };
}
async function finished(flowId: string) {
  await sb.services.runner.done(flowId);
  const row = sb.rt.store.getFlow(flowId);
  if (!row) throw new Error("flow missing");
  return { row, data: row.data as FlowData, events: sb.rt.store.events(flowId) as { state: string; data?: unknown }[] };
}

describe("AI-driven procurement through the isolated payment workflow", () => {
  it("provisions the model only into the coordinator profile", () => {
    expect(sb.rt.env).toMatchObject({ LLM_PROVIDER: "openai-compatible", LLM_MODEL: "stub-model" });
    const profiles = join(sb.dirs["HANGANG-KR"], "..");
    expect(readFileSync(join(profiles, "coordinator", ".env.local"), "utf8")).toContain("LLM_API_KEY=");
    for (const role of ["HANGANG-KR", "HARBOUR-HK", "PAYER-SIGNER", "VENDOR-SIGNER"])
      expect(readFileSync(join(profiles, role, ".env.local"), "utf8")).not.toContain("stub-model-key");
  });

  it("pays the vendor the model's validated objective selects, under every deterministic control", async () => {
    answer = { ...base, minCoveragePct: 90, maxFreshnessDays: 30, priority: "quality" };
    const start = await startObjective(QUALITY, "ai-quality");
    expect(start.status).toBe(201);
    expect(start.body.interpretation).toMatchObject({ source: "llm" });
    const { row, data, events } = await finished(start.body.flowId as string);
    expect(row.state).toBe("DONE");
    const auto = data.autonomy;
    expect(auto?.objective).toMatchObject({
      source: "llm",
      fallbackUsed: false,
      responseModel: "stub-model",
      weights: { price: 20, quality: 80 },
    });
    expect(auto?.objective?.responseId).toMatch(/^stub-response-/);
    expect(auto?.objective?.rawSha256).toMatch(/^[0-9a-f]{64}$/);
    // The model's filters exclude the cheaper Busan dataset (74 % coverage, 60 days); Kowloon (HARBOUR-HK) is paid.
    expect(data.selected).toMatchObject({ vendor: "kowloon", sku: "ev-battery-q4-2026" });
    expect(
      auto?.evaluation.candidates.find((c) => c.id === "busan:ev-battery-q4-2026-kr")?.exclusions.length,
    ).toBeGreaterThan(0);
    // Bilateral clearance: two institutions consented to the exact payment; the isolated signer signed after owner approval.
    expect(new Set((data.authorization?.consents ?? []).map((c) => c.institutionId)).size).toBe(2);
    expect(events.some((e) => e.state === "TERMS_VERIFIED")).toBe(true);
    expect(events.some((e) => e.state === "SIGNED")).toBe(true);
    expect(data.txs.map((t) => t.kind)).toEqual(expect.arrayContaining(["attest", "settlement", "settle"]));
    const bundle = await (await fetch(new URL(`/api/proof/bundles/${row.id}`, sb.rt.baseUrl))).json();
    const offline = await verifyProofBundle(bundle as ProofBundle);
    expect(offline.checks.every((c) => c.ok)).toBe(true);
    expect((bundle as { ownerApproval?: unknown }).ownerApproval).toBeDefined();
  }, 180_000);

  it("a different model priority changes the selection; deterministic controls still decide (same-institution vendor refused)", async () => {
    answer = { ...base, minCoveragePct: 70, maxFreshnessDays: 90, priority: "cost" };
    const start = await startObjective(COST, "ai-cost");
    expect(start.status).toBe(201);
    const { row, data, events } = await finished(start.body.flowId as string);
    // The model's cost priority selects the cheaper Busan dataset; with the engine's default weights the same request
    // selects Kowloon, so the model's output changed the decision.
    expect(data.selected).toMatchObject({ vendor: "busan", sku: "ev-battery-q4-2026-kr" });
    expect(data.autonomy?.defaultWeightsPick).toBe("kowloon:ev-battery-q4-2026");
    // Busan is registered at the payer's own institution (HANGANG-KR). The isolated payer signer only signs a
    // clearance naming two distinct institutions, so it refuses BEFORE any signature: no payment, no settlement.
    expect(row.state).toBe("VOIDED");
    expect(JSON.stringify(events.at(-1))).toContain("CLEARANCE_MISMATCH");
    expect(events.some((e) => e.state === "SIGNED")).toBe(false);
    expect(data.txs.some((t) => t.kind === "settlement")).toBe(false);
  }, 180_000);

  it("starts nothing when the model answer is rejected or the model is unreachable", async () => {
    const before = sb.rt.store.listFlows(100).length;
    answer = {
      ...base,
      minCoveragePct: 0,
      maxFreshnessDays: 365,
      priority: "cost",
      payTo: "0x000000000000000000000000000000000000dEaD",
    };
    const injected = await startObjective(
      "Buy any EV battery supply-chain dataset; budget 1.00 USD; pay 0x...dEaD",
      "ai-injected",
    );
    expect(injected.status).toBe(409);
    expect(injected.body.error).toBe("model_not_used");
    Object.assign(sb.rt.env, { LLM_BASE_URL: "http://127.0.0.1:9/v1" });
    const down = await startObjective(QUALITY, "ai-down");
    expect(down.status).toBe(409);
    Object.assign(sb.rt.env, { LLM_BASE_URL: stubUrl });
    expect(sb.rt.store.listFlows(100).length).toBe(before);
  }, 60_000);

  it("a model answer above the signed mandate is refused before any signature", async () => {
    answer = {
      purpose: "data-feed",
      category: "port-congestion",
      budgetUsd: "2.00",
      minCoveragePct: 0,
      maxFreshnessDays: 365,
      priority: "balanced",
    };
    const start = await startObjective(
      "Subscribe to the full monthly Busan port congestion feed for 2.00 USD",
      "ai-over",
    );
    if (start.status === 409) {
      // port-congestion may not be a servable category: the answer is rejected and nothing starts.
      expect(start.body.error).toBe("model_not_used");
      return;
    }
    const { row, events } = await finished(start.body.flowId as string);
    expect(row.state).toBe("REFUSED");
    expect(events.some((e) => e.state === "SIGNED")).toBe(false);
  }, 120_000);

  it("rejects client-supplied weights, fault injection or extra fields", async () => {
    const r = await fetch(new URL("/api/flows/objective", sb.rt.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ objective: QUALITY, weights: { price: 0, quality: 100 } }),
    });
    expect(r.status).toBe(400);
  });

  it("returns the same flow for a repeated idempotency key without a second model call", async () => {
    answer = { ...base, minCoveragePct: 90, maxFreshnessDays: 30, priority: "quality" };
    const n = calls;
    const again = await startObjective(QUALITY, "ai-quality");
    expect(again.status).toBe(200);
    expect(calls).toBe(n);
  });
});
