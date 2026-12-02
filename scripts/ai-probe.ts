/**
 * One bounded model call that checks an LLM settings file works for the AI-driven payment, before it is provisioned:
 *
 *   pnpm -s ai:probe --secrets ~/tp-source-1130/llm.env
 *
 * Uses exactly what the coordinator's objective entry point uses (interpretScenarioObjective, the controller's
 * objective text, the catalogue categories and the 1.00 USD mandate bound). Prints one JSON line with the outcome and
 * the provider's response id; never the key, never a request header. Exit 0 only when the model's own validated
 * answer was used (not the deterministic fallback); exit 2 otherwise; exit 1 on configuration errors.
 * It never signs, pays, approves or contacts a payment service.
 */
import { readFileSync, statSync } from "node:fs";
import { parseEnv } from "node:util";
import { interpretScenarioObjective, type LlmConfig, type ProviderError, sanitizeProviderError } from "@travelpass/ai";
import { AGENTS } from "../services/node/src/world";
import { arg } from "./lib";
import { AI_OBJECTIVE } from "./lib/deploy/stages-live";

try {
  const file = arg("secrets");
  if (!file) throw new Error("--secrets <llm.env> required");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("LLM file must have mode 600");
  const env = parseEnv(readFileSync(file, "utf8"));
  const cfg: LlmConfig = {
    provider: (env.LLM_PROVIDER ?? "none") as LlmConfig["provider"],
    ...(env.LLM_MODEL ? { model: env.LLM_MODEL } : {}),
    ...(env.LLM_API_KEY ? { apiKey: env.LLM_API_KEY } : {}),
    ...(env.LLM_BASE_URL ? { baseUrl: env.LLM_BASE_URL } : {}),
  };
  const categories = [
    ...new Set(
      Object.values(AGENTS)
        .flatMap((a) => a.offers)
        .map((o) => o.category)
        .filter((c): c is string => typeof c === "string"),
    ),
  ].sort();
  const started = Date.now();
  const r = await interpretScenarioObjective(cfg, AI_OBJECTIVE, { maxBudgetUsd: "1.00", categories });
  const modelDriven = r.source === "llm" && !r.fallbackUsed && r.validation.ok && !!r.call?.id;
  // On a Gemini failure, compare the OpenAI-compatible adapter with the native API using the same key, so the cause is
  // reported at once: each row is status, reasons and Google's message only (sanitized; never the key or a header).
  let diagnosis: Record<string, { http: number | null; error?: ProviderError | undefined }> | undefined;
  if (!modelDriven && cfg.provider === "gemini" && cfg.apiKey) {
    const host = "https://generativelanguage.googleapis.com";
    const model = cfg.model ?? "gemini-3.5-flash-lite";
    const ask = async (url: string, headers: Record<string, string>, body?: unknown) => {
      try {
        const res = await fetch(url, {
          method: body ? "POST" : "GET",
          headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(20_000),
        });
        const text = await res.text();
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          // not JSON
        }
        return { http: res.status, ...(res.ok ? {} : { error: sanitizeProviderError(json, cfg.apiKey) }) };
      } catch {
        return { http: null };
      }
    };
    const key = cfg.apiKey;
    diagnosis = {
      "native models list, x-goog-api-key": await ask(`${host}/v1beta/models?pageSize=1`, { "x-goog-api-key": key }),
      "native generateContent, x-goog-api-key": await ask(
        `${host}/v1beta/models/${model}:generateContent`,
        { "x-goog-api-key": key },
        {
          contents: [{ parts: [{ text: "Reply with the single word ok." }] }],
        },
      ),
      "openai-compatible, Bearer (minimal)": await ask(
        `${host}/v1beta/openai/chat/completions`,
        { authorization: `Bearer ${key}` },
        {
          model,
          messages: [{ role: "user", content: "Reply with the single word ok." }],
        },
      ),
    };
  }
  console.log(
    JSON.stringify({
      modelDriven,
      source: r.source,
      provider: cfg.provider,
      requestedModel: cfg.model ?? null,
      responseModel: r.call?.model ?? null,
      responseId: r.call?.id ?? null,
      httpStatus: r.call?.httpStatus ?? null,
      structured: r.objective,
      note: r.note,
      ...(r.call?.error ? { providerError: r.call.error } : {}),
      ...(diagnosis ? { diagnosis } : {}),
      durationMs: Date.now() - started,
    }),
  );
  process.exitCode = modelDriven ? 0 : 2;
} catch (error) {
  console.error(`ai:probe: ${(error as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
}
