import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertSettlementChain, publicClientFor, settlementClientSet } from "@travelpass/chain";
import {
  addressOf,
  chainInfo,
  DeploymentSchema,
  fromRoot,
  knownDeployments,
  requireDeployment,
  SEPOLIA_ID,
  settlementRpcUrls,
} from "@travelpass/config";
import { type ProofAssurance, verifyProofBundle } from "@travelpass/core";
import { type Hex, isAddress } from "viem";
import { verifyProofOnchain } from "../services/node/src/proof-verifier";
import { arg, env, network } from "./lib";
import { assertProofExpectations } from "./lib/proof-expectations";

/**
 * Exit status (F5): 0 = full assurance, 1 = failed, 2 = partial (every check passed, but a trust input was not
 * independently anchored; offline verification is always partial). `--accept-partial` exits 0 for partial and is
 * meant for consistency-only checks; the printed `assurance` still says partial.
 */
const exitCode = (assurance: ProofAssurance) =>
  assurance === "full" ? 0 : assurance === "failed" ? 1 : process.argv.includes("--accept-partial") ? 0 : 2;

let file = arg("file");
if (!file && process.argv.includes("--latest")) {
  const dir = fromRoot("apps", "web", "public", "proof-bundles");
  const live = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".verification.json"))
    .flatMap((name) => {
      try {
        const body = JSON.parse(readFileSync(join(dir, name), "utf8"));
        return body.mode === "HSP QA" && [2, 3, 4].includes(body.v)
          ? [{ file: join(dir, name), at: String(body.generatedAt) }]
          : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  file = live[0]?.file;
  if (!file) throw new Error("No live v2/v3/v4 bundle available; run a verified live S1 first");
}
if (!file) throw new Error("--file proof.json required");
const raw = JSON.parse(readFileSync(file, "utf8"));
const offline = await verifyProofBundle(raw);
for (const name of ["expected-tx-hash", "expected-raw-amount"]) {
  if (process.argv.includes(`--${name}`) && !arg(name)) throw new Error(`--${name} requires a value`);
}
if (
  (process.argv.includes("--expect-live") ||
    arg("expected-tx-hash") !== undefined ||
    arg("expected-raw-amount") !== undefined) &&
  !offline.bundle
)
  throw new Error("Cannot compare expectations: malformed proof bundle");
if (offline.bundle)
  assertProofExpectations(offline.bundle, {
    live: process.argv.includes("--expect-live"),
    txHash: arg("expected-tx-hash"),
    rawAmount: arg("expected-raw-amount"),
  });
// Supplying an independent trust input means the operator intends anchored verification; never silently go offline.
const anchored =
  !!arg("ledger-rpc-url") ||
  process.argv.includes("--onchain") ||
  !!arg("principal-signer") ||
  !!arg("settlement-rpc-url") ||
  !!arg("deployment") ||
  process.argv.includes("--owner-approver") ||
  process.argv.includes("--no-owner-approval") ||
  // Expectations compare unsigned fields (mode, settlement tx); only anchored checks give them meaning.
  process.argv.includes("--expect-live") ||
  arg("expected-tx-hash") !== undefined ||
  arg("expected-raw-amount") !== undefined;
if (!anchored) {
  console.log(
    JSON.stringify(
      {
        ...offline,
        bundle: undefined,
        chainScope:
          "Offline consistency only. Registry identities, execution time and settlement receipt are not independently verified.",
      },
      null,
      2,
    ),
  );
  process.exitCode = exitCode(offline.assurance);
} else {
  const config = env();
  const principal =
    arg("principal-signer") ?? (config.PRINCIPAL_MIRAE_PK ? addressOf(config.PRINCIPAL_MIRAE_PK as Hex) : undefined);
  const settlementChainId = config.SETTLEMENT_CHAIN_ID ?? SEPOLIA_ID;
  const settlementRpc = arg("settlement-rpc-url") ?? config.SETTLEMENT_RPC_URL ?? chainInfo(settlementChainId).rpcUrl;
  if (!principal || !isAddress(principal) || !settlementRpc || !offline.bundle)
    throw new Error(
      "Independent verification needs valid --principal-signer, --settlement-rpc-url and a well-formed bundle",
    );
  // F5: the verifier's own owner-approval anchor: the owner's published approver address (isolated topology), or
  // --no-owner-approval when this payer has none. Without either, only a principal-signed mandate commitment anchors
  // the requirement; otherwise the result is partial.
  const ownerApprover = arg("owner-approver");
  if (process.argv.includes("--owner-approver") && !ownerApprover) throw new Error("--owner-approver requires a value");
  if (ownerApprover && !isAddress(ownerApprover)) throw new Error("--owner-approver must be an address");
  const noOwnerApproval = process.argv.includes("--no-owner-approval");
  if (ownerApprover && noOwnerApproval) throw new Error("Use either --owner-approver or --no-owner-approval");
  const n = network(config);
  // Trust anchors: an explicit deployment file, or the repository's current/archived deployments for this network.
  // A bundle's own addresses only select among these committed anchors; they never become trusted by themselves.
  const explicit = arg("deployment");
  const candidates = explicit
    ? [{ file: explicit, deployment: DeploymentSchema.parse(JSON.parse(readFileSync(explicit, "utf8"))) }]
    : knownDeployments(n.chainId);
  if (!candidates.length) requireDeployment(n.chainId);
  const b = offline.bundle;
  const anchor =
    candidates.find(
      (c) =>
        c.deployment.chainId === n.chainId &&
        c.deployment.ledger.toLowerCase() === b.ledger.address.toLowerCase() &&
        c.deployment.registry.toLowerCase() === b.ledger.registry.toLowerCase(),
    ) ?? candidates[0];
  if (!anchor) throw new Error("No trusted deployment anchor for this network");
  if (anchor.deployment.chainId !== n.chainId) throw new Error("Deployment anchor network mismatch");
  const deployment = anchor.deployment;
  // Settlement RPCs are chosen by the verifier (flags or own environment, then pinned same-chain fallbacks), never by
  // the bundle. A historical receipt that a pruned primary no longer serves is retried and taken from a fallback only
  // when it is bound to the block header (see packages/chain/src/receipt-evidence.ts).
  const settlementSet = settlementClientSet(
    settlementChainId,
    settlementRpcUrls(
      settlementChainId,
      settlementRpc,
      arg("settlement-fallback-rpc-urls") ?? config.SETTLEMENT_RPC_FALLBACK_URLS,
    ),
    // Cross-source receipt corroboration is required unless the verifier declares the primary to be their own node.
    process.argv.includes("--trusted-own-node") || config.SETTLEMENT_RPC_TRUSTED_OWN_NODE === "yes"
      ? { trustedOwnNode: true }
      : {},
  );
  await assertSettlementChain(settlementSet, settlementChainId);
  const result = await verifyProofOnchain(raw, {
    principalSigner: principal,
    ...(ownerApprover
      ? { ownerApprover: ownerApprover as `0x${string}` }
      : noOwnerApproval
        ? { ownerApprover: "none" as const }
        : {}),
    ledger: {
      chainId: n.chainId,
      registry: deployment.registry as `0x${string}`,
      address: deployment.ledger as `0x${string}`,
      pub: publicClientFor(n.chainId, arg("ledger-rpc-url") ?? n.rpcUrl),
    },
    settlement: { chainId: settlementChainId, pub: settlementSet.pub, sources: settlementSet.sources },
  });
  console.log(
    JSON.stringify(
      { ...result, trustAnchor: { file: anchor.file.replace(fromRoot(), "."), ledger: deployment.ledger } },
      null,
      2,
    ),
  );
  process.exitCode = exitCode(result.assurance);
}
