import { writeFileSync } from "node:fs";
import { ledgerAbi, ledgerBytecode, publicClientFor, registryAbi, registryBytecode } from "@travelpass/chain";
import { HSK_MAINNET_ID, HSK_TESTNET_ID, requireDeployment } from "@travelpass/config";
import { type Address, encodeDeployData, formatEther, getContractAddress } from "viem";
import { quoteHskAdditionalFees } from "../packages/chain/src/hsk-fees";
import { arg } from "./lib";

// Public recorded identities only: no .env loading, private keys, wallet client or signing.
const publicDeployment = requireDeployment(HSK_TESTNET_ID);
const pub = publicClientFor(HSK_MAINNET_ID);
const from = publicDeployment.deployer as Address;
const [nonce, gasPrice, balance] = await Promise.all([
  pub.getTransactionCount({ address: from, blockTag: "pending" }),
  pub.getGasPrice(),
  pub.getBalance({ address: from }),
]);
const predicted = getContractAddress({ from, nonce: BigInt(nonce) });
const inputs = [
  {
    operation: "Registry",
    gas: 1553450n,
    data: encodeDeployData({
      abi: registryAbi,
      bytecode: registryBytecode,
      args: [from, publicDeployment.regulator as Address],
    }),
  },
  {
    operation: "Ledger",
    gas: 1356602n,
    data: encodeDeployData({ abi: ledgerAbi, bytecode: ledgerBytecode, args: [predicted] }),
  },
];
const rows = [];
for (const [index, input] of inputs.entries()) {
  const q = await quoteHskAdditionalFees(pub, { data: input.data, gas: input.gas, gasPrice, nonce: nonce + index });
  rows.push({
    operation: input.operation,
    gasPriceWei: gasPrice.toString(),
    l2FeeHsk: formatEther(input.gas * gasPrice),
    ...q,
    l1FeeWei: q.l1FeeWei?.toString() ?? null,
    operatorFeeWei: q.operatorFeeWei?.toString() ?? null,
    l1FeeHsk: q.l1FeeWei === null ? null : formatEther(q.l1FeeWei),
    operatorFeeHsk: q.operatorFeeWei === null ? null : formatEther(q.operatorFeeWei),
  });
}
const report = {
  observedAt: new Date().toISOString(),
  mainnetWritePerformed: false,
  signingPerformed: false,
  publicDeployer: from,
  balanceNative: formatEther(balance),
  nonce,
  identityAssumption: "public deployer/regulator recorded in deployments/133.json; owner must confirm these match VM",
  rows,
};
console.log(JSON.stringify(report, null, 2));
const out = arg("out");
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
