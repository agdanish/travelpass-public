import { writeFileSync } from "node:fs";
import type { FlowData } from "@travelpass/node";
import { exportProofBundle } from "../services/node/src/proof-bundle";
import { verifyProofOnchain } from "../services/node/src/proof-verifier";
import { arg } from "./lib";
import { startIsolatedSandbox } from "./lib/isolated-sandbox";

const manualOwner = process.argv.includes("--manual-owner");
const sandbox = await startIsolatedSandbox({}, { ownerApproval: manualOwner ? "manual" : "approve" });
const signerHealth = (await (await fetch(new URL("/health", sandbox.signerEndpoint))).json()) as {
  pid: number;
  payer: string;
};
console.log("Fictional institutions. Sandbox: simulated payment rail. Common prototype administrative owner.");
console.log(`Control Room: ${sandbox.baseUrl}/?motion=off#/app`);
console.log(`Public institution endpoints: ${JSON.stringify(sandbox.endpoints)}`);
console.log(
  `Payer signer: separate process pid ${signerHealth.pid} at ${sandbox.signerEndpoint} holds payer ${signerHealth.payer}; the coordinator (pid ${process.pid}) holds no payer key.`,
);
console.log(
  `Vendor signer: separate process at ${sandbox.vendorEndpoint} holds the vendor agent keys and signs vendor orders; the coordinator holds none.`,
);
console.log(
  manualOwner
    ? `Owner approval required at the signer. In another terminal: pnpm signer:approve --secrets "${sandbox.ownerApproverSecrets}" --signer ${sandbox.signerEndpoint}`
    : "Owner pre-sign approvals are auto-signed by a harness-held key (simulated owner device). Use --manual-owner to approve yourself.",
);
console.log(
  `Signer evidence: ${sandbox.signerEndpoint}health · ${sandbox.signerEndpoint}audit · ${sandbox.signerEndpoint}issued`,
);
const stop = async () => {
  await sandbox.stop();
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
const began = performance.now();
const { flowId } = sandbox.services.runner.start("S1");
await sandbox.services.runner.done(flowId);
const flowElapsedMs = Math.round(performance.now() - began);
const flow = sandbox.rt.store.getFlow(flowId);
console.log(JSON.stringify({ flowId, state: flow?.state, recordId: flow?.data.recordId, reason: flow?.reason }));
const audit = (await (await fetch(new URL("/audit", sandbox.signerEndpoint))).json()) as {
  ok: boolean;
  matched: unknown[];
  unexplained: unknown[];
};
console.log(
  JSON.stringify({
    spendingAudit: { ok: audit.ok, matched: audit.matched.length, unexplained: audit.unexplained.length },
  }),
);
const proofOut = arg("proof-out");
if (proofOut) {
  const bundle = await exportProofBundle(sandbox.rt, sandbox.services.nodes, flowId);
  const result = await verifyProofOnchain(bundle, {
    principalSigner: sandbox.rt.address("principalMirae"),
    // The (simulated) owner device's public approver address, supplied out of band as a reviewer would.
    ownerApprover: sandbox.ownerApprover.address,
    ledger: {
      chainId: sandbox.rt.ledger.chainId,
      registry: sandbox.rt.ledger.deployment.registry as `0x${string}`,
      address: sandbox.rt.ledger.deployment.ledger as `0x${string}`,
      pub: sandbox.rt.ledger.pub,
    },
    settlement: {
      chainId: sandbox.rt.settlement.chainId,
      pub: sandbox.rt.settlement.pub,
      sources: sandbox.rt.settlement.sources,
    },
  });
  if (!result.ok) {
    const failed = result.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`);
    throw new Error(`Independent verification failed (${failed.join("; ")}); proof was not exported`);
  }
  if (result.assurance !== "full") throw new Error(`Independent verification is ${result.assurance}, not full`);
  if (!flow) throw new Error("Completed flow unavailable; cannot measure receipts");
  const gas = await Promise.all(
    (flow.data as FlowData).txs.map(async (tx) => {
      const receipt = await sandbox.rt.ledger.pub.getTransactionReceipt({ hash: tx.hash });
      return {
        kind: tx.kind,
        hash: tx.hash,
        gasUsed: receipt.gasUsed.toString(),
        effectiveGasPriceWei: receipt.effectiveGasPrice.toString(),
        costWei: (receipt.gasUsed * receipt.effectiveGasPrice).toString(),
      };
    }),
  );
  writeFileSync(proofOut, `${JSON.stringify(bundle, null, 2)}\n`);
  writeFileSync(
    `${proofOut}.verification.json`,
    `${JSON.stringify({ mode: "simulated payment rail", verifiedAt: new Date().toISOString(), measurement: { samples: 1, flowElapsedMs, scope: "Local anvil/mock HSP with auto approvals; not a live latency or fiat-cost benchmark", gas }, ...result }, null, 2)}\n`,
  );
  console.log("Sanitized simulated proof and independent verification result saved.");
}
if (process.argv.includes("--once")) await stop();
