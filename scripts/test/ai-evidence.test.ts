import { describe, expect, it } from "vitest";
import { recordObjectiveRun } from "../lib/ai-evidence";

const KEY = "placeholder-credential-never-recorded";
const bounds = { maxBudgetUsd: "1.00", categories: ["ev-battery", "port-congestion"] };
/** SIMULATED provider endpoints: no real model runs in tests. */
const openaiLike = (content: string, status = 200) =>
  (async () =>
    new Response(
      JSON.stringify({
        id: "chatcmpl-1",
        model: "provider-model-x",
        usage: { total_tokens: 42 },
        choices: [{ message: { content } }],
      }),
      { status },
    )) as typeof fetch;

describe("model-run evidence", () => {
  it("records the provider's response id, model and raw text, never the key", async () => {
    const answer = JSON.stringify({
      purpose: "data-feed",
      category: "port-congestion",
      budgetUsd: "0.40",
      minCoveragePct: 80,
      maxFreshnessDays: 1,
    });
    const ev = await recordObjectiveRun(
      { provider: "github-models", model: "m", apiKey: KEY },
      "hourly Busan congestion",
      bounds,
      openaiLike(answer),
    );
    expect(ev.modelExecuted).toBe(true);
    expect(ev.providerResponse).toMatchObject({
      endpointHost: "models.github.ai",
      httpStatus: 200,
      id: "chatcmpl-1",
      model: "provider-model-x",
      rawText: answer,
    });
    expect(ev.result.objective.budgetUsd).toBe("0.40");
    expect(JSON.stringify(ev)).not.toContain(KEY);
  });

  it("a rejected answer is recorded as a deterministic fallback, not a model run", async () => {
    const ev = await recordObjectiveRun(
      { provider: "openai", model: "m", apiKey: KEY },
      "port congestion feed",
      bounds,
      openaiLike(
        JSON.stringify({ purpose: "data-feed", category: "port-congestion", budgetUsd: "0.4", payTo: "0xabc" }),
      ),
    );
    expect(ev.modelExecuted).toBe(false);
    expect(ev.result.source).toBe("deterministic");
  });

  it("a provider error is not a model run", async () => {
    const ev = await recordObjectiveRun(
      { provider: "openai", model: "m", apiKey: KEY },
      "x",
      bounds,
      openaiLike("{}", 401),
    );
    expect(ev.modelExecuted).toBe(false);
    expect(ev.providerResponse?.httpStatus).toBe(401);
  });

  it("no model configured: nothing is called and nothing is claimed", async () => {
    const ev = await recordObjectiveRun({ provider: "none" }, "ev battery dataset", bounds);
    expect(ev.providerResponse).toBeNull();
    expect(ev.modelExecuted).toBe(false);
  });
});
