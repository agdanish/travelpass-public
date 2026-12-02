import { join } from "node:path";
import {
  addressOf,
  chainInfo,
  type EvmRole,
  fromRoot,
  ledgerChainId,
  loadEnv,
  requireDeployment,
  resolveKeys,
} from "@travelpass/config";
import type { Address } from "viem";
import { ensureAnvilDeployment, Store, startNode, startSandboxSignerProcess } from "./index";

/**
 * `pnpm start` / `pnpm dev`. Sandbox (default): anvil + guide-faithful mock HSP, auto-deploy/seed.
 * Live: HSP_MODE=mcp + LEDGER_NETWORK=hsk-mainnet from the allowlisted machine; a human approves.
 */
const env = loadEnv();
const chainId = ledgerChainId(env.LEDGER_NETWORK);
const keys = resolveKeys(env, chainId);
const rpcUrl = env.LEDGER_RPC_URL ?? chainInfo(chainId).rpcUrl;
const port = env.PORT;
const publicBaseUrl = env.PUBLIC_BASE_URL;
const log = (s: string) => console.log(`[travelpass] ${s}`);

if (env.HSP_MODE === "mock" && chainId !== 31337) {
  throw new Error("HSP_MODE=mock settles on anvil - use LEDGER_NETWORK=anvil for the sandbox");
}
const deployment =
  chainId === 31337
    ? await ensureAnvilDeployment({ keys, rpcUrl, baseUrl: publicBaseUrl, log })
    : requireDeployment(chainId);

// The sandbox payer key lives only in its own signer process unless explicitly opted out (SANDBOX_SIGNER=in-process).
const separateSigner = chainId === 31337 && env.HSP_MODE === "mock" && process.env.SANDBOX_SIGNER !== "in-process";
const publicAddresses = Object.fromEntries(
  Object.entries(keys.evm).map(([role, key]) => [role, addressOf(key)]),
) as Record<EvmRole, Address>;
const sandboxSigner = separateSigner
  ? await startSandboxSignerProcess({
      dataDir: fromRoot(env.DATA_DIR),
      keys,
      deployment,
      rpcUrl,
      principalSigner: publicAddresses.principalMirae,
    })
  : undefined;
const coordinatorKeys = sandboxSigner
  ? { ...keys, evm: Object.fromEntries(Object.entries(keys.evm).filter(([role]) => role !== "agentProcurement")) }
  : keys;
if (chainId !== 31337 && process.env.IN_PROCESS_SIGNER !== "acknowledged")
  throw new Error(
    "Live mode needs the separate payer signer: use pnpm coordinator:serve with pnpm signer:serve (see docs/release/TESTNET_REHEARSAL.md)",
  );

const node = await startNode({
  env,
  keys: coordinatorKeys as typeof keys,
  ...(sandboxSigner ? { isolatedPayerSigner: sandboxSigner.config, publicAddresses } : {}),
  ...(chainId !== 31337 ? { allowInProcessSigner: true } : {}),
  // The credential-free sandbox listens on loopback unless TRAVELPASS_HOST says otherwise (for example 0.0.0.0 in a VM).
  ...(process.env.TRAVELPASS_HOST
    ? { host: process.env.TRAVELPASS_HOST }
    : chainId === 31337
      ? { host: "127.0.0.1" }
      : {}),
  deployment,
  port,
  publicBaseUrl,
  store: new Store(join(fromRoot(env.DATA_DIR), `travelpass-${chainId}.db`)),
  ledgerRpcUrl: rpcUrl,
  hsp: env.HSP_MODE === "mock" ? { mode: "mock" } : { mode: "mcp", url: env.HSP_MCP_URL },
  settlement:
    env.HSP_MODE === "mock"
      ? { chainId: 31337, rpcUrl }
      : {
          chainId: env.SETTLEMENT_CHAIN_ID ?? 11155111,
          ...(env.SETTLEMENT_RPC_URL ? { rpcUrl: env.SETTLEMENT_RPC_URL } : {}),
        },
  approvalMode: env.APPROVAL_MODE,
});

log(`listening on ${node.baseUrl} (public ${publicBaseUrl})`);
log(
  sandboxSigner
    ? `payer signer: separate process pid ${sandboxSigner.pid}; simulated owner device: separate process pid ${sandboxSigner.ownerDevicePid} (sandbox development keys; demonstrates the boundary interface)`
    : "payer signer: in-process (no boundary against a compromised coordinator)",
);
const shutdown = async () => {
  await sandboxSigner?.stop();
  await node.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
log(
  `mode: ${env.HSP_MODE === "mock" ? "SANDBOX - simulated payment rail (mock HSP on anvil)" : "LIVE - HSP QA via MCP"}`,
);
log(`ledger: ${chainInfo(chainId).label} · registry ${deployment.registry} · ledger ${deployment.ledger}`);
log(
  `approvals: ${env.APPROVAL_MODE}${env.APPROVAL_MODE === "auto" ? " (sandbox only)" : " - a human approves every payment in the web UI"}`,
);
