import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { parseEnv } from "node:util";
import { publicClientFor, RegistryClient } from "@travelpass/chain";
import { ANVIL_ID, findPinnedToken, IsolatedDeploymentSchema, mockSettlementToken } from "@travelpass/config";
import { canonicalHash, sameAddress, x25519PublicKey } from "@travelpass/core";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { ZodType } from "zod";
import { loadCoordinatorProfile } from "../services/node/src/isolated-profile";
import { arg } from "./lib";
import { TunnelConfigSchema } from "./lib/loopback-tunnel";
import {
  institutionSecretsSchema,
  ownerApproverSchema,
  signerSecretsSchema,
  vendorSecretsSchema,
} from "./lib/role-config";

/**
 * Validates ONE role's configuration before it is started, as that role's OS user. Never prints a value:
 * details name files, fields and public facts only.
 *
 *   pnpm ops:check --role coordinator --secrets <dir>/.env.local --descriptor <world.json> [--reach]
 *   pnpm ops:check --role institution --institution HANGANG-KR --secrets <dir>/.env.local --descriptor <world.json> [--reach]
 *   pnpm ops:check --role signer --secrets <dir>/.env.local [--descriptor <world.json>] [--reach]
 *   pnpm ops:check --role vendor --secrets <VENDOR-SIGNER>/.env.local [--descriptor <world.json>] [--reach]
 *   pnpm ops:check --role owner --secrets <owner>/.env.local [--descriptor <world.json>]
 *   pnpm ops:check --role tunnel --secrets <role>/tunnels.json
 *
 * Checks: file permissions (600 file, no group/other access to its directory, owned by the current user), exact
 * schema, consistency with the public descriptor, and with --reach the RPC chain identity, the on-chain registered
 * identity and the health of the peers this role talks to. Exit code 1 when any check fails.
 */
type Check = { id: string; ok: boolean; detail: string };
const checks: Check[] = [];
const add = (id: string, ok: boolean, detail: string) => checks.push({ id, ok, detail });
const fields = (e: unknown) =>
  (e as { issues?: { path: PropertyKey[] }[] }).issues
    ? `invalid fields: ${(e as { issues: { path: PropertyKey[] }[] }).issues.map((i) => i.path.join(".") || "root").join(", ")}`
    : (e as Error).message.split("\n")[0].slice(0, 160);

function permissions(file: string) {
  if (!existsSync(file)) {
    add("file", false, `${basename(file)} not found`);
    return false;
  }
  if (process.platform === "win32") return true;
  const st = statSync(file);
  add("file-mode", (st.mode & 0o077) === 0, `${basename(file)} mode ${(st.mode & 0o777).toString(8)} (600 required)`);
  add("dir-mode", (statSync(dirname(file)).mode & 0o077) === 0, "credential directory has no group/other access");
  if (process.getuid) add("owner", st.uid === process.getuid(), "credential file owned by the user running the role");
  return true;
}
function schema<T>(file: string, s: ZodType<T>, json = false): T | undefined {
  try {
    const text = readFileSync(file, "utf8");
    const parsed = s.parse(json ? JSON.parse(text) : parseEnv(text));
    add("schema", true, "exact credential schema");
    return parsed;
  } catch (e) {
    add("schema", false, fields(e));
    return undefined;
  }
}
async function health(name: string, url: string) {
  try {
    const r = await fetch(new URL("/health", url), { signal: AbortSignal.timeout(3000) });
    add(`reach:${name}`, r.ok, `${name} /health HTTP ${r.status}`);
  } catch {
    add(`reach:${name}`, false, `${name} unreachable`);
  }
}
async function chain(name: string, url: string, expected: number) {
  try {
    const id = await publicClientFor(expected, url).getChainId();
    add(`rpc:${name}`, id === expected, `${name} RPC chain ${id} (expected ${expected})`);
  } catch {
    add(`rpc:${name}`, false, `${name} RPC unreachable`);
  }
}

async function main() {
  const role = arg("role");
  const file = arg("secrets") ?? "";
  const reach = process.argv.includes("--reach");
  const descriptorFile = arg("descriptor");
  let descriptor: ReturnType<typeof IsolatedDeploymentSchema.parse> | undefined;
  if (descriptorFile) {
    try {
      descriptor = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(descriptorFile, "utf8")));
      add("descriptor", true, `public descriptor for ledger chain ${descriptor.deployment.chainId}`);
    } catch (e) {
      add("descriptor", false, fields(e));
    }
  }
  if (!permissions(file)) return role;
  if (role === "tunnel") {
    const t = schema(file, TunnelConfigSchema, true);
    if (t)
      add(
        "links",
        true,
        `role ${t.role}: serves ${t.serve.map((s) => s.name).join(",") || "-"}; connects ${t.connect.map((c) => c.name).join(",") || "-"}`,
      );
    return role;
  }
  if (role === "owner") {
    if (basename(file) !== ".env.local") add("file", false, "owner key must be in its own .env.local");
    const s = schema(file, ownerApproverSchema);
    if (s) add("approver", true, `owner approver ${privateKeyToAccount(s.OWNER_APPROVER_KEY as Hex).address}`);
    return role;
  }
  if (role === "coordinator") {
    if (!descriptorFile || !descriptor) {
      add("descriptor", false, "--descriptor required");
      return role;
    }
    try {
      const p = loadCoordinatorProfile({ descriptor: descriptorFile, secrets: file });
      add(
        "profile",
        true,
        `coordinator profile consistent with descriptor; payer key held: ${!!p.keys.evm.agentProcurement}`,
      );
      add(
        "no-payer-key",
        !p.payerSigner || !p.keys.evm.agentProcurement,
        "with a separate signer the coordinator holds no payer key",
      );
      add(
        "no-vendor-key",
        !p.keys.evm.agentKowloon && !p.keys.evm.agentShadow && !p.keys.evm.agentBusan,
        "the coordinator holds no vendor agent key; vendor orders are signed by the separate vendor signer (F7)",
      );
      if (reach) {
        await chain("ledger", p.env.LEDGER_RPC_URL ?? descriptor.ledgerRpcUrl, descriptor.deployment.chainId);
        for (const [id, r] of Object.entries(p.remote)) await health(id, new URL(r.endpoint).origin);
        if (p.payerSigner) await health("payer-signer", p.payerSigner.endpoint);
        await health("vendor-signer", p.vendorSigner.endpoint);
      }
    } catch (e) {
      add("profile", false, fields(e));
    }
    return role;
  }
  if (role === "institution") {
    const id = arg("institution");
    if (id !== "HANGANG-KR" && id !== "HARBOUR-HK") {
      add("institution", false, "--institution HANGANG-KR|HARBOUR-HK");
      return role;
    }
    const s = schema(file, institutionSecretsSchema);
    if (!s || !descriptor) return role;
    const signer = privateKeyToAccount(s.SIGNING_KEY as Hex).address;
    try {
      const policy = JSON.parse(Buffer.from(s.POLICY_BASE64, "base64").toString("utf8"));
      add(
        "policy",
        canonicalHash(policy) === canonicalHash(descriptor.institutions[id].policy),
        "own policy equals the public descriptor's",
      );
    } catch {
      add("policy", false, "POLICY_BASE64 is not a JSON policy");
    }
    add("signer-public", true, `institution signer ${signer}`);
    add(
      "operator-credential",
      !!s.OPERATOR_TOKEN && s.OPERATOR_TOKEN !== s.COORDINATOR_TOKEN,
      s.OPERATOR_TOKEN
        ? "separate institution operator credential present (administrative routes)"
        : "OPERATOR_TOKEN missing (older profile): administration disabled; run ops:rotate institution-operator-token",
    );
    if (reach) {
      const url = s.LEDGER_RPC_URL ?? descriptor.ledgerRpcUrl;
      await chain("ledger", url, descriptor.deployment.chainId);
      try {
        const reg = await new RegistryClient(
          publicClientFor(descriptor.deployment.chainId, url),
          descriptor.deployment.registry as Address,
        ).getInstitution(id);
        add(
          "registered-identity",
          !!reg && sameAddress(reg.signer, signer) && reg.encryptionKey === x25519PublicKey(s.ENCRYPTION_KEY as Hex),
          "signing and encryption keys match the on-chain registry entry",
        );
      } catch {
        add("registered-identity", false, "registry unreadable");
      }
      const peer = id === "HANGANG-KR" ? "HARBOUR-HK" : "HANGANG-KR";
      await health(peer, new URL(descriptor.institutions[peer].endpoint).origin);
    }
    return role;
  }
  if (role === "signer") {
    const s = schema(file, signerSecretsSchema);
    if (!s) return role;
    const chainId = Number(s.SETTLEMENT_CHAIN_ID);
    const extra = chainId === ANVIL_ID ? [mockSettlementToken(ANVIL_ID, s.SETTLEMENT_TOKEN as Address)] : [];
    const token = findPinnedToken(chainId, s.SETTLEMENT_TOKEN, extra);
    add(
      "token",
      !!token && token.decimals === Number(s.TOKEN_DECIMALS),
      "settlement token pinned with matching decimals",
    );
    const keys = [s.PAYER_KEY, s.TRANSPORT_KEY].map((k) => privateKeyToAccount(k as Hex).address);
    add(
      "distinct-keys",
      !sameAddress(keys[0] as string, keys[1] as string) &&
        !sameAddress(keys[1] as string, s.COORDINATOR_IDENTITY_ADDRESS),
      "payer, transport and coordinator identities differ",
    );
    add(
      "limits",
      BigInt(s.MAX_PER_PAYMENT_RAW) > 0n && BigInt(s.MAX_PER_PAYMENT_RAW) <= BigInt(s.DAILY_BUDGET_RAW),
      "0 < per-payment limit <= daily budget",
    );
    if (descriptor) {
      add(
        "trust-roots",
        sameAddress(s.REGISTRY_ADDRESS, descriptor.deployment.registry) &&
          sameAddress(s.LEDGER_ADDRESS, descriptor.deployment.ledger) &&
          sameAddress(s.SETTLEMENT_TOKEN, descriptor.settlement.token) &&
          Number(s.LEDGER_CHAIN_ID) === descriptor.deployment.chainId,
        "own trust roots equal the public descriptor's",
      );
      add(
        "payer-public",
        sameAddress(keys[0] as string, descriptor.addresses.agentProcurement as string),
        "payer key matches the published payer address",
      );
    }
    if (reach) {
      await chain("ledger", s.LEDGER_RPC_URL, Number(s.LEDGER_CHAIN_ID));
      await chain("settlement", s.SETTLEMENT_RPC_URL, chainId);
    }
    return role;
  }
  if (role === "vendor") {
    const s = schema(file, vendorSecretsSchema);
    if (!s) return role;
    const vendorKeys = {
      agentKowloon: s.AGENT_KOWLOON_PK,
      agentShadow: s.AGENT_SHADOW_PK,
      agentBusan: s.AGENT_BUSAN_PK,
    } as const;
    const transport = privateKeyToAccount(s.TRANSPORT_KEY as Hex).address;
    const addrs = Object.values(vendorKeys).map((k) => privateKeyToAccount(k as Hex).address);
    add(
      "distinct-keys",
      new Set([...addrs, transport, s.COORDINATOR_IDENTITY_ADDRESS].map((a) => a.toLowerCase())).size === 5,
      "vendor agent, transport and coordinator identities differ",
    );
    if (descriptor) {
      add(
        "trust-roots",
        sameAddress(s.REGISTRY_ADDRESS, descriptor.deployment.registry) &&
          Number(s.LEDGER_CHAIN_ID) === descriptor.deployment.chainId,
        "own registry and ledger chain equal the public descriptor's",
      );
      add(
        "vendor-public",
        Object.entries(vendorKeys).every(([role, key]) =>
          sameAddress(privateKeyToAccount(key as Hex).address, descriptor.addresses[role] as string),
        ),
        "vendor agent keys match the published vendor agent addresses",
      );
    }
    if (reach) await chain("ledger", s.LEDGER_RPC_URL, Number(s.LEDGER_CHAIN_ID));
    return role;
  }
  add("role", false, "--role coordinator|institution|signer|vendor|owner|tunnel");
  return role;
}
const role = await main();
const ok = checks.length > 0 && checks.every((c) => c.ok);
console.log(JSON.stringify({ role, ok, checks }, null, 2));
if (!ok) process.exitCode = 1;
