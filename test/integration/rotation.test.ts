import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, expect, it } from "vitest";
import { exportProofBundle } from "../../services/node/src/proof-bundle";
import { verifyProofOnchain } from "../../services/node/src/proof-verifier";
import { startSandbox } from "./harness";

/** Signer rotation: historical proof stays verifiable at its observed block; the stale key can no longer consent. */
let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(18793);
});
afterAll(async () => {
  await sb?.stop();
});
const run = async () => {
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  return sb.rt.store.getFlow(flowId)!;
};

it("after an institution rotates its signer, old proof verifies historically and the retired key cannot authorize", async () => {
  const before = await run();
  expect(before.state, (before.data as { error?: string }).error).toBe("DONE");
  const bundle = (await exportProofBundle(sb.rt, sb.services.nodes, before.id))!;
  const trust = {
    principalSigner: sb.rt.address("principalMirae"),
    ledger: {
      chainId: sb.rt.ledger.chainId,
      registry: sb.rt.ledger.deployment.registry as Address,
      address: sb.rt.ledger.deployment.ledger as Address,
      pub: sb.rt.ledger.pub,
    },
    settlement: { chainId: sb.rt.settlement.chainId, pub: sb.rt.settlement.pub },
  };
  expect((await verifyProofOnchain(bundle, trust)).ok).toBe(true);

  // HARBOUR-HK rotates to a new signer (e.g. after a suspected key compromise). The running node still holds the old key.
  const current = await sb.rt.ledger.registry.getInstitution("HARBOUR-HK");
  const rotated = privateKeyToAccount(generatePrivateKey()).address;
  const admin = sb.rt.ledger.wallets.instHarbour;
  if (!current || !admin) throw new Error("fixture: HARBOUR-HK admin wallet unavailable");
  await sb.rt.ledger.registry.updateInstitution(admin, "HARBOUR-HK", rotated, current.encryptionKey, current.endpoint);
  expect((await sb.rt.ledger.registry.getInstitution("HARBOUR-HK"))?.signer).toBe(rotated);

  // Historical verification is pinned to the bundle's observed block, so rotation does not invalidate old evidence...
  const historical = await verifyProofOnchain(bundle, trust);
  expect(historical.ok, JSON.stringify(historical.checks.filter((c) => !c.ok))).toBe(true);
  // ...but the retired key can no longer co-sign clearance or consent for a new payment.
  const after = await run();
  expect(["REFUSED", "VOIDED", "FAILED"]).toContain(after.state);
  expect(sb.rt.store.events(after.id).some((e) => e.state === "SIGNED")).toBe(false);
  expect(sb.rt.store.hspCalls(after.id).map((c) => c.tool)).not.toContain("submit_payment");
}, 240_000);
