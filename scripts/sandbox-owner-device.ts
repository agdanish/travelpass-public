import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { type PendingApproval, signOwnerApproval } from "../services/node/src/payer-signer";

/**
 * SIMULATED owner device for the local sandbox only (`pnpm demo`). Runs as its own OS process: it generates the
 * owner approval key in memory (never written anywhere, never given to the coordinator), announces only the public
 * address, and approves each signer-derived pending request at the payer signer over loopback.
 *
 *   tsx scripts/sandbox-owner-device.ts --signer http://127.0.0.1:<port>/
 */
const i = process.argv.indexOf("--signer");
const endpoint = i > 0 ? process.argv[i + 1] : undefined;
if (!endpoint || !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(endpoint)) {
  console.error("sandbox owner device needs --signer http://127.0.0.1:<port>/");
  process.exit(2);
}
const owner = privateKeyToAccount(generatePrivateKey());
console.log(JSON.stringify({ ownerApprover: owner.address, simulated: true }));
const approved = new Set<string>();
let busy = false;
setInterval(async () => {
  if (busy) return;
  busy = true;
  try {
    const pending = (await (await fetch(new URL("/pending", endpoint))).json()) as PendingApproval[];
    for (const p of pending) {
      if (approved.has(p.signingDigest)) continue;
      const approval = {
        signingDigest: p.signingDigest,
        preparationHash: p.preparationHash,
        recordId: p.recordId,
        payer: p.payer,
        to: p.to,
        value: p.value,
        expiresAt: String(Math.floor(Date.now() / 1000) + 300),
      };
      const signature = await signOwnerApproval(owner, approval, { settlementChainId: p.chainId, token: p.token });
      const r = await fetch(new URL("/approvals", endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approval, signature }),
      });
      if (r.ok) {
        approved.add(p.signingDigest);
        console.log(JSON.stringify({ approved: p.signingDigest }));
      }
    }
  } catch {
    /* signer starting or stopping */
  } finally {
    busy = false;
  }
}, 100);
process.on("SIGTERM", () => process.exit(0));
