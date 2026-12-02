import { writeFileSync } from "node:fs";
import { LedgerClient, ledgerAbi, publicClientFor, RegistryClient } from "@travelpass/chain";
import { type Deployment, HSK_TESTNET_ID, knownDeployments } from "@travelpass/config";
import {
  attestationDigest,
  fromBytes32Text,
  recordIdFor,
  recoverAttestationSigner,
  sameAddress,
} from "@travelpass/core";
import { type Address, decodeFunctionData, type Hex } from "viem";
import { arg } from "./lib";

// Public recorded inputs only. No wallet, secret, signing, submit, or runtime state changes.
const flow = arg("flow-id");
if (!flow || !/^[A-Za-z0-9_-]{4,80}$/.test(flow)) throw new Error("--flow-id required");
const pub = publicClientFor(HSK_TESTNET_ID);
if ((await pub.getChainId()) !== HSK_TESTNET_ID) throw new Error("unexpected RPC network");
const recordId = recordIdFor(flow);
const event = ledgerAbi.find((item) => item.type === "event" && item.name === "Cleared");
if (!event) throw new Error("Cleared ABI missing");
// The trust anchors are the committed deployments only (current, then archived): a flow cleared on a superseded ledger
// (the 26 Nov S1 on d9090db) is found on its own ledger. The public HSK RPC caps eth_getLogs (some backends at 100,000 blocks, others lower; 5,000 is accepted).
const LOG_SPAN = 5_000n;
const head = await pub.getBlockNumber();
let found: { deployment: Deployment; hash: Hex } | null = null;
for (const { deployment } of knownDeployments(HSK_TESTNET_ID)) {
  const hashes: Hex[] = [];
  for (let from = BigInt(deployment.deployBlock); from <= head; from += LOG_SPAN) {
    const to = from + LOG_SPAN - 1n < head ? from + LOG_SPAN - 1n : head;
    const logs = (await pub.getLogs({
      address: deployment.ledger as Address,
      event: event as never,
      args: { recordId } as never,
      fromBlock: from,
      toBlock: to,
    })) as unknown as { transactionHash: Hex | null }[];
    for (const l of logs) if (l.transactionHash) hashes.push(l.transactionHash);
  }
  if (hashes.length > 1) throw new Error("expected exactly one confirmed clearance");
  if (hashes[0]) {
    if (found) throw new Error("clearance found on more than one committed ledger");
    found = { deployment, hash: hashes[0] };
  }
}
if (!found) throw new Error("expected exactly one confirmed clearance");
const deployment = found.deployment;
const ledger = deployment.ledger as Address;
const tx = await pub.getTransaction({ hash: found.hash });
const receipt = await pub.getTransactionReceipt({ hash: tx.hash });
const decoded = decodeFunctionData({ abi: ledgerAbi, data: tx.input });
if (receipt.status !== "success" || decoded.functionName !== "attest")
  throw new Error("clearance receipt or direct calldata unavailable");
const [attestation, originatorSignature, beneficiarySignature] = decoded.args as Parameters<
  LedgerClient["attest"]
> extends [unknown, infer A, infer B, infer C]
  ? [A, B, C]
  : never;
if (attestation.recordId.toLowerCase() !== recordId.toLowerCase()) throw new Error("clearance record mismatch");
const registry = new RegistryClient(pub, deployment.registry as Address, receipt.blockNumber);
const [originator, beneficiary, record] = await Promise.all([
  registry.getInstitution(fromBytes32Text(attestation.originatorInstitution)),
  registry.getInstitution(fromBytes32Text(attestation.beneficiaryInstitution)),
  new LedgerClient(pub, ledger).getRecord(recordId),
]);
if (!originator || !beneficiary) throw new Error("historical institution unavailable");
const [os, bs] = await Promise.all([
  recoverAttestationSigner(attestation, originatorSignature as Hex, HSK_TESTNET_ID, ledger),
  recoverAttestationSigner(attestation, beneficiarySignature as Hex, HSK_TESTNET_ID, ledger),
]);
const digest = attestationDigest(attestation, HSK_TESTNET_ID, ledger);
const checks = {
  receiptSuccess: receipt.status === "success",
  ledgerDigest: digest.toLowerCase() === record.attestationDigest.toLowerCase(),
  originatorSigner: sameAddress(os, originator.signer),
  beneficiarySigner: sameAddress(bs, beneficiary.signer),
  institutionsActive: originator.status === "Active" && beneficiary.status === "Active",
};
const result = {
  checkedAt: new Date().toISOString(),
  scope:
    "Public HSK testnet attestation calldata and registered signers at clearance block; no assertion about off-chain mandate, payment consent, HSP status or actual legal identity.",
  flowId: flow,
  recordId,
  transactionHash: tx.hash,
  blockNumber: receipt.blockNumber.toString(),
  ledger,
  registry: deployment.registry,
  originatorInstitution: originator.id,
  beneficiaryInstitution: beneficiary.id,
  originatorRecovered: os,
  beneficiaryRecovered: bs,
  digest,
  checks,
};
console.log(JSON.stringify(result, null, 2));
const out = arg("out");
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
if (Object.values(checks).some((ok) => !ok)) process.exitCode = 1;
