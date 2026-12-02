/**
 * pnpm keys:generate - creates .env.local from .env.example (mode 600) and fills every empty key/token.
 * Never overwrites a value. Prints ADDRESSES and PUBLIC keys only - never a private key or token.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { EVM_ROLES, fillEnvSecrets, repoRoot, X25519_ROLES } from "@travelpass/config";
import { x25519PublicKey } from "@travelpass/core";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const root = repoRoot();
const file = join(root, ".env.local");
const existed = existsSync(file);
const base = readFileSync(existed ? file : join(root, ".env.example"), "utf8");
const { text, generated } = fillEnvSecrets(base);
if (generated.length || !existed) {
  writeFileSync(file, text, { mode: 0o600 });
}
chmodSync(file, 0o600);
const env = parseEnv(text);
console.log(
  existed ? `.env.local exists - filled ${generated.length} empty value(s)` : "created .env.local (mode 600)",
);
console.log("\nAddresses (fund only these, by hand - the agent never funds wallets):");
for (const [role, name] of Object.entries(EVM_ROLES)) {
  const pk = env[name] as Hex | undefined;
  if (pk) console.log(`  ${role.padEnd(18)} ${privateKeyToAccount(pk).address}`);
}
console.log("\nX25519 public keys (registered on-chain as encryptionKey):");
for (const [role, name] of Object.entries(X25519_ROLES)) {
  const sk = env[name] as Hex | undefined;
  if (sk) console.log(`  ${role.padEnd(18)} ${x25519PublicKey(sk)}`);
}
console.log("\nPrivate keys and tokens stay in .env.local - never paste them anywhere.");
