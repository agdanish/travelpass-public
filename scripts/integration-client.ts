import { pathToFileURL } from "node:url";

export class ApiError extends Error {
  constructor(public readonly status: number) {
    super(`TravelPass API returned HTTP ${status}; inspect the server-side audit log`);
  }
}

/** Example client, not an institutional custody or production API SDK. */
export class IntegrationClient {
  private readonly base: URL;
  constructor(
    baseUrl: string,
    private readonly approverToken: string,
    /** Separate credential for the payment-intent API; it can never answer a human approval. */
    private readonly integratorToken = "",
    private readonly timeoutMs = 10_000,
  ) {
    this.base = new URL(baseUrl);
    if (
      this.base.username ||
      this.base.password ||
      this.base.pathname !== "/" ||
      this.base.search ||
      this.base.hash ||
      (this.base.protocol !== "https:" &&
        !(this.base.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(this.base.hostname)))
    )
      throw new Error("Use a root HTTPS URL without credentials, or HTTP on loopback only");
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error("Invalid request timeout");
  }

  private async request(
    path: string,
    options: { method?: "GET" | "POST"; body?: unknown; key?: string; role?: "approver" | "integrator" } = {},
  ) {
    const headers: Record<string, string> = { accept: "application/json" };
    const token = options.role === "integrator" ? this.integratorToken : this.approverToken;
    if (token) headers.authorization = `Bearer ${token}`;
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.key) headers["idempotency-key"] = options.key;
    const response = await fetch(new URL(path, this.base), {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new ApiError(response.status);
    return (await response.json()) as unknown;
  }

  health() {
    return this.request("/health");
  }
  flow(id: string) {
    return this.request(`/api/flows/${encodeURIComponent(id)}`);
  }
  proof(id: string) {
    return this.request(`/api/proof/bundles/${encodeURIComponent(id)}`);
  }
  reconcile(id: string) {
    return this.request(`/api/flows/${encodeURIComponent(id)}/reconcile`);
  }

  intentStatus(id: string) {
    return this.request(`/api/v1/payment-intents/${encodeURIComponent(id)}`);
  }

  /** Submits a registered-catalogue payment intent to a mock sandbox only; never answers human approvals. */
  async submitSandboxIntent(
    intent: { vendor: string; sku: string; purpose: string; maxUsd: string; reference: string },
    key: string,
  ) {
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(key)) throw new Error("A valid idempotency key is required");
    const health = (await this.health()) as { mode?: unknown; hspMode?: unknown };
    if (health.mode !== "sandbox" || health.hspMode !== "mock") throw new Error("A mock HSP sandbox is required");
    return this.request("/api/v1/payment-intents", { method: "POST", body: intent, key, role: "integrator" });
  }

  /** Never creates a live flow or answers human signing/submission approvals. */
  async startSandboxScenario(scenario: "S1" | "S2" | "S3" | "S5" | "S5b", key: string) {
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(key)) throw new Error("A valid idempotency key is required");
    const health = (await this.health()) as { mode?: unknown; hspMode?: unknown };
    if (health.mode !== "sandbox" || health.hspMode !== "mock") throw new Error("A mock HSP sandbox is required");
    return this.request("/api/flows", { method: "POST", body: { scenario }, key });
  }
}

async function main() {
  const [command, arg, key, ...rest] = process.argv.slice(2);
  const client = new IntegrationClient(
    process.env.TRAVELPASS_URL ?? "http://127.0.0.1:4000",
    process.env.TRAVELPASS_APPROVER_TOKEN ?? "",
    process.env.TRAVELPASS_INTEGRATOR_TOKEN ?? "",
  );
  let result: unknown;
  if (command === "health") result = await client.health();
  else if (command === "flow" && arg) result = await client.flow(arg);
  else if (command === "proof" && arg) result = await client.proof(arg);
  else if (command === "reconcile" && arg) result = await client.reconcile(arg);
  else if (command === "intent-status" && arg) result = await client.intentStatus(arg);
  else if (command === "intent" && arg && key && rest.length === 4) {
    const [purpose, maxUsd, reference, idempotencyKey] = rest as [string, string, string, string];
    result = await client.submitSandboxIntent({ vendor: arg, sku: key, purpose, maxUsd, reference }, idempotencyKey);
  } else if (command === "start-sandbox" && arg && key && ["S1", "S2", "S3", "S5", "S5b"].includes(arg))
    result = await client.startSandboxScenario(arg as "S1" | "S2" | "S3" | "S5" | "S5b", key);
  else
    throw new Error(
      "Usage: health | flow <id> | proof <id> | reconcile <id> | start-sandbox <scenario> <idempotency-key> | intent <vendor> <sku> <purpose> <maxUsd> <reference> <idempotency-key> | intent-status <id>",
    );
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Request failed"}\n`);
    process.exitCode = 1;
  });
