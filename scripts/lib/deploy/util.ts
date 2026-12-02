import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

/** Canonical JSON: object keys sorted recursively, so equal terms always hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  return v;
}

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const sha256File = (file: string) => (existsSync(file) ? sha256(readFileSync(file)) : null);

/** Decimal HSK arithmetic in wei, without floating point. */
export function hskToWei(hsk: string): bigint {
  const m = /^(\d+)(?:\.(\d{0,18}))?$/.exec(hsk.trim());
  if (!m) throw new Error(`not a decimal HSK amount: ${hsk}`);
  return BigInt(m[1]) * 10n ** 18n + BigInt((m[2] ?? "").padEnd(18, "0") || "0");
}
export function weiToHsk(wei: bigint): string {
  const neg = wei < 0n;
  const w = neg ? -wei : wei;
  const int = w / 10n ** 18n;
  const frac = (w % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}

/** First JSON object in a command's output (the repository scripts print one pretty JSON report). */
export function firstJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Every JSON object printed one per line (deploy:check --wallets prints one line per role). */
export function jsonLines(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{") || !t.endsWith("}")) continue;
    try {
      out.push(JSON.parse(t) as Record<string, unknown>);
    } catch {
      // not a JSON line
    }
  }
  return out;
}
