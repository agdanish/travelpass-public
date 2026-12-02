import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseEnv } from "node:util";
import {
  ANVIL_ID,
  addressOf,
  containsSecret,
  type Env,
  EVM_ROLES,
  type IsolatedDeployment,
  IsolatedDeploymentSchema,
  isIsolatedLoopbackUrl,
  type KeySet,
  ledgerChainId,
  parseEnvVars,
  resolveKeys,
  secretValues,
  TOKEN_ROLES,
  VENDOR_AGENT_ROLES,
} from "@travelpass/config";
import { type SignedAgentAuthority, SignedAgentAuthoritySchema, signAuthority } from "@travelpass/core";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { RemoteInstitutionConfig } from "./institution-remote";
import { procurementMandateTerms } from "./runtime";
import type { RemotePayerSignerConfig } from "./signer-server";
import type { RemoteVendorSignerConfig } from "./vendor-signer";
import type { InstitutionId } from "./world";

/** Environment names of the vendor agent keys; never allowed in a coordinator profile (F7). */
export const VENDOR_KEY_NAMES = VENDOR_AGENT_ROLES.map((role) => EVM_ROLES[role]);

const IDS = ["HANGANG-KR", "HARBOUR-HK"] as const;
const envText = (data: Record<string, unknown>) =>
  Object.entries(data)
    .filter(([, v]) => v !== undefined)
    .map(([name, value]) => `${name}=${JSON.stringify(String(value))}\n`)
    .join("");
export const profilePaths = (root: string) => ({
  root,
  descriptor: join(root, "world.json"),
  coordinator: join(root, "coordinator", ".env.local"),
  payerSigner: { secrets: join(root, "PAYER-SIGNER", ".env.local"), store: join(root, "PAYER-SIGNER", "signer.db") },
  vendorSigner: {
    secrets: join(root, "VENDOR-SIGNER", ".env.local"),
    store: join(root, "VENDOR-SIGNER", "vendor.db"),
  },
  workers: Object.fromEntries(
    IDS.map((id) => [id, { secrets: join(root, id, ".env.local"), store: join(root, id, "institution.db") }]),
  ) as Record<InstitutionId, { secrets: string; store: string }>,
});

/** Finite owner bootstrap only. Never creates wallets, rotates institution keys, writes chain state or overwrites profiles. */
export type PayerSignerProvisioning = {
  /** Public address only: the owner's approval key is never written by this bootstrap or given to the coordinator. */
  ownerApprover: Address;
  tokenDecimals: number;
  maxPerPaymentRaw: bigint;
  dailyBudgetRaw: bigint;
  maxWindowSeconds?: number;
};

export async function writeInstitutionProfiles(o: {
  root: string;
  descriptor: IsolatedDeployment;
  env: Env;
  keys: KeySet;
  payerSigner?: PayerSignerProvisioning;
  /**
   * Optional advisory model for the coordinator only (objective interpretation and rationale wording). The model has
   * no payment authority; only these four settings are accepted, and only the coordinator profile receives them.
   */
  llm?: { provider: string; model: string; apiKey?: string; baseUrl?: string };
}) {
  if (!!o.descriptor.payerSigner !== !!o.payerSigner)
    throw new Error("Payer signer endpoint and signer provisioning must be configured together");
  const descriptor = IsolatedDeploymentSchema.parse(o.descriptor);
  if (!descriptor.vendorSigner)
    throw new Error("Isolated profiles require a vendor signer endpoint (F7): vendor keys never enter the coordinator");
  const text = JSON.stringify(descriptor, null, 2);
  const configured = [
    ...secretValues(envText(o.env)),
    ...Object.values(o.keys.evm),
    ...Object.values(o.keys.x25519),
    ...Object.values(o.keys.tokens).filter((token) => token.length >= 16),
  ].map((secret) => secret.toLowerCase());
  if (containsSecret(text, configured))
    throw new Error("Public descriptor contains configured secret material; use public RPC endpoints");
  if (existsSync(o.root)) throw new Error("Profile directory already exists; refusing to overwrite credentials");
  mkdirSync(dirname(o.root), { recursive: true, mode: 0o700 });
  mkdirSync(o.root, { mode: 0o700 });
  const paths = profilePaths(o.root);
  const tokens = Object.fromEntries(IDS.map((id) => [id, randomBytes(32).toString("hex")])) as Record<
    InstitutionId,
    string
  >;
  // Institution operator credentials (F3): administrative authority over each institution, written ONLY into that
  // institution's own profile. The coordinator profile never receives them.
  const operatorTokens = Object.fromEntries(IDS.map((id) => [id, randomBytes(32).toString("hex")])) as Record<
    InstitutionId,
    string
  >;
  const coordinator: Record<string, unknown> = {
    HSP_MODE: descriptor.deployment.chainId === ANVIL_ID ? "mock" : "mcp",
    LEDGER_NETWORK: o.env.LEDGER_NETWORK,
    APPROVAL_MODE: descriptor.deployment.chainId === ANVIL_ID ? o.env.APPROVAL_MODE : "interactive",
    HSP_MCP_URL: o.env.HSP_MCP_URL,
    HSP_MERCHANT_NAME: o.env.HSP_MERCHANT_NAME,
    HSP_MAX_FEE_USD: o.env.HSP_MAX_FEE_USD,
    HSP_MAX_RATE_SLIPPAGE_BPS: o.env.HSP_MAX_RATE_SLIPPAGE_BPS,
    DATA_DIR: o.env.DATA_DIR,
    LEDGER_RPC_URL: o.env.LEDGER_RPC_URL,
    SETTLEMENT_RPC_URL: o.env.SETTLEMENT_RPC_URL,
    SETTLEMENT_RPC_FALLBACK_URLS: o.env.SETTLEMENT_RPC_FALLBACK_URLS,
    SETTLEMENT_CHAIN_ID: descriptor.settlement.chainId,
    LLM_PROVIDER: o.llm?.provider ?? "none",
    ...(o.llm
      ? {
          LLM_MODEL: o.llm.model,
          ...(o.llm.apiKey ? { LLM_API_KEY: o.llm.apiKey } : {}),
          ...(o.llm.baseUrl ? { LLM_BASE_URL: o.llm.baseUrl } : {}),
        }
      : {}),
    X25519_REGULATOR_SK: o.keys.x25519.REGULATOR,
    HANGANG_COORDINATOR_TOKEN: tokens["HANGANG-KR"],
    HARBOUR_COORDINATOR_TOKEN: tokens["HARBOUR-HK"],
  };
  // Mutually authenticated signer transport: each side holds only its own identity key and pins the other's
  // public address. Neither key confers payment authority.
  const coordinatorIdentityKey = generatePrivateKey();
  const signerTransportKey = generatePrivateKey();
  if (o.payerSigner) {
    coordinator.PAYER_SIGNER_CLIENT_KEY = coordinatorIdentityKey;
    coordinator.PAYER_SIGNER_TRANSPORT_ADDRESS = addressOf(signerTransportKey);
    // The principal signs the fixed mandate offline here; the coordinator receives only the signed mandate.
    const mandate = await signAuthority(
      privateKeyToAccount(o.keys.evm.principalMirae),
      procurementMandateTerms({
        principalSigner: addressOf(o.keys.evm.principalMirae),
        agent: addressOf(o.keys.evm.agentProcurement),
        settlement: { chainId: descriptor.settlement.chainId, token: descriptor.settlement.token as Address },
        // F5: the principal commits to the owner's approver, so a proof bundle cannot silently omit its approval.
        ownerApprover: o.payerSigner.ownerApprover,
      }),
    );
    coordinator.PROCUREMENT_MANDATE_B64 = Buffer.from(JSON.stringify(mandate), "utf8").toString("base64");
  }
  // Vendor signing boundary (F7): the coordinator gets only a vendor-channel transport identity and the pinned
  // vendor-signer identity; the vendor agent keys go to the vendor signer's own profile.
  const vendorClientKey = generatePrivateKey();
  const vendorTransportKey = generatePrivateKey();
  coordinator.VENDOR_SIGNER_CLIENT_KEY = vendorClientKey;
  coordinator.VENDOR_SIGNER_TRANSPORT_ADDRESS = addressOf(vendorTransportKey);
  for (const [role, name] of Object.entries(EVM_ROLES)) {
    if (
      (VENDOR_AGENT_ROLES as readonly string[]).includes(role) ||
      role === "instHangang" ||
      role === "instHarbour" ||
      (role === "deployer" && descriptor.deployment.chainId !== ANVIL_ID) ||
      ((role === "agentProcurement" || role === "principalMirae") && o.payerSigner)
    )
      continue;
    coordinator[name] = o.keys.evm[role as keyof KeySet["evm"]];
  }
  for (const [role, name] of Object.entries(TOKEN_ROLES)) {
    const token = o.keys.tokens[role as keyof KeySet["tokens"]];
    // Local default tokens are deliberately short and are supplied by resolveKeys,
    // not persisted into a profile whose environment parser rejects them.
    if (descriptor.deployment.chainId !== ANVIL_ID || token.length >= 16) coordinator[name] = token;
  }
  const coordinatorText = envText(coordinator);
  if (Object.values(operatorTokens).some((token) => coordinatorText.includes(token)))
    throw new Error("Institution operator credential must never enter the coordinator profile");
  if (
    VENDOR_KEY_NAMES.some((name) => coordinatorText.includes(`${name}=`)) ||
    VENDOR_AGENT_ROLES.some((role) => coordinatorText.toLowerCase().includes(o.keys.evm[role].toLowerCase()))
  )
    throw new Error("Vendor agent keys must never enter the coordinator profile");
  const vendorOperatorToken = randomBytes(32).toString("hex");
  mkdirSync(dirname(paths.coordinator), { mode: 0o700 });
  writeFileSync(paths.coordinator, coordinatorText, { mode: 0o600, flag: "wx" });
  for (const id of IDS) {
    const role = id === "HANGANG-KR" ? "instHangang" : "instHarbour";
    const kid = id === "HANGANG-KR" ? "HANGANG" : "HARBOUR";
    mkdirSync(dirname(paths.workers[id].secrets), { mode: 0o700 });
    writeFileSync(
      paths.workers[id].secrets,
      envText({
        SIGNING_KEY: o.keys.evm[role],
        ENCRYPTION_KEY: o.keys.x25519[kid],
        COORDINATOR_TOKEN: tokens[id],
        OPERATOR_TOKEN: operatorTokens[id],
        POLICY_BASE64: Buffer.from(JSON.stringify(descriptor.institutions[id].policy), "utf8").toString("base64"),
        LEDGER_RPC_URL: o.env.LEDGER_RPC_URL,
        SETTLEMENT_RPC_URL: o.env.SETTLEMENT_RPC_URL,
        SETTLEMENT_RPC_FALLBACK_URLS: o.env.SETTLEMENT_RPC_FALLBACK_URLS,
      }),
      { mode: 0o600, flag: "wx" },
    );
  }
  if (o.payerSigner) {
    const ps = o.payerSigner;
    mkdirSync(dirname(paths.payerSigner.secrets), { mode: 0o700 });
    writeFileSync(
      paths.payerSigner.secrets,
      envText({
        PAYER_KEY: o.keys.evm.agentProcurement,
        TRANSPORT_KEY: signerTransportKey,
        COORDINATOR_IDENTITY_ADDRESS: addressOf(coordinatorIdentityKey),
        OWNER_APPROVER_ADDRESS: ps.ownerApprover,
        PRINCIPAL_SIGNER_ADDRESS: addressOf(o.keys.evm.principalMirae),
        LEDGER_CHAIN_ID: descriptor.deployment.chainId,
        REGISTRY_ADDRESS: descriptor.deployment.registry,
        LEDGER_ADDRESS: descriptor.deployment.ledger,
        SETTLEMENT_CHAIN_ID: descriptor.settlement.chainId,
        SETTLEMENT_TOKEN: descriptor.settlement.token,
        TOKEN_DECIMALS: ps.tokenDecimals,
        MAX_PER_PAYMENT_RAW: ps.maxPerPaymentRaw.toString(),
        DAILY_BUDGET_RAW: ps.dailyBudgetRaw.toString(),
        MAX_WINDOW_SECONDS: ps.maxWindowSeconds ?? 3660,
        LEDGER_RPC_URL: o.env.LEDGER_RPC_URL ?? descriptor.ledgerRpcUrl,
        SETTLEMENT_RPC_URL: o.env.SETTLEMENT_RPC_URL ?? descriptor.settlement.rpcUrl,
        SETTLEMENT_RPC_FALLBACK_URLS: o.env.SETTLEMENT_RPC_FALLBACK_URLS,
      }),
      { mode: 0o600, flag: "wx" },
    );
  }
  mkdirSync(dirname(paths.vendorSigner.secrets), { mode: 0o700 });
  writeFileSync(
    paths.vendorSigner.secrets,
    envText({
      ...Object.fromEntries(VENDOR_AGENT_ROLES.map((role) => [EVM_ROLES[role], o.keys.evm[role]])),
      TRANSPORT_KEY: vendorTransportKey,
      COORDINATOR_IDENTITY_ADDRESS: addressOf(vendorClientKey),
      OPERATOR_TOKEN: vendorOperatorToken,
      LEDGER_CHAIN_ID: descriptor.deployment.chainId,
      REGISTRY_ADDRESS: descriptor.deployment.registry,
      LEDGER_RPC_URL: o.env.LEDGER_RPC_URL ?? descriptor.ledgerRpcUrl,
    }),
    { mode: 0o600, flag: "wx" },
  );
  writeFileSync(paths.descriptor, `${text}\n`, { mode: 0o600, flag: "wx" });
  return paths;
}

/** Loads ONLY the coordinator's own profile; never reads the repository-wide .env.local. */
export function loadCoordinatorProfile(input: { descriptor: string; secrets: string }) {
  if (basename(input.secrets) !== ".env.local") throw new Error("Own .env.local required");
  if (process.platform !== "win32" && statSync(input.secrets).mode & 0o077)
    throw new Error("Coordinator profile must have mode 600");
  const raw = parseEnv(readFileSync(input.secrets, "utf8"));
  if (Object.keys(raw).some((name) => name.includes("OPERATOR_TOKEN")))
    throw new Error("Coordinator profile must not hold an institution operator credential");
  if (VENDOR_KEY_NAMES.some((name) => name in raw))
    throw new Error(
      "Coordinator profile must not hold vendor agent keys (F7); migrate them with `pnpm ops:rotate vendor-signer`",
    );
  const env = parseEnvVars(raw);
  const config = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(input.descriptor, "utf8")));
  if (!config.vendorSigner)
    throw new Error(
      "Isolated coordinator requires the separate vendor signer (F7); migrate with `pnpm ops:rotate vendor-signer`",
    );
  if (ledgerChainId(env.LEDGER_NETWORK) !== config.deployment.chainId)
    throw new Error("Profile/deployment network mismatch");
  if (config.deployment.chainId !== ANVIL_ID && (env.HSP_MODE !== "mcp" || env.APPROVAL_MODE !== "interactive"))
    throw new Error("Live profiles require MCP and interactive owner approvals");
  const keys = resolveKeys(env, config.deployment.chainId, "coordinator", {
    externalPayerSigner: !!config.payerSigner,
    externalVendorSigner: true,
  });
  const vendorClientKey = raw.VENDOR_SIGNER_CLIENT_KEY;
  const vendorPinned = raw.VENDOR_SIGNER_TRANSPORT_ADDRESS;
  if (!vendorClientKey || !/^0x[0-9a-fA-F]{64}$/.test(vendorClientKey))
    throw new Error("Vendor signer coordinator identity key required");
  if (!vendorPinned || !/^0x[0-9a-fA-F]{40}$/.test(vendorPinned))
    throw new Error("Pinned vendor signer identity required");
  const vendorIdentity = addressOf(vendorClientKey as Hex);
  if (
    Object.values(config.addresses).some((a) => a.toLowerCase() === vendorIdentity.toLowerCase()) ||
    (raw.PAYER_SIGNER_CLIENT_KEY && raw.PAYER_SIGNER_CLIENT_KEY.toLowerCase() === vendorClientKey.toLowerCase())
  )
    throw new Error("Vendor signer coordinator identity must be a dedicated key");
  const vendorSigner: RemoteVendorSignerConfig = {
    endpoint: config.vendorSigner.endpoint,
    clientKey: vendorClientKey as Hex,
    signerTransportAddress: vendorPinned as Address,
  };
  for (const [role, key] of Object.entries(keys.evm))
    if (addressOf(key).toLowerCase() !== config.addresses[role]?.toLowerCase())
      throw new Error("Owned credential does not match public descriptor");
  const remote = Object.fromEntries(
    IDS.map((id) => {
      const token = raw[id === "HANGANG-KR" ? "HANGANG_COORDINATOR_TOKEN" : "HARBOUR_COORDINATOR_TOKEN"];
      if (!token || token.length < 16) throw new Error("Distinct institution command credentials required");
      return [id, { endpoint: config.institutions[id].endpoint, coordinatorToken: token }];
    }),
  ) as Record<InstitutionId, RemoteInstitutionConfig>;
  if (remote["HANGANG-KR"].coordinatorToken === remote["HARBOUR-HK"].coordinatorToken)
    throw new Error("Institution command credentials must differ");
  let payerSigner: RemotePayerSignerConfig | undefined;
  if (config.payerSigner) {
    const clientKey = raw.PAYER_SIGNER_CLIENT_KEY;
    const pinned = raw.PAYER_SIGNER_TRANSPORT_ADDRESS;
    if (!clientKey || !/^0x[0-9a-fA-F]{64}$/.test(clientKey))
      throw new Error("Payer signer coordinator identity key required");
    if (!pinned || !/^0x[0-9a-fA-F]{40}$/.test(pinned)) throw new Error("Pinned payer signer identity required");
    const identity = addressOf(clientKey as Hex);
    if (Object.values(keys.evm).some((k) => addressOf(k).toLowerCase() === identity.toLowerCase()))
      throw new Error("Payer signer coordinator identity must be a dedicated key");
    const remoteSigner = !isIsolatedLoopbackUrl(config.payerSigner.endpoint, "/");
    const caFile = raw.PAYER_SIGNER_TLS_CA_FILE;
    if (caFile && !remoteSigner) throw new Error("TLS CA applies only to a remote HTTPS payer signer");
    payerSigner = {
      endpoint: config.payerSigner.endpoint,
      clientKey: clientKey as Hex,
      signerTransportAddress: pinned as Address,
      expectedPayer: config.addresses.agentProcurement as Address,
      ...(caFile ? { tlsCa: readFileSync(caFile, "utf8") } : {}),
    };
  }
  let presignedMandate: SignedAgentAuthority | undefined;
  if (config.payerSigner) {
    if (!raw.PROCUREMENT_MANDATE_B64) throw new Error("Principal-signed procurement mandate required");
    presignedMandate = SignedAgentAuthoritySchema.parse(
      JSON.parse(Buffer.from(raw.PROCUREMENT_MANDATE_B64, "base64").toString("utf8")),
    );
  }
  return {
    env,
    keys,
    config,
    remote,
    payerSigner,
    vendorSigner,
    presignedMandate,
    publicAddresses: config.addresses as Record<keyof KeySet["evm"], Address>,
  };
}
