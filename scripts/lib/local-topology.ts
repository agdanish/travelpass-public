import { randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicClientFor, RegistryClient, walletFor } from "@travelpass/chain";
import {
  ANVIL_ID,
  EVM_ROLES,
  type EvmRole,
  type KeySet,
  parseEnvVars,
  sandboxKeySet,
  X25519_ROLES,
} from "@travelpass/config";
import { ensureAnvilDeployment } from "@travelpass/node";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { defaultInstitutionPolicy } from "../../services/node/src/institution-context";
import { writeInstitutionProfiles } from "../../services/node/src/isolated-profile";
import type { TunnelConfig } from "./loopback-tunnel";

/**
 * Local-anvil provisioning for the separately deployed topology (deploy/compose.yaml). One owner bootstrap creates
 * every role's credentials, exactly as `institution:profiles` does on the live host, then splits them into one
 * directory per role so that each role's volume holds only its own secrets plus the public descriptor.
 *
 * Anvil + mock HSP only: it refuses any RPC whose chain is not 31337 and never touches a public network.
 */
export const TOPOLOGY_ROLES = ["coordinator", "hangang", "harbour", "signer", "vendor", "owner"] as const;
export type TopologyRole = (typeof TOPOLOGY_ROLES)[number];

/** In-namespace ports. They are private to each role's network namespace and never published to the host. */
export type TopologyPorts = { coordinator: number; hangang: number; harbour: number; signer: number; vendor: number };
export const TOPOLOGY_PORTS: TopologyPorts = {
  coordinator: 14000,
  hangang: 14101,
  harbour: 14102,
  signer: 14103,
  vendor: 14104,
};
/** Tunnel listener port for a provider = its service port + this offset. */
export const TUNNEL_OFFSET = 10000;

type Link = { provider: Exclude<TopologyRole, "owner">; consumer: TopologyRole; service: keyof TopologyPorts };
/** Exactly the links the protocol needs; anything else is unreachable by construction. */
export const TOPOLOGY_LINKS: readonly Link[] = [
  { provider: "hangang", consumer: "coordinator", service: "hangang" },
  { provider: "harbour", consumer: "coordinator", service: "harbour" },
  { provider: "signer", consumer: "coordinator", service: "signer" },
  { provider: "vendor", consumer: "coordinator", service: "vendor" },
  { provider: "harbour", consumer: "hangang", service: "harbour" },
  { provider: "hangang", consumer: "harbour", service: "hangang" },
  { provider: "signer", consumer: "owner", service: "signer" },
  { provider: "coordinator", consumer: "owner", service: "coordinator" },
];

export function tunnelConfigs(o: { ports?: TopologyPorts; hosts?: Partial<Record<TopologyRole, string>> } = {}) {
  const ports = o.ports ?? TOPOLOGY_PORTS;
  const configs = Object.fromEntries(
    TOPOLOGY_ROLES.map((role) => [role, { v: 1, role, serve: [], connect: [] }]),
  ) as unknown as Record<
    TopologyRole,
    {
      v: 1;
      role: TopologyRole;
      serve: NonNullable<TunnelConfig["serve"]>;
      connect: NonNullable<TunnelConfig["connect"]>;
    }
  >;
  for (const link of TOPOLOGY_LINKS) {
    const psk = randomBytes(32).toString("hex");
    const port = ports[link.service];
    const serve = configs[link.provider].serve;
    let entry = serve.find((s) => s.name === link.service);
    if (!entry) {
      entry = { name: link.service, listenPort: port + TUNNEL_OFFSET, targetPort: port, peers: {} };
      serve.push(entry);
    }
    entry.peers[link.consumer] = psk;
    configs[link.consumer].connect.push({
      name: link.service,
      listenPort: port,
      host: o.hosts?.[link.provider] ?? link.provider,
      port: port + TUNNEL_OFFSET,
      psk,
    });
  }
  return configs;
}

/** Fresh random identities for every role (never the publicly known sandbox keys) and strong service tokens. */
export function freshKeySet(): KeySet {
  const keys = sandboxKeySet();
  for (const role of Object.keys(EVM_ROLES) as EvmRole[]) keys.evm[role] = generatePrivateKey();
  for (const role of Object.keys(X25519_ROLES) as (keyof KeySet["x25519"])[])
    keys.x25519[role] = `0x${randomBytes(32).toString("hex")}`;
  for (const role of Object.keys(keys.tokens) as (keyof KeySet["tokens"])[])
    keys.tokens[role] = randomBytes(24).toString("hex");
  return { ...keys, source: "env" };
}

const writeSecret = (file: string, text: string) => writeFileSync(file, text, { mode: 0o600, flag: "wx" });

export async function provisionLocalTopology(o: {
  /** Anvil RPC as every role reaches it (e.g. http://anvil:18545 inside compose). */
  rpcUrl: string;
  /** Output root: one sub-directory per role is created; must not exist yet. */
  out: string;
  /** Path at which each role sees its own directory at runtime (e.g. /srv/role); defaults to out/<role>. */
  mountPoint?: string;
  ports?: TopologyPorts;
  hosts?: Partial<Record<TopologyRole, string>>;
  maxPerPaymentRaw?: bigint;
  dailyBudgetRaw?: bigint;
}) {
  if (existsSync(o.out)) throw new Error("topology output already exists; refusing to overwrite credentials");
  const chainId = await publicClientFor(ANVIL_ID, o.rpcUrl).getChainId();
  if (chainId !== ANVIL_ID) throw new Error("local topology provisioning is anvil-only");
  const ports = o.ports ?? TOPOLOGY_PORTS;
  const loop = (port: number, path = "/") => `http://127.0.0.1:${port}${path}`;
  const keys = freshKeySet();
  const work = mkdtempSync(join(tmpdir(), "travelpass-topology-"));
  try {
    const coordinatorUrl = loop(ports.coordinator);
    const deployment = await ensureAnvilDeployment({ keys, rpcUrl: o.rpcUrl, baseUrl: coordinatorUrl, root: work });
    if (!deployment.mockUsdc) throw new Error("local mock settlement token missing");
    const endpoints = {
      "HANGANG-KR": loop(ports.hangang, "/a2a/institutions/HANGANG-KR"),
      "HARBOUR-HK": loop(ports.harbour, "/a2a/institutions/HARBOUR-HK"),
    };
    const registry = new RegistryClient(publicClientFor(ANVIL_ID, o.rpcUrl), deployment.registry as Address);
    for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const) {
      const current = await registry.getInstitution(id);
      if (!current) throw new Error("local institution was not seeded");
      const role = id === "HANGANG-KR" ? "instHangang" : "instHarbour";
      await registry.updateInstitution(
        walletFor(ANVIL_ID, keys.evm[role], o.rpcUrl),
        id,
        current.signer,
        current.encryptionKey,
        endpoints[id],
      );
    }
    const ownerApproverKey = generatePrivateKey();
    const ownerApprover = privateKeyToAccount(ownerApproverKey).address;
    const runtimeDir = (role: TopologyRole) => o.mountPoint ?? join(o.out, role);
    const descriptor = {
      deployment,
      coordinatorUrl,
      ledgerRpcUrl: o.rpcUrl,
      settlement: { chainId: ANVIL_ID, rpcUrl: o.rpcUrl, token: deployment.mockUsdc },
      addresses: Object.fromEntries(
        Object.entries(keys.evm).map(([role, key]) => [role, privateKeyToAccount(key).address]),
      ),
      payerSigner: { endpoint: loop(ports.signer) },
      vendorSigner: { endpoint: loop(ports.vendor) },
      institutions: {
        "HANGANG-KR": {
          endpoint: endpoints["HANGANG-KR"],
          policy: { ...defaultInstitutionPolicy(), version: "KR-policy-v1" },
        },
        "HARBOUR-HK": {
          endpoint: endpoints["HARBOUR-HK"],
          policy: { ...defaultInstitutionPolicy(), version: "HK-policy-v1" },
        },
      },
    };
    const env = parseEnvVars({
      HSP_MODE: "mock",
      APPROVAL_MODE: "interactive",
      LEDGER_NETWORK: "anvil",
      LEDGER_RPC_URL: o.rpcUrl,
      SETTLEMENT_RPC_URL: o.rpcUrl,
      DATA_DIR: join(runtimeDir("coordinator"), "data"),
    });
    const profiles = await writeInstitutionProfiles({
      root: join(work, "profiles"),
      descriptor,
      env,
      keys,
      payerSigner: {
        ownerApprover,
        tokenDecimals: 6,
        maxPerPaymentRaw: o.maxPerPaymentRaw ?? 1_100_000n,
        dailyBudgetRaw: o.dailyBudgetRaw ?? 25_000_000n,
      },
    });
    const tunnels = tunnelConfigs({ ports, ...(o.hosts ? { hosts: o.hosts } : {}) });
    mkdirSync(o.out, { recursive: true, mode: 0o700 });
    const roleDir = (role: TopologyRole) => {
      const dir = join(o.out, role);
      mkdirSync(dir, { mode: 0o700 });
      cpSync(profiles.descriptor, join(dir, "world.json"));
      chmodSync(join(dir, "world.json"), 0o644);
      writeSecret(join(dir, "tunnels.json"), `${JSON.stringify(tunnels[role], null, 2)}\n`);
      return dir;
    };
    const copySecret = (from: string, dir: string) => {
      cpSync(from, join(dir, ".env.local"));
      chmodSync(join(dir, ".env.local"), 0o600);
    };
    const coordinator = roleDir("coordinator");
    copySecret(profiles.coordinator, coordinator);
    mkdirSync(join(coordinator, "data"), { mode: 0o700 });
    copySecret(profiles.workers["HANGANG-KR"].secrets, roleDir("hangang"));
    copySecret(profiles.workers["HARBOUR-HK"].secrets, roleDir("harbour"));
    copySecret(profiles.payerSigner.secrets, roleDir("signer"));
    copySecret(profiles.vendorSigner.secrets, roleDir("vendor"));
    // Owner approval device: its own approval key, and only the coordinator APPROVER token (no other coordinator
    // secret). Both are owner credentials in the live topology too (signer:approve, coordinator:approve).
    const owner = roleDir("owner");
    mkdirSync(join(owner, "approver"), { mode: 0o700 });
    writeSecret(join(owner, "approver", ".env.local"), `OWNER_APPROVER_KEY="${ownerApproverKey}"\n`);
    mkdirSync(join(owner, "coordinator-approver"), { mode: 0o700 });
    writeSecret(join(owner, "coordinator-approver", ".env.local"), `APPROVER_TOKEN="${keys.tokens.approver}"\n`);
    writeFileSync(join(owner, "owner.json"), `${JSON.stringify({ ownerApprover }, null, 2)}\n`, { mode: 0o644 });
    return {
      deployment,
      ownerApprover,
      dirs: Object.fromEntries(TOPOLOGY_ROLES.map((r) => [r, join(o.out, r)])) as Record<TopologyRole, string>,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
