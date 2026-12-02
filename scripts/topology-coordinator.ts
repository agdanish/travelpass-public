import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ANVIL_ID } from "@travelpass/config";
import { Store, startNode } from "@travelpass/node";
import { loadCoordinatorProfile } from "../services/node/src/isolated-profile";
import { arg } from "./lib";

/**
 * LOCAL-ANVIL coordinator for the separately deployed topology (deploy/compose.yaml). Same profile loader and
 * remote institutions/payer signer as `coordinator:serve`, but with the mock HSP ("simulated payment rail") and the
 * profile's approval mode. It refuses any profile that is not anvil + mock HSP; live hosts use `coordinator:serve`.
 *
 *   tsx scripts/topology-coordinator.ts --secrets <coordinator>/.env.local --descriptor <coordinator>/world.json
 */
async function main() {
  const file = arg("secrets");
  const descriptorFile = arg("descriptor");
  if (!file || !descriptorFile) throw new Error("own .env.local and public descriptor required");
  const { env, keys, config, remote, payerSigner, vendorSigner, presignedMandate, publicAddresses } =
    loadCoordinatorProfile({
      descriptor: descriptorFile,
      secrets: file,
    });
  if (config.deployment.chainId !== ANVIL_ID || env.HSP_MODE !== "mock")
    throw new Error("local topology coordinator is anvil + mock HSP only");
  if (!payerSigner) throw new Error("local topology requires the separate payer signer");
  mkdirSync(env.DATA_DIR, { recursive: true, mode: 0o700 });
  const node = await startNode({
    env,
    keys,
    deployment: config.deployment,
    port: Number(new URL(config.coordinatorUrl).port),
    host: "127.0.0.1",
    publicBaseUrl: config.coordinatorUrl,
    publicAddresses,
    ledgerRpcUrl: env.LEDGER_RPC_URL ?? config.ledgerRpcUrl,
    settlement: { chainId: config.settlement.chainId, rpcUrl: env.SETTLEMENT_RPC_URL ?? config.settlement.rpcUrl },
    hsp: { mode: "mock", options: { progression: { verifiedMs: 40, processingMs: 80, includedMs: 120, safeMs: 250 } } },
    approvalMode: env.APPROVAL_MODE,
    pollMs: 250,
    store: new Store(join(env.DATA_DIR, `coordinator-${config.deployment.chainId}.db`)),
    isolatedInstitutions: remote,
    isolatedVendorSigner: vendorSigner,
    isolatedPayerSigner: payerSigner,
    ...(presignedMandate ? { presignedMandate } : {}),
  });
  console.log(
    JSON.stringify({
      ready: true,
      service: "coordinator",
      pid: process.pid,
      mode: "local-anvil mock HSP",
      url: node.baseUrl,
    }),
  );
  const close = async () => {
    await node.close();
    node.rt.store.db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void close());
  process.on("SIGTERM", () => void close());
}
void main().catch((error: Error & { issues?: { path: PropertyKey[] }[] }) => {
  // Own refusal reasons name settings, never values; schema errors are reported by field name only.
  const reason = error.issues
    ? `invalid fields ${error.issues.map((i) => i.path.join(".")).join(", ")}`
    : error.message.split("\n")[0].slice(0, 200);
  console.error(`Local coordinator startup refused: ${reason}`);
  process.exitCode = 1;
});
