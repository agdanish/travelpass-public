/**
 * pnpm deploy --network anvil|hsk-testnet|hsk-mainnet
 * Deploys TravelPassRegistry + ComplianceLedger from the committed artifacts (no Foundry needed).
 * Chain 177 requires CONFIRM_MAINNET=yes set by a human. MockUSDC3009 is never deployed outside anvil.
 */

import { deployTravelPass, publicClientFor, walletFor } from "@travelpass/chain";
import {
  addressOf,
  archiveDeployment,
  assertWriteAllowed,
  explorerAddressUrl,
  explorerTxUrl,
  readDeployment,
  resolveKeys,
  writeDeployment,
} from "@travelpass/config";
import { ensureAnvilDeployment } from "@travelpass/node";
import { formatEther, getAddress } from "viem";
import { arg, gitCommit, info, env as loadEnv, network, ok, warn } from "./lib";

const env = loadEnv();
const { network: net, chainId, rpcUrl } = network(env);
assertWriteAllowed(chainId, env.CONFIRM_MAINNET);
const keys = resolveKeys(env, chainId);

if (chainId === 31337) {
  const d = await ensureAnvilDeployment({ keys, rpcUrl, baseUrl: env.PUBLIC_BASE_URL, log: info });
  ok(`anvil sandbox ready - registry ${d.registry}, ledger ${d.ledger}, MockUSDC3009 ${d.mockUsdc}`);
  process.exit(0);
}

const pub = publicClientFor(chainId, rpcUrl);
const existing = readDeployment(chainId);
if (existing && !process.argv.includes("--force")) {
  const code = await pub.getCode({ address: existing.registry as `0x${string}` });
  if (code && code !== "0x") {
    ok(
      `already deployed on ${net}: registry ${existing.registry}, ledger ${existing.ledger} (use --force to redeploy)`,
    );
    process.exit(0);
  }
}
const wallet = walletFor(chainId, keys.evm.deployer, rpcUrl);
const balance = await pub.getBalance({ address: wallet.account.address });
info(`deployer ${wallet.account.address} balance ${formatEther(balance)} HSK`);
if (balance === 0n) {
  warn(
    `the deployer has no gas on ${net}. A human must fund ${wallet.account.address} (the agent never funds wallets).`,
  );
  process.exit(1);
}
const regulator = addressOf(keys.evm.regulator);
// Keep the superseded deployment as a trust anchor for historical proof bundles before it is replaced.
const archived = existing ? archiveDeployment(chainId) : null;
if (archived) info(`previous deployment archived for historical proof verification: ${archived}`);
const r = await deployTravelPass(pub, wallet, { regulator, withMockUsdc: false });
const file = writeDeployment({
  chainId,
  registry: getAddress(r.registry),
  ledger: getAddress(r.ledger),
  mockUsdc: null,
  deployer: wallet.account.address,
  regulator,
  deployBlock: r.deployBlock,
  gitCommit: gitCommit(),
  deployedAt: new Date().toISOString(),
  txs: r.txs,
});
ok(`deployed on ${net} (chain ${chainId}) → ${file}`);
info(`TravelPassRegistry ${r.registry} ${explorerAddressUrl(chainId, r.registry) ?? ""}`);
info(`ComplianceLedger   ${r.ledger} ${explorerAddressUrl(chainId, r.ledger) ?? ""}`);
info(
  `txs: ${explorerTxUrl(chainId, r.txs.registry) ?? r.txs.registry} · ${explorerTxUrl(chainId, r.txs.ledger) ?? r.txs.ledger}`,
);
info(`next: pnpm verify:blockscout --network ${net} && pnpm seed --network ${net}${arg("network") ? "" : ""}`);
