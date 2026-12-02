import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import { repoRoot } from "./paths";

const empty = (v: unknown) => (v === "" ? undefined : v);
const opt = <T extends z.ZodType>(s: T) => z.preprocess(empty, s.optional());
const pk = opt(z.string().regex(/^0x[0-9a-fA-F]{64}$/, "expected 0x-prefixed 32-byte hex private key"));

export const EnvSchema = z
  .object({
    HSP_MODE: z.preprocess(empty, z.enum(["mock", "mcp"]).default("mock")),
    LEDGER_NETWORK: z.preprocess(empty, z.enum(["anvil", "hsk-testnet", "hsk-mainnet"]).default("anvil")),
    APPROVAL_MODE: z.preprocess(empty, z.enum(["interactive", "auto"]).default("interactive")),
    CONFIRM_MAINNET: opt(z.string()),

    HSP_MCP_URL: z.preprocess(empty, z.string().url().default("https://mcp-qa.hashkeymerchant.com/")),
    HSP_MERCHANT_NAME: z.preprocess(empty, z.string().default("")),
    HSP_MAX_FEE_USD: z.preprocess(
      empty,
      z
        .string()
        .regex(/^\d+(\.\d{1,6})?$/)
        .default("0.01"),
    ),
    HSP_MAX_RATE_SLIPPAGE_BPS: z.preprocess(empty, z.coerce.number().int().min(0).max(1000).default(100)),
    HSP_RECORD: z.preprocess(empty, z.string().default("1")),
    HSP_POLL_MS: z.preprocess(empty, z.coerce.number().int().min(10).default(15_000)),

    SETTLEMENT_CHAIN_ID: opt(z.coerce.number().int()),
    SETTLEMENT_RPC_URL: opt(z.string().url()),
    /** Same-chain fallback RPCs for historical receipts/logs (comma-separated, or "none"); see chains.ts. */
    SETTLEMENT_RPC_FALLBACK_URLS: opt(z.string()),
    /** "yes" only when the primary settlement RPC is the operator's own node (skips cross-source corroboration). */
    SETTLEMENT_RPC_TRUSTED_OWN_NODE: opt(z.enum(["yes", "no"])),
    LEDGER_RPC_URL: opt(z.string().url()),

    PORT: z.preprocess(empty, z.coerce.number().int().default(4000)),
    PUBLIC_BASE_URL: z.preprocess(empty, z.string().default("http://localhost:4000")),
    TRAVELPASS_EXT_URI: z.preprocess(
      empty,
      z.string().default("https://github.com/agdanish/travelpass-public/blob/main/docs/spec/a2a-travelpass-v1.md"),
    ),
    FX_USD_KRW_FALLBACK: opt(z.string().regex(/^\d+(\.\d+)?$/)),
    DATA_DIR: z.preprocess(empty, z.string().default("data")),

    LLM_PROVIDER: z.preprocess(
      empty,
      z.enum(["none", "github-models", "openai", "anthropic", "openai-compatible", "gemini"]).default("none"),
    ),
    LLM_MODEL: opt(z.string()),
    LLM_API_KEY: opt(z.string()),
    /** openai-compatible only (e.g. a local llama.cpp server): https, or http://127.0.0.1 only. Default unset. */
    LLM_BASE_URL: opt(
      z
        .string()
        .url()
        .refine((v) => {
          const u = new URL(v);
          return (
            !u.username &&
            !u.password &&
            !u.search &&
            !u.hash &&
            (u.protocol === "https:" || (u.protocol === "http:" && u.hostname === "127.0.0.1"))
          );
        }, "LLM_BASE_URL must be https or http://127.0.0.1, without credentials, query or fragment"),
    ),

    NEXAID_TEMPLATE_ID: opt(z.string()),
    NEXAID_CHAIN_ID: opt(z.coerce.number().int()),

    DEPLOYER_PK: pk,
    REGULATOR_PK: pk,
    INST_HANGANG_PK: pk,
    INST_HARBOUR_PK: pk,
    AGENT_PROCUREMENT_PK: pk,
    AGENT_KOWLOON_PK: pk,
    AGENT_SHADOW_PK: pk,
    AGENT_BUSAN_PK: pk,
    PRINCIPAL_MIRAE_PK: pk,
    PRINCIPAL_KOWLOON_PK: pk,
    PRINCIPAL_SHADOW_PK: pk,
    PRINCIPAL_BUSAN_PK: pk,
    ATTACKER_PK: pk,
    X25519_HANGANG_SK: pk,
    X25519_HARBOUR_SK: pk,
    X25519_REGULATOR_SK: pk,
    ADMIN_TOKEN: opt(z.string().min(16)),
    APPROVER_TOKEN: opt(z.string().min(16)),
    REGULATOR_TOKEN: opt(z.string().min(16)),
    /** External integrations (payment-intent API). Never accepted for human approvals. */
    INTEGRATOR_TOKEN: opt(z.string().min(16)),
  })
  .superRefine((env, ctx) => {
    if (env.APPROVAL_MODE === "auto" && env.HSP_MODE !== "mock") {
      ctx.addIssue({
        code: "custom",
        path: ["APPROVAL_MODE"],
        message: "APPROVAL_MODE=auto is only allowed with HSP_MODE=mock (a human approves every live payment)",
      });
    }
    if (env.HSP_MODE === "mcp" && env.HSP_MERCHANT_NAME.trim() === "") {
      ctx.addIssue({
        code: "custom",
        path: ["HSP_MERCHANT_NAME"],
        message: "HSP_MERCHANT_NAME must be the exact DoraHacks team name when HSP_MODE=mcp",
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

/** Reads .env.local (then .env) from the repo root without overriding variables already set in the shell. */
export function loadDotEnvFiles(root: string = repoRoot()): string[] {
  const loaded: string[] = [];
  for (const name of [".env.local", ".env"]) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    const parsed = parseEnv(readFileSync(file, "utf8"));
    for (const [k, v] of Object.entries(parsed)) if (process.env[k] === undefined) process.env[k] = v;
    loaded.push(file);
  }
  return loaded;
}

export function parseEnvVars(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const msg = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${msg}`);
  }
  return result.data;
}

let cached: Env | undefined;
export function loadEnv(opts: { reload?: boolean; files?: boolean } = {}): Env {
  if (cached && !opts.reload) return cached;
  if (opts.files !== false) loadDotEnvFiles();
  cached = parseEnvVars(process.env);
  return cached;
}
