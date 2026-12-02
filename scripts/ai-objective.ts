/**
 * Records ONE genuine model-driven procurement interpretation, without revealing the API key.
 *
 *   pnpm ai:objective --secrets ~/tp-ai/.env.local --out ~/tp-verify-work/model-run.json \
 *     [--objective "..."] [--max-budget 1.00] [--categories ev-battery,port-congestion]
 *
 * The secrets file holds LLM_PROVIDER (github-models | openai | anthropic | gemini), LLM_MODEL and LLM_API_KEY; it must be
 * mode 600. Exit 0: the model answered and its proposal was accepted within bounds. Exit 3: the run fell back to the
 * deterministic parser (the evidence says why; this is NOT a model run). Exit 1: configuration error.
 * The model is advisory only; this command never signs, pays, approves or contacts any payment service.
 */
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";
import type { LlmConfig } from "@travelpass/ai";
import { DEFAULT_OBJECTIVE_BOUNDS, recordObjectiveRun } from "./lib/ai-evidence";

const { values } = parseArgs({
  options: {
    secrets: { type: "string" },
    out: { type: "string" },
    objective: {
      type: "string",
      default:
        "We need an hourly Busan port congestion feed, at least 80% berth coverage, data no older than 1 day, budget about 0.40 USD.",
    },
    "max-budget": { type: "string", default: DEFAULT_OBJECTIVE_BOUNDS.maxBudgetUsd },
    categories: { type: "string", default: DEFAULT_OBJECTIVE_BOUNDS.categories.join(",") },
  },
});

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

if (!values.secrets || !values.out) fail("--secrets <file> and --out <file> are required");
const mode = statSync(values.secrets).mode & 0o777;
if (process.platform !== "win32" && (mode & 0o077) !== 0)
  fail(`${values.secrets} must be mode 600 (is ${mode.toString(8)})`);
const env = parseEnv(readFileSync(values.secrets, "utf8"));
const provider = env.LLM_PROVIDER;
if (provider !== "github-models" && provider !== "openai" && provider !== "anthropic" && provider !== "gemini")
  fail("LLM_PROVIDER must be github-models, openai, anthropic or gemini");
if (!env.LLM_MODEL || !env.LLM_API_KEY) fail("LLM_MODEL and LLM_API_KEY must be set in the secrets file");
const cfg: LlmConfig = { provider, model: env.LLM_MODEL, apiKey: env.LLM_API_KEY };

const evidence = await recordObjectiveRun(cfg, values.objective as string, {
  maxBudgetUsd: values["max-budget"] as string,
  categories: (values.categories as string)
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean),
});
writeFileSync(values.out, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(
  JSON.stringify({
    out: values.out,
    provider: evidence.provider,
    requestedModel: evidence.requestedModel,
    providerModel: evidence.providerResponse?.model ?? null,
    responseId: evidence.providerResponse?.id ?? null,
    httpStatus: evidence.providerResponse?.httpStatus ?? null,
    source: evidence.result.source,
    note: evidence.result.note,
    objective: evidence.result.objective,
    modelExecuted: evidence.modelExecuted,
  }),
);
process.exit(evidence.modelExecuted ? 0 : 3);
