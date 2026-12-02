import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import {
  assertLedgerCompatible,
  assertSettlementChain,
  LedgerClient,
  publicClientFor,
  RegistryClient,
  settlementClientSet,
} from "@travelpass/chain";
import {
  ANVIL_ID,
  assertWriteAllowed,
  findPinnedToken,
  mockSettlementToken,
  settlementRpcUrls,
} from "@travelpass/config";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PayerSigningBoundary, SignerStore } from "../services/node/src/payer-signer";
import { startPayerSigner } from "../services/node/src/signer-server";
import { signerSecretsSchema } from "./lib/role-config";

/**
 * Separately provisioned payer-signing process. It reads ONLY its own credential file; every trust root
 * (registry, ledger, token, principal, owner approver, limits, RPC) comes from that file, never from the
 * coordinator or the shared public descriptor.
 */
const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const secretsSchema = signerSecretsSchema;

let stage = "arguments";
async function main() {
  const file = arg("--secrets");
  const port = Number(arg("--port"));
  if (!file || basename(file) !== ".env.local") throw new Error("secrets must be in the signer's own .env.local");
  if (!Number.isInteger(port) || port <= 0) throw new Error("port required");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("secret file must have mode 600");
  stage = "own credential schema";
  const raw = parseEnv(readFileSync(file, "utf8"));
  const parsed = secretsSchema.safeParse(raw);
  if (!parsed.success) {
    // Field names only; never values.
    stage = `own credential schema (fields: ${[...new Set(parsed.error.issues.map((i) => i.path.join(".") || "root"))].join(", ")})`;
    throw new Error(stage);
  }
  const s = parsed.data;
  const settlementChainId = Number(s.SETTLEMENT_CHAIN_ID);
  const ledgerChainId = Number(s.LEDGER_CHAIN_ID);
  stage = "pinned settlement token";
  // Live tokens must be in the pinned allowlist; only the local anvil mock token is accepted from the profile.
  const extra = settlementChainId === ANVIL_ID ? [mockSettlementToken(ANVIL_ID, s.SETTLEMENT_TOKEN as Address)] : [];
  const token = findPinnedToken(settlementChainId, s.SETTLEMENT_TOKEN, extra);
  if (!token || token.decimals !== Number(s.TOKEN_DECIMALS)) throw new Error("unallowlisted settlement token");
  assertWriteAllowed(settlementChainId, process.env.CONFIRM_MAINNET);
  const payer = privateKeyToAccount(s.PAYER_KEY as Hex);
  const ledgerPub = publicClientFor(ledgerChainId, s.LEDGER_RPC_URL);
  // The spending audit scans settlement-chain logs from the signer's start block: with a fallback transport, a pruned
  // primary (error 4444) or a rate limit moves to the next same-chain RPC instead of halting signing.
  const settlementSet = settlementClientSet(
    settlementChainId,
    settlementChainId === ANVIL_ID
      ? [s.SETTLEMENT_RPC_URL]
      : settlementRpcUrls(settlementChainId, s.SETTLEMENT_RPC_URL, s.SETTLEMENT_RPC_FALLBACK_URLS),
  );
  const settlementPub = settlementSet.pub;
  stage = "ledger chain identity";
  if ((await ledgerPub.getChainId()) !== ledgerChainId) throw new Error("ledger RPC chain mismatch");
  await assertSettlementChain(settlementSet, settlementChainId);
  stage = "ledger capability";
  await assertLedgerCompatible(new LedgerClient(ledgerPub, s.LEDGER_ADDRESS as Address));
  const store = new SignerStore(arg("--store"));
  // Accountability starts at the first block this signer observed; persisted so restarts keep the full history.
  const auditFromBlock = BigInt(store.setMetaOnce("auditFromBlock", (await settlementPub.getBlockNumber()).toString()));
  const trust = {
    ledgerChainId,
    registry: s.REGISTRY_ADDRESS as Address,
    ledger: s.LEDGER_ADDRESS as Address,
    settlementChainId,
    token: token.address,
    tokenDecimals: token.decimals,
    principalSigner: s.PRINCIPAL_SIGNER_ADDRESS as Address,
    ownerApprover: s.OWNER_APPROVER_ADDRESS as Address,
    maxPerPaymentRaw: BigInt(s.MAX_PER_PAYMENT_RAW),
    dailyBudgetRaw: BigInt(s.DAILY_BUDGET_RAW),
    maxWindowSeconds: Number(s.MAX_WINDOW_SECONDS),
  };
  const boundary = new PayerSigningBoundary({
    payer,
    trust,
    store,
    registry: new RegistryClient(ledgerPub, trust.registry),
    ledger: new LedgerClient(ledgerPub, trust.ledger),
    ledgerPub,
    settlementPub,
    now: () => new Date(),
    auditFromBlock,
  });
  stage = "HTTP listener";
  stage = "transport identity";
  const host = arg("--host") && process.argv.includes("--host") ? arg("--host") : "127.0.0.1";
  const certFile = process.argv.includes("--tls-cert") ? arg("--tls-cert") : undefined;
  const keyFile = process.argv.includes("--tls-key") ? arg("--tls-key") : undefined;
  if (!!certFile !== !!keyFile) throw new Error("TLS certificate and key must be supplied together");
  if (host !== "127.0.0.1" && !certFile) throw new Error("non-loopback listener requires TLS");
  const service = await startPayerSigner(boundary, {
    transport: {
      account: privateKeyToAccount(s.TRANSPORT_KEY as Hex),
      pinnedClient: s.COORDINATOR_IDENTITY_ADDRESS as Address,
      nonces: { claim: (nonce, exp, now) => store.claimTransportNonce(nonce, exp, now) },
    },
    port,
    host,
    ...(certFile && keyFile
      ? { tls: { cert: readFileSync(certFile, "utf8"), key: readFileSync(keyFile, "utf8") } }
      : {}),
    loadedSecretNames: Object.keys(raw).sort(),
    trustSummary: {
      ledgerChainId,
      registry: trust.registry,
      ledger: trust.ledger,
      settlementChainId,
      token: trust.token,
      principalSigner: trust.principalSigner,
      ownerApprover: trust.ownerApprover,
      maxPerPaymentRaw: trust.maxPerPaymentRaw.toString(),
      dailyBudgetRaw: trust.dailyBudgetRaw.toString(),
    },
  });
  console.log(JSON.stringify({ ready: true, service: "payer-signer", pid: process.pid, payer: payer.address }));
  const close = async () => {
    await service.close();
    store.db.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void close());
  process.on("SIGINT", () => void close());
}
void main().catch((error: { code?: string; name?: string }) => {
  // Error class/code only (e.g. ENOENT, ZodError); messages could echo configuration content.
  console.error(
    `Payer signer startup refused at ${stage} [${error?.code ?? error?.name ?? "error"}]; check configuration locally. No credential values are logged.`,
  );
  process.exitCode = 1;
});
