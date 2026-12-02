import { parseEnv } from "node:util";

/** Env names whose values are secrets (private keys, X25519 secrets, API keys, bearer tokens). */
export const SECRET_ENV_NAME = /(_PK|_SK|_TOKEN|_KEY|SECRET|PASSWORD|MNEMONIC)$/;

/**
 * Values from a .env file that must never be published, lower-cased and without a 0x prefix.
 * Also catches API keys embedded in RPC URLs (e.g. `…/v3/<key>`).
 */
export function secretValues(envText: string): string[] {
  const out = new Set<string>();
  for (const [name, raw] of Object.entries(parseEnv(envText))) {
    const v = (raw ?? "").trim();
    if (!v) continue;
    if (SECRET_ENV_NAME.test(name) && v.length >= 16) out.add(v.replace(/^0x/i, "").toLowerCase());
    if (name.endsWith("_URL")) {
      for (const part of v.split(/[/?=&#]/)) if (/^[\w-]{24,}$/.test(part)) out.add(part.toLowerCase());
    }
  }
  return [...out];
}

/** True when any secret value appears anywhere in `text` (case-insensitive). */
export function containsSecret(text: string, secrets: readonly string[]): boolean {
  const t = text.toLowerCase();
  return secrets.some((s) => t.includes(s));
}
