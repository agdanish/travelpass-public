import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import { A2AClient } from "@travelpass/a2a";
import {
  assertSettlementChain,
  LedgerClient,
  publicClientFor,
  RegistryClient,
  settlementClientSet,
  TokenReader,
  walletFor,
} from "@travelpass/chain";
import {
  ANVIL_ID,
  findPinnedToken,
  InstitutionPolicySchema,
  InstitutionPolicySetSchema,
  type InstitutionPolicyVersion,
  IsolatedDeploymentSchema,
  mockSettlementToken,
  parseEnvVars,
  selectEffectivePolicy,
  settlementRpcUrls,
} from "@travelpass/config";
import { canonicalHash, sameAddress, x25519PublicKey } from "@travelpass/core";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import type { InstitutionContext } from "../services/node/src/institution-context";
import { startInstitution } from "../services/node/src/institution-server";
import { Store } from "../services/node/src/store";
import type { InstitutionId } from "../services/node/src/world";
import { institutionSecretsSchema } from "./lib/role-config";

const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const secretsSchema = institutionSecretsSchema;

let stage = "arguments";
async function main() {
  const id = arg("--institution") as InstitutionId;
  if (id !== "HANGANG-KR" && id !== "HARBOUR-HK") throw new Error("institution required");
  const file = arg("--secrets");
  if (!file || basename(file) !== ".env.local") throw new Error("secrets must be in this institution's .env.local");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("secret file must have mode 600");
  stage = "own credential schema";
  const raw = parseEnv(readFileSync(file, "utf8"));
  const secrets = secretsSchema.parse(raw);
  stage = "public descriptor schema";
  const config = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(arg("--descriptor"), "utf8")));
  const own = config.institutions[id];
  // A single policy, or a versioned profile whose version in force is selected at each decision.
  const loaded = z
    .union([InstitutionPolicySchema, InstitutionPolicySetSchema])
    .parse(JSON.parse(Buffer.from(secrets.POLICY_BASE64, "base64").toString("utf8")));
  if (canonicalHash(loaded) !== canonicalHash(own.policy)) throw new Error("own policy differs from public descriptor");
  const policies = Array.isArray(loaded) ? loaded : undefined;
  stage = "policy in force";
  const policy: InstitutionPolicyVersion = policies
    ? selectEffectivePolicy(policies, new Date())
    : (loaded as InstitutionPolicyVersion);
  const ledgerRpcUrl = secrets.LEDGER_RPC_URL ?? config.ledgerRpcUrl;
  const settlementRpcUrl = secrets.SETTLEMENT_RPC_URL ?? config.settlement.rpcUrl;
  const pub = publicClientFor(config.deployment.chainId, ledgerRpcUrl);
  const registry = new RegistryClient(pub, config.deployment.registry as Address);
  const signer = privateKeyToAccount(secrets.SIGNING_KEY as Hex);
  stage = "registered public identity";
  const registered = await registry.getInstitution(id);
  if (
    !registered ||
    !sameAddress(registered.signer, signer.address) ||
    registered.encryptionKey !== x25519PublicKey(secrets.ENCRYPTION_KEY as Hex)
  )
    throw new Error("institution credentials do not match registered public identity");
  stage = "settlement configuration";
  // Primary plus same-chain fallbacks: the institution re-verifies receipts before countersigning a settlement.
  const settlementSet = settlementClientSet(
    config.settlement.chainId,
    config.settlement.chainId === ANVIL_ID
      ? [settlementRpcUrl]
      : settlementRpcUrls(config.settlement.chainId, settlementRpcUrl, secrets.SETTLEMENT_RPC_FALLBACK_URLS),
  );
  await assertSettlementChain(settlementSet, config.settlement.chainId);
  const settlementPub = settlementSet.pub;
  const extra =
    config.settlement.chainId === ANVIL_ID ? [mockSettlementToken(ANVIL_ID, config.settlement.token as Address)] : [];
  const token = findPinnedToken(config.settlement.chainId, config.settlement.token, extra);
  if (!token) throw new Error("unallowlisted settlement token");
  const defaults = parseEnvVars({});
  const store = new Store(arg("--store"));
  const ctx: InstitutionContext = {
    env: { TRAVELPASS_EXT_URI: defaults.TRAVELPASS_EXT_URI },
    signer,
    secret: secrets.ENCRYPTION_KEY as Hex,
    wallet: walletFor(config.deployment.chainId, secrets.SIGNING_KEY as Hex, ledgerRpcUrl),
    store,
    ledger: {
      chainId: config.deployment.chainId,
      pub,
      registry,
      ledger: new LedgerClient(pub, config.deployment.ledger as Address),
      deployment: config.deployment,
    },
    baseUrl: config.coordinatorUrl,
    a2a: new A2AClient({ retries: 0 }),
    now: () => new Date(),
    address: (role) => config.addresses[role] as Address,
    endpoints: {
      "HANGANG-KR": config.institutions["HANGANG-KR"].endpoint,
      "HARBOUR-HK": config.institutions["HARBOUR-HK"].endpoint,
    },
    authenticate: true,
    policy,
    ...(policies ? { policies } : {}),
    settlement: {
      chainId: config.settlement.chainId,
      pub: settlementPub,
      sources: settlementSet.sources,
      token,
      reader: new TokenReader(settlementPub, token.address),
    },
  };
  stage = "HTTP listener";
  const service = await startInstitution(
    ctx,
    id,
    {
      coordinatorToken: secrets.COORDINATOR_TOKEN,
      ...(secrets.OPERATOR_TOKEN ? { operatorToken: secrets.OPERATOR_TOKEN } : {}),
    },
    Number(new URL(own.endpoint).port),
    Object.keys(raw).sort(),
  );
  console.log(
    JSON.stringify({
      ready: true,
      institution: id,
      pid: process.pid,
      signer: signer.address,
      port: service.port,
      administration: secrets.OPERATOR_TOKEN ? "operator-credential" : "disabled",
    }),
  );
  if (!secrets.OPERATOR_TOKEN)
    console.error(
      "Institution administration disabled: this profile has no OPERATOR_TOKEN (written by an older institution:profiles). Run `pnpm ops:rotate institution-operator-token --worker <this .env.local>` and restart, or regenerate profiles.",
    );
  const close = async () => {
    await service.close();
    store.db.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void close());
  process.on("SIGINT", () => void close());
}
void main().catch(() => {
  console.error(
    `Institution startup refused at ${stage}; check configuration locally. No credential values are logged.`,
  );
  process.exitCode = 1;
});
