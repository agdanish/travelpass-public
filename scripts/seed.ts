/**
 * pnpm seed --network anvil|hsk-testnet|hsk-mainnet - idempotent: institutions (+ X25519 keys),
 * regulator key, agents, Shadow on the deny list. Institution/regulator wallets need gas (human).
 */
import { assertWriteAllowed, requireDeployment, resolveKeys } from "@travelpass/config";
import { seedWorld } from "@travelpass/node";
import { info, env as loadEnv, network, ok } from "./lib";

const env = loadEnv();
const { network: net, chainId, rpcUrl } = network(env);
assertWriteAllowed(chainId, env.CONFIRM_MAINNET);
const keys = resolveKeys(env, chainId);
const deployment = requireDeployment(chainId);
const txs = await seedWorld({ chainId, rpcUrl, keys, deployment, baseUrl: env.PUBLIC_BASE_URL, log: info });
ok(`seeded ${net}: ${txs.length} transaction(s)`);
for (const t of txs) info(t);
