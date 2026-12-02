import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { arg } from "./lib";

/**
 * Owner-only: pnpm signer:approver-key --out <owner-approver-dir>/.env.local
 * Creates a NEW owner pre-sign approval key in its own file (refuses to overwrite) and prints only the address,
 * which is what `institution:profiles --owner-approver` needs. Keep the file off the coordinator's host account.
 */
const out = arg("out");
if (!out || basename(out) !== ".env.local") {
  console.error("--out <dir>/.env.local required");
  process.exit(1);
}
const key = generatePrivateKey();
mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
writeFileSync(out, `OWNER_APPROVER_KEY="${key}"\n`, { mode: 0o600, flag: "wx" });
console.log(JSON.stringify({ ownerApprover: privateKeyToAccount(key).address }));
