import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";
import { isIsolatedLoopbackUrl } from "@travelpass/config";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { type PendingApproval, signOwnerApproval } from "../services/node/src/payer-signer";

/**
 * Owner pre-sign approval at the payer signer. The approval key lives only in the owner's own profile; the
 * summary shown is the one the SIGNER derived from the exact typed data, not a coordinator-rendered view.
 * Usage: pnpm signer:approve --secrets <owner>/.env.local --signer http://127.0.0.1:<port>/
 */
const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const schema = z.object({ OWNER_APPROVER_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }).strict();

async function main() {
  const file = arg("--secrets");
  const signer = arg("--signer");
  if (!file || basename(file) !== ".env.local") throw new Error("owner approval key must be in its own .env.local");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("secret file must have mode 600");
  if (!signer || !isIsolatedLoopbackUrl(signer, "/")) throw new Error("signer must be a loopback origin");
  const approver = privateKeyToAccount(schema.parse(parseEnv(readFileSync(file, "utf8"))).OWNER_APPROVER_KEY as Hex);
  const pending = (await (await fetch(new URL("/pending", signer))).json()) as PendingApproval[];
  if (!pending.length) {
    console.log("No signing request is waiting for owner approval.");
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (const p of pending) {
      if (Number(p.validBefore) * 1000 <= Date.now()) {
        console.log(
          `Skipped a signing request for record ${p.recordId.slice(0, 12)}…: its quote expired at ${new Date(Number(p.validBefore) * 1000).toISOString()}. Nothing was signed.`,
        );
        continue;
      }
      console.log(
        [
          "Payer signer request (derived by the signer from the exact EIP-3009 typed data):",
          `  payer       ${p.payer}`,
          `  recipient   ${p.to}`,
          `  raw value   ${p.value} (fee-inclusive, token ${p.token} on chain ${p.chainId})`,
          `  institutions ${p.originatorInstitution} -> ${p.beneficiaryInstitution}`,
          `  record      ${p.recordId}`,
          `  digest      ${p.signingDigest}`,
          `  valid until ${new Date(Number(p.validBefore) * 1000).toISOString()}`,
        ].join("\n"),
      );
      // The prompt must not outlive the quote: when validBefore passes, the request is dead (the coordinator voids the
      // flow and nothing can be signed for it), so the wait ends and control returns to the caller.
      const left = Number(p.validBefore) * 1000 - Date.now();
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), Math.max(0, left));
      let answer: string | null;
      try {
        answer = (await rl.question("Type 'yes' to approve this exact signature: ", { signal: abort.signal })).trim();
      } catch {
        answer = null;
      } finally {
        clearTimeout(timer);
      }
      if (answer === null) {
        console.log(
          `\nThis request EXPIRED at ${new Date(Number(p.validBefore) * 1000).toISOString()} while waiting: nothing was signed and nothing was sent.`,
        );
        continue;
      }
      if (answer !== "yes") {
        console.log("Not approved.");
        continue;
      }
      if (Number(p.validBefore) * 1000 <= Date.now()) {
        console.log("This request expired before the answer arrived: nothing was signed and nothing was sent.");
        continue;
      }
      const trust = { settlementChainId: p.chainId, token: p.token };
      const approval = {
        signingDigest: p.signingDigest,
        preparationHash: p.preparationHash,
        recordId: p.recordId,
        payer: p.payer as Address,
        to: p.to as Address,
        value: p.value,
        expiresAt: String(Math.min(Number(p.validBefore), Math.floor(Date.now() / 1000) + 300)),
      };
      const signature = await signOwnerApproval(approver, approval, trust);
      const response = await fetch(new URL("/approvals", signer), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approval, signature }),
      });
      console.log(response.ok ? "Approval accepted by the payer signer." : "Payer signer rejected the approval.");
    }
  } finally {
    rl.close();
  }
}
void main().catch((error: Error) => {
  console.error(`Owner approval failed: ${error.message.split("\n")[0]}`);
  process.exitCode = 1;
});
