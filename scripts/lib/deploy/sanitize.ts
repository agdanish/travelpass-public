import { existsSync, readFileSync } from "node:fs";
import { secretValues } from "@travelpass/config";

/**
 * Output sanitizer for the deployment controller. Everything the controller prints, logs, writes to a report or
 * synchronizes passes through `redact`. Two layers:
 *  1. exact secret values read from the role profiles (private keys, tokens, URL credentials), never shown;
 *  2. shape rules for credentials that are not in a profile (bearer tokens, URL userinfo, GitHub and Google keys,
 *     PEM blocks, KEY=value assignments).
 * Transaction hashes and addresses are public and stay readable; a 32-byte value is only redacted when it equals a
 * configured secret value.
 */
const SHAPES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED-PEM]"],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi, "$1[REDACTED]@"],
  [/\b(authorization\s*[:=]\s*(?:bearer|token|basic)\s+)[^\s"']+/gi, "$1[REDACTED]"],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [REDACTED]"],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "[REDACTED-GITHUB-TOKEN]"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "[REDACTED-GOOGLE-KEY]"],
  [/\bAQ\.[A-Za-z0-9_-]{20,}/g, "[REDACTED-GOOGLE-KEY]"],
  // A 65-byte ECDSA signature (an EIP-3009/EIP-712 authorization or an owner approval); 32-byte hashes are public.
  [/\b0x[0-9a-fA-F]{130}\b/g, "[REDACTED-SIGNATURE]"],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "[REDACTED-API-KEY]"],
  [
    /\b([A-Z0-9_]*(?:_PK|PRIVATE_KEY|SECRET|TOKEN|PASSWORD|MNEMONIC|API_KEY|APPROVER_KEY)[A-Z0-9_]*)\s*=\s*("?)[^\s"]+\2/g,
    "$1=[REDACTED]",
  ],
];

export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s.length < 12) continue;
    out = out.replace(new RegExp(`(0x)?${escapeRegExp(s)}`, "gi"), "[REDACTED]");
  }
  for (const [re, rep] of SHAPES) out = out.replace(re, rep);
  return out;
}

/** True when the text still carries a configured secret or a credential shape after redaction would apply. */
export function findSecretShapes(text: string, secrets: readonly string[] = []): string[] {
  const reasons: string[] = [];
  const lower = text.toLowerCase();
  if (secrets.some((s) => s.length >= 12 && lower.includes(s.toLowerCase())))
    reasons.push("configured secret value (withheld)");
  for (const [re] of SHAPES) {
    re.lastIndex = 0;
    const m = re.exec(text);
    if (m && !m[0].includes("[REDACTED")) reasons.push(`credential shape ${re.source.slice(0, 24)}…`);
    re.lastIndex = 0;
  }
  return reasons;
}

/** Secret values of every existing profile file; missing files are skipped (their absence is reported elsewhere). */
export function collectSecrets(files: readonly string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (!existsSync(f)) continue;
    try {
      for (const v of secretValues(readFileSync(f, "utf8"))) out.add(v);
    } catch {
      // unreadable or not an env file: nothing to add
    }
  }
  return [...out];
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
