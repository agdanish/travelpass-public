/**
 * pnpm fund:distribute --network hsk-testnet|hsk-mainnet --amounts instHangang=3.2,instHarbour=0.4,regulator=0.2
 *   (or, off mainnet only, --amount <HSK> for every role)
 * HUMAN-RUN ONLY (rule C8): tops the two institution wallets and the regulator up FROM the deployer TO the given
 * target balances. Roles not named are not funded; a role already at its target receives nothing, so a re-run after a
 * partial failure never pays twice. Asks for "yes" at a TTY; refuses without one. The agent never runs this.
 */

import { publicClientFor, walletFor } from "@travelpass/chain";
import { addressOf, assertWriteAllowed, resolveKeys } from "@travelpass/config";
import { formatEther } from "viem";
import { arg, confirmYes, info, env as loadEnv, network, ok } from "./lib";
import { FUNDING_ROLES, type FundingRole, fundingPlan } from "./lib/funding-plan";

const env = loadEnv();
const { network: net, chainId, rpcUrl } = network(env);
assertWriteAllowed(chainId, env.CONFIRM_MAINNET);
const keys = resolveKeys(env, chainId);
const pub = publicClientFor(chainId, rpcUrl);
if ((await pub.getChainId()) !== chainId) throw new Error(`RPC is not chain ${chainId}; nothing was sent`);
const wallet = walletFor(chainId, keys.evm.deployer, rpcUrl);
const targets: Record<FundingRole, `0x${string}`> = {
  instHangang: addressOf(keys.evm.instHangang),
  instHarbour: addressOf(keys.evm.instHarbour),
  regulator: addressOf(keys.evm.regulator),
};
const balanceOf = (address: `0x${string}`) => pub.getBalance({ address, blockTag: "pending" });
const balances = Object.fromEntries(
  await Promise.all(FUNDING_ROLES.map(async (role) => [role, await balanceOf(targets[role])] as const)),
) as Record<FundingRole, bigint>;
const deployerBalanceWei = await balanceOf(wallet.account.address);
// Reserve for the native transfers themselves (21,000 gas each, plus the L1 data fee), generously at 4x.
const gasReserveWei = 4n * 3n * 21_000n * (await pub.getGasPrice());
const plan = fundingPlan({
  chainId,
  amount: arg("amount"),
  amounts: arg("amounts"),
  balances,
  deployerBalanceWei,
  gasReserveWei,
});
info(`from deployer ${wallet.account.address} (${formatEther(deployerBalanceWei)} native)`);
for (const l of plan.lines)
  info(
    `→ ${l.role} ${targets[l.role]}: holds ${formatEther(l.balanceWei)}, target ${formatEther(l.targetWei)}, send ${formatEther(l.sendWei)}`,
  );
const sends = plan.lines.filter((l) => l.sendWei > 0n);
if (!sends.length) {
  ok("every named role already holds its target; nothing to send");
  process.exit(0);
}
if (!(await confirmYes(`Send ${formatEther(plan.totalSendWei)} native in ${sends.length} transfer(s) on ${net}?`)))
  process.exit(1);
for (const l of sends) {
  const hash = await wallet.sendTransaction({ to: targets[l.role], value: l.sendWei });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${l.role}: transfer ${hash} reverted; stop and read balances`);
  ok(`${l.role}: ${hash}`);
}
