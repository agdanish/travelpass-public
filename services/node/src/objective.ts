import { createHash } from "node:crypto";
import {
  interpretScenarioObjective,
  type LlmConfig,
  type ObjectiveBounds,
  procurementFromObjective,
} from "@travelpass/ai";
import type { ObjectiveProvenance, ProcurementRequest } from "./flow";
import type { Runtime } from "./runtime";
import { AGENTS } from "./world";

/**
 * Natural-language objective → bounded model interpretation → PROCURE request.
 *
 * The model (the existing @travelpass/ai integration, e.g. Gemini) only PROPOSES six strictly validated fields:
 * purpose, category, budget, minimum coverage, maximum freshness and a commercial priority. Deterministic code maps
 * the priority to scoring weights (PRIORITY_WEIGHTS) and builds the request. Nothing here can name a payee, set an
 * amount to pay, approve, sign or change the mandate: the autonomous flow then applies the signed mandate, the
 * procurement budget ceiling, registry checks, the vendor-signed order, bilateral institutional clearance, the
 * owner's typed and EIP-712 approvals and verify-before-sign exactly as for any other flow.
 */
export const OBJECTIVE_MAX_CHARS = 500;

export function objectiveBounds(rt: Runtime): ObjectiveBounds {
  const categories = [
    ...new Set(
      Object.values(AGENTS)
        .flatMap((a) => a.offers)
        .map((o) => o.category)
        .filter((c): c is string => typeof c === "string"),
    ),
  ].sort();
  return { maxBudgetUsd: rt.procurementMandate.authority.maxPerPaymentUsd, categories };
}

export function llmConfigOf(rt: Runtime): LlmConfig {
  return {
    provider: rt.env.LLM_PROVIDER as LlmConfig["provider"],
    ...(rt.env.LLM_MODEL ? { model: rt.env.LLM_MODEL } : {}),
    ...(rt.env.LLM_API_KEY ? { apiKey: rt.env.LLM_API_KEY } : {}),
    ...(rt.env.LLM_BASE_URL ? { baseUrl: rt.env.LLM_BASE_URL } : {}),
  };
}

export type ObjectiveResult = { request: ProcurementRequest; provenance: ObjectiveProvenance };

export async function procurementFromText(
  rt: Runtime,
  text: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ObjectiveResult> {
  const cfg = llmConfigOf(rt);
  const started = Date.now();
  const interp = await interpretScenarioObjective(cfg, text, objectiveBounds(rt), fetchImpl);
  const { request, weights } = procurementFromObjective(interp.objective);
  const raw = interp.call?.rawText ?? null;
  const provenance: ObjectiveProvenance = {
    text,
    source: interp.source,
    fallbackUsed: interp.fallbackUsed,
    note: interp.note,
    provider: cfg.provider,
    requestedModel: cfg.model ?? null,
    responseModel: interp.call?.model ?? null,
    responseId: interp.call?.id ?? null,
    httpStatus: interp.call?.httpStatus ?? null,
    rawText: raw === null ? null : raw.slice(0, 2000),
    rawSha256: raw === null ? null : createHash("sha256").update(raw).digest("hex"),
    structured: { ...interp.objective },
    validation: interp.validation,
    weights,
    at: new Date(started).toISOString(),
    durationMs: Date.now() - started,
  };
  const reference = `OBJECTIVE-${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
  return {
    request: { ...request, purpose: interp.objective.purpose, reference, weights, objective: provenance },
    provenance,
  };
}

/** True only when the model's own validated answer drove the request (not the deterministic fallback). */
export const modelDriven = (p: ObjectiveProvenance) =>
  p.source === "llm" && !p.fallbackUsed && p.validation.ok && p.responseId !== null;
