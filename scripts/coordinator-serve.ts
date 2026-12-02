import { join } from "node:path";
import { assertWriteAllowed } from "@travelpass/config";
import { Store, startNode } from "@travelpass/node";
import { loadCoordinatorProfile } from "../services/node/src/isolated-profile";
import { arg } from "./lib";

// A stray rejection in one flow must not terminate the coordinator (flows are durable and recovered from chain
// evidence). It is logged by name and message only. Synchronous uncaught exceptions still terminate the process.
process.on("unhandledRejection", (reason) => {
  console.error(
    `unhandled rejection kept the coordinator running: ${reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)}`.slice(
      0,
      400,
    ),
  );
});

async function main() {
  if (!process.argv.includes("--allowlisted-host")) throw new Error("Owner must confirm this is the allowlisted host");
  const file = arg("secrets");
  const descriptorFile = arg("descriptor");
  if (!file || !descriptorFile) throw new Error("Own .env.local and public descriptor required");
  const { env, keys, config, remote, payerSigner, vendorSigner, presignedMandate, publicAddresses } =
    loadCoordinatorProfile({
      descriptor: descriptorFile,
      secrets: file,
    });
  if (env.HSP_MODE !== "mcp" || env.APPROVAL_MODE !== "interactive")
    throw new Error("Live coordinator requires MCP and interactive human approvals");
  assertWriteAllowed(config.deployment.chainId, process.env.CONFIRM_MAINNET);
  const node = await startNode({
    env,
    keys,
    deployment: config.deployment,
    port: Number(new URL(config.coordinatorUrl).port || 4000),
    host: "127.0.0.1",
    publicBaseUrl: config.coordinatorUrl,
    publicAddresses,
    ledgerRpcUrl: env.LEDGER_RPC_URL ?? config.ledgerRpcUrl,
    settlement: { chainId: config.settlement.chainId, rpcUrl: env.SETTLEMENT_RPC_URL ?? config.settlement.rpcUrl },
    hsp: { mode: "mcp", url: env.HSP_MCP_URL },
    approvalMode: "interactive",
    store: new Store(join(env.DATA_DIR, `coordinator-${config.deployment.chainId}.db`)),
    isolatedInstitutions: remote,
    isolatedVendorSigner: vendorSigner,
    ...(payerSigner ? { isolatedPayerSigner: payerSigner } : {}),
    ...(presignedMandate ? { presignedMandate } : {}),
  });
  console.log(
    `Live coordinator ready at ${node.baseUrl}. Fictional entities; HSP QA. Owner supplies both payment approvals.`,
  );
  const close = async () => {
    await node.close();
    node.rt.store.db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void close());
  process.on("SIGTERM", () => void close());
}
void main().catch(() => {
  console.error(
    "Coordinator startup refused. Check own profile, public deployment, allowlisting and human mainnet authorization locally; no credentials logged.",
  );
  process.exitCode = 1;
});
