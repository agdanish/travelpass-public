import { randomBytes } from "node:crypto";
import { bytesToHex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { EVM_ROLES, TOKEN_ROLES, X25519_ROLES } from "./keys";

export type SecretGenerators = { evm: () => string; x25519: () => string; token: () => string };

export const defaultGenerators: SecretGenerators = {
  evm: () => generatePrivateKey(),
  x25519: () => bytesToHex(randomBytes(32)),
  token: () => randomBytes(24).toString("base64url"),
};

const currentValue = (line: string): string => {
  const v = line.slice(line.indexOf("=") + 1);
  const hash = v.indexOf("#");
  return (hash >= 0 ? v.slice(0, hash) : v).trim().replace(/^["']|["']$/g, "");
};

/**
 * Fills every empty key/token variable in an env file text. Never overwrites a value that is set,
 * keeps trailing comments, appends variables that are missing. Pure and idempotent.
 */
export function fillEnvSecrets(text: string, gen: SecretGenerators = defaultGenerators) {
  const lines = text.split("\n");
  const generated: string[] = [];
  const wanted: [string, keyof SecretGenerators][] = [
    ...Object.values(EVM_ROLES).map((n) => [n, "evm"] as [string, keyof SecretGenerators]),
    ...Object.values(X25519_ROLES).map((n) => [n, "x25519"] as [string, keyof SecretGenerators]),
    ...Object.values(TOKEN_ROLES).map((n) => [n, "token"] as [string, keyof SecretGenerators]),
  ];
  for (const [name, kind] of wanted) {
    const idx = lines.findIndex((l) => new RegExp(`^\\s*${name}\\s*=`).test(l));
    if (idx >= 0 && currentValue(lines[idx] as string)) continue;
    const value = gen[kind]();
    if (idx < 0) lines.push(`${name}=${value}`);
    else {
      const line = lines[idx] as string;
      const hash = line.indexOf("#", line.indexOf("="));
      lines[idx] = hash >= 0 ? `${name}=${value}  ${line.slice(hash)}` : `${name}=${value}`;
    }
    generated.push(name);
  }
  return { text: lines.join("\n"), generated };
}
