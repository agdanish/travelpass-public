import { createHash } from "node:crypto";
import { interpretProcurementObjective, type LlmConfig, type ObjectiveBounds } from "@travelpass/ai";

/** Categories the demo catalogue serves (`services/node/src/world.ts`) and the default per-payment mandate limit. */
export const DEFAULT_OBJECTIVE_BOUNDS: ObjectiveBounds = {
  maxBudgetUsd: "1.00",
  categories: ["ev-battery", "port-congestion"],
};

type Captured = { host: string; status: number; body: Record<string, unknown> | null };

/**
 * Runs one bounded objective interpretation and returns an evidence record of what the provider actually returned.
 * The record never contains the API key or request headers: only the endpoint host, HTTP status, the provider's own
 * response id, model and usage, the model's raw text, and the validated result. The model stays advisory: it can
 * propose a category and budget, which are schema-checked and clamped to the signed mandate; it cannot sign, pay,
 * approve or choose a payee.
 */
export async function recordObjectiveRun(
  cfg: LlmConfig,
  objectiveText: string,
  bounds: ObjectiveBounds = DEFAULT_OBJECTIVE_BOUNDS,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
) {
  const calls: Captured[] = [];
  const capturing = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const res = await fetchImpl(input, init);
    let body: Record<string, unknown> | null = null;
    try {
      body = (await res.clone().json()) as Record<string, unknown>;
    } catch {
      body = null;
    }
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ host: new URL(url).host, status: res.status, body });
    return res;
  }) as typeof fetch;

  const startedAt = now();
  const result = await interpretProcurementObjective(cfg, objectiveText, bounds, capturing);
  const call = calls[0];
  const body = call?.body ?? null;
  const rawText =
    cfg.provider === "anthropic"
      ? ((body?.content as { text?: string }[] | undefined)?.[0]?.text ?? null)
      : ((body?.choices as { message?: { content?: string } }[] | undefined)?.[0]?.message?.content ?? null);

  const evidence = {
    kind: "travelpass-model-run-v1",
    recordedAt: startedAt.toISOString(),
    authority: "advisory: proposes category and budget only; schema-validated and clamped to the signed mandate",
    provider: cfg.provider,
    requestedModel: cfg.model ?? null,
    request: { objective: objectiveText, bounds },
    providerResponse: call
      ? {
          endpointHost: call.host,
          httpStatus: call.status,
          id: typeof body?.id === "string" ? body.id : null,
          model: typeof body?.model === "string" ? body.model : null,
          usage: body?.usage ?? null,
          rawText,
          rawTextSha256: rawText === null ? null : createHash("sha256").update(rawText).digest("hex"),
        }
      : null,
    result: { source: result.source, note: result.note, objective: result.objective },
    modelExecuted: result.source === "llm" && call !== undefined && call.status >= 200 && call.status < 300,
  };
  if (cfg.apiKey && JSON.stringify(evidence).includes(cfg.apiKey))
    throw new Error("refusing to record evidence that contains the API key");
  return evidence;
}
