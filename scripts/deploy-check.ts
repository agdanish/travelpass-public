import { writeFileSync } from "node:fs";
import { deploymentPreflight, publicClientFor } from "@travelpass/chain";
import { addressOf } from "@travelpass/config";
import { formatEther, type Hex } from "viem";
import { arg, env, network } from "./lib";

async function main() {
  const config = env();
  const net = network(config);
  if (!config.DEPLOYER_PK || !config.REGULATOR_PK) throw new Error("Owner-configured deployer and regulator required");
  const report = await deploymentPreflight(publicClientFor(net.chainId, net.rpcUrl), {
    expectedChainId: net.chainId,
    deployer: addressOf(config.DEPLOYER_PK as Hex),
    regulator: addressOf(config.REGULATOR_PK as Hex),
  });
  console.log(JSON.stringify({ ...report, balanceNative: formatEther(BigInt(report.balanceWei)) }, null, 2));
  if (process.argv.includes("--wallets")) {
    const pub = publicClientFor(net.chainId, net.rpcUrl);
    const roles = {
      deployer: config.DEPLOYER_PK,
      instHangang: config.INST_HANGANG_PK,
      instHarbour: config.INST_HARBOUR_PK,
      regulator: config.REGULATOR_PK,
    };
    for (const [role, key] of Object.entries(roles)) {
      if (!key) {
        console.log(JSON.stringify({ role, status: "owner key not configured; public address unavailable" }));
        continue;
      }
      const address = addressOf(key as Hex);
      const [balance, code] = await Promise.all([
        pub.getBalance({ address, blockTag: "pending" }),
        pub.getCode({ address }),
      ]);
      console.log(
        JSON.stringify({ role, address, balanceNative: formatEther(balance), hasCode: !!code && code !== "0x" }),
      );
    }
  }
  const out = arg("out");
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  if (report.gasStatus !== "estimated" || report.balanceCoversCurrentEstimate !== true) {
    console.log(
      "Not ready: owner must resolve funding/RPC estimation. No write was performed; no funding amount was guessed.",
    );
    process.exitCode = 2;
  }
}
void main().catch(() => {
  console.error(
    "Read-only deployment preflight unavailable. Check owner profile and RPC locally; no private values logged and no transaction sent.",
  );
  process.exitCode = 1;
});
