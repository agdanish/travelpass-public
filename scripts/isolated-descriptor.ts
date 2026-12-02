import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import { ledgerChainId, parseEnvVars, readDeployment, resolveKeys } from "@travelpass/config";
import { arg } from "./lib";
import { buildIsolatedDescriptor } from "./lib/isolated-descriptor";

/**
 * Offline: pnpm isolated:descriptor --secrets <source/.env.local> --settlement-chain 11155111 --out <world.json>
 * Reads deployments/<chain>.json and the owner's source profile (public addresses only are written). No RPC/write.
 */
try {
  const source = arg("secrets");
  const out = arg("out");
  if (!source || basename(source) !== ".env.local" || !out) throw new Error("source .env.local and --out required");
  if (process.platform !== "win32" && statSync(source).mode & 0o077) throw new Error("source must have mode 600");
  const env = parseEnvVars(parseEnv(readFileSync(source, "utf8")));
  const chainId = ledgerChainId(env.LEDGER_NETWORK);
  const deployment = readDeployment(chainId);
  if (!deployment) throw new Error(`no deployments/${chainId}.json`);
  const descriptor = buildIsolatedDescriptor({
    deployment,
    keys: resolveKeys(env, chainId),
    settlementChainId: Number(arg("settlement-chain") ?? env.SETTLEMENT_CHAIN_ID),
    ...(env.LEDGER_RPC_URL ? { ledgerRpcUrl: env.LEDGER_RPC_URL } : {}),
    ...(env.SETTLEMENT_RPC_URL ? { settlementRpcUrl: env.SETTLEMENT_RPC_URL } : {}),
  });
  writeFileSync(out, `${JSON.stringify(descriptor, null, 2)}\n`, { flag: "wx" });
  console.log(
    `Public descriptor written for chain ${chainId} (settlement ${descriptor.settlement.chainId}). Review before use.`,
  );
} catch (error) {
  console.error(`Descriptor refused: ${(error as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
}
