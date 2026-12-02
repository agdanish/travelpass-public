/**
 * Runs the three AI procurement scenarios (A cost, B quality/freshness, C outside the mandate) and records evidence.
 *
 *   pnpm ai:scenarios --secrets ~/tp-ai/.env.local --out ~/tp-verify-work/ai-scenarios.json
 *   pnpm ai:scenarios --deterministic --out docs/release/AI_SCENARIOS_DETERMINISTIC.json
 *   pnpm ai:scenarios --secrets <local.env> --out <file> --model-file <gguf> --runtime "llama-cpp-python 0.3.38"
 *
 * The secrets file (mode 600) holds LLM_PROVIDER (github-models | openai | anthropic | openai-compatible | gemini), LLM_MODEL,
 * LLM_API_KEY (not needed for a local openai-compatible server), LLM_BASE_URL (openai-compatible only: https or
 * http://127.0.0.1) and optionally LLM_TIMEOUT_MS. The API key is never written to the evidence.
 * Exit 0: all three scenarios used the model's validated answer. Exit 3: at least one fell back to the
 * deterministic parser (always the case with --deterministic). Exit 1: configuration error.
 * Never contacts HSP, never signs, never pays, never writes to a chain.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { basename } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { type LlmConfig, validLlmBaseUrl } from "@travelpass/ai";
import { runScenarios, sha256File } from "./lib/ai-scenarios";

const { values } = parseArgs({
  options: {
    secrets: { type: "string" },
    out: { type: "string" },
    deterministic: { type: "boolean", default: false },
    "model-file": { type: "string" },
    runtime: { type: "string" },
  },
});

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

if (!values.out) fail("--out <file> is required");
let cfg: LlmConfig = { provider: "none" };
if (values.deterministic) {
  if (values.secrets) fail("--deterministic takes no --secrets");
} else {
  if (!values.secrets) fail("--secrets <file> is required (or --deterministic)");
  const mode = statSync(values.secrets).mode & 0o777;
  if (process.platform !== "win32" && (mode & 0o077) !== 0)
    fail(`${values.secrets} must be mode 600 (is ${mode.toString(8)})`);
  const env = parseEnv(readFileSync(values.secrets, "utf8"));
  const provider = env.LLM_PROVIDER;
  if (
    provider !== "github-models" &&
    provider !== "openai" &&
    provider !== "anthropic" &&
    provider !== "openai-compatible" &&
    provider !== "gemini"
  )
    fail("LLM_PROVIDER must be github-models, openai, anthropic, openai-compatible or gemini");
  if (!env.LLM_MODEL) fail("LLM_MODEL must be set in the secrets file");
  if (provider === "openai-compatible") {
    if (!validLlmBaseUrl(env.LLM_BASE_URL))
      fail("LLM_BASE_URL must be https or http://127.0.0.1 for openai-compatible");
  } else if (!env.LLM_API_KEY) fail("LLM_API_KEY must be set in the secrets file");
  const timeoutMs = env.LLM_TIMEOUT_MS
    ? Number(env.LLM_TIMEOUT_MS)
    : provider === "openai-compatible"
      ? 180_000
      : provider === "gemini"
        ? 20_000
        : 30_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000) fail("LLM_TIMEOUT_MS must be an integer >= 1000");
  cfg = {
    provider,
    model: env.LLM_MODEL,
    ...(env.LLM_API_KEY ? { apiKey: env.LLM_API_KEY } : {}),
    ...(provider === "openai-compatible" ? { baseUrl: env.LLM_BASE_URL } : {}),
    timeoutMs,
  };
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const cpu = cpus();
const meta: Record<string, unknown> = {
  hardware: {
    cpuModel: cpu[0]?.model ?? null,
    logicalCpus: cpu.length,
    totalMemoryGiB: Math.round(totalmem() / 2 ** 30),
    gpu: "none used (CPU inference)",
  },
  node: process.version,
  workingTreeClean: git("status", "--porcelain").length === 0,
};
if (values.runtime) meta.runtime = values.runtime;
if (values["model-file"]) {
  const f = values["model-file"];
  meta.modelFile = { name: basename(f), bytes: statSync(f).size, sha256: sha256File(f) };
}

const evidence = await runScenarios(cfg, { releaseCommit: git("rev-parse", "HEAD"), meta });
const text = `${JSON.stringify(evidence, null, 2)}\n`;
if (cfg.apiKey && text.includes(cfg.apiKey)) fail("refusing to write evidence that contains the API key");
writeFileSync(values.out, text, { mode: 0o600 });
console.log(JSON.stringify({ out: values.out, modelExecuted: evidence.modelExecuted, summary: evidence.summary }));
process.exit(evidence.modelExecuted ? 0 : 3);
