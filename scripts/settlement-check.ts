import {
  assertSettlementChain,
  type Corroboration,
  defaultCorroboration,
  settlementClientSet,
} from "@travelpass/chain";
import { SEPOLIA_ID, settlementRpcUrls } from "@travelpass/config";
import { verifySettlement } from "@travelpass/hsp";
import { type Address, type Hex, isAddress } from "viem";
import { arg } from "./lib";

/**
 * Read-only settlement receipt diagnostic (no bundle, no keys, no writes):
 *   pnpm settlement:check --tx 0x… --token 0x… --payer 0x… --pay-to 0x… --value <raw> --nonce 0x… \
 *     [--chain 11155111] [--rpc <primary>] [--fallback-rpc-urls a,b | none] [--trusted-own-node]
 *     [--corroboration cross-source|any]
 * Prints the evidence class (verified, receipt-unavailable, rpc-unavailable, inconsistent, insufficient-corroboration,
 * logs-invalid, …), which configured RPC served the receipt, how it was bound, and each RPC's operator group.
 * The default policy is the one every security-critical path uses (cross-source except on local anvil);
 * `--corroboration any` is a diagnostic downgrade only. `--trusted-own-node` (or SETTLEMENT_RPC_TRUSTED_OWN_NODE=yes)
 * declares the primary to be your own node. Exit 0 only when verified.
 */
const need = (name: string) => {
  const v = arg(name);
  if (!v) throw new Error(`--${name} is required`);
  return v;
};
const chainId = Number(arg("chain") ?? SEPOLIA_ID);
const tx = need("tx");
const token = need("token");
const payer = need("payer");
const payTo = need("pay-to");
const nonce = need("nonce");
const value = need("value");
if (!/^0x[0-9a-fA-F]{64}$/.test(tx) || !/^0x[0-9a-fA-F]{64}$/.test(nonce))
  throw new Error("--tx and --nonce are 32-byte hex");
if (![token, payer, payTo].every((a) => isAddress(a)))
  throw new Error("--token, --payer and --pay-to must be addresses");
if (!/^\d+$/.test(value)) throw new Error("--value is a raw integer amount");
const corroborationArg = arg("corroboration");
if (corroborationArg !== undefined && corroborationArg !== "any" && corroborationArg !== "cross-source")
  throw new Error("--corroboration is cross-source or any");
const corroboration: Corroboration = (corroborationArg as Corroboration | undefined) ?? defaultCorroboration(chainId);
const set = settlementClientSet(
  chainId,
  settlementRpcUrls(chainId, arg("rpc"), arg("fallback-rpc-urls")),
  process.argv.includes("--trusted-own-node") ? { trustedOwnNode: true } : {},
);
const identity = await assertSettlementChain(set, chainId);
const check = await verifySettlement({
  pub: set.pub,
  sources: set.sources,
  expectedChainId: chainId,
  corroboration,
  token: token as Address,
  payer: payer as Address,
  payTo: payTo as Address,
  value: BigInt(value),
  nonce: nonce as Hex,
  txHash: tx as Hex,
});
console.log(
  JSON.stringify(
    {
      chainId,
      corroboration,
      configuredRpcs: set.sources.map(
        (s) => `${s.label} (${s.operator}${s.trustedOwnNode ? ", trusted own node" : ""})`,
      ),
      unreachableAtStart: identity.unreachable,
      ...check,
      blockNumber: check.blockNumber?.toString() ?? null,
    },
    null,
    2,
  ),
);
process.exitCode = check.ok ? 0 : 1;
