import { type Hex, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ANVIL_ID } from "./chains";
import type { Env } from "./env";

export const EVM_ROLES = {
  deployer: "DEPLOYER_PK",
  regulator: "REGULATOR_PK",
  instHangang: "INST_HANGANG_PK",
  instHarbour: "INST_HARBOUR_PK",
  agentProcurement: "AGENT_PROCUREMENT_PK",
  agentKowloon: "AGENT_KOWLOON_PK",
  agentShadow: "AGENT_SHADOW_PK",
  agentBusan: "AGENT_BUSAN_PK",
  principalMirae: "PRINCIPAL_MIRAE_PK",
  principalKowloon: "PRINCIPAL_KOWLOON_PK",
  principalShadow: "PRINCIPAL_SHADOW_PK",
  principalBusan: "PRINCIPAL_BUSAN_PK",
  attacker: "ATTACKER_PK",
} as const satisfies Record<string, keyof Env>;

export const X25519_ROLES = {
  HANGANG: "X25519_HANGANG_SK",
  HARBOUR: "X25519_HARBOUR_SK",
  REGULATOR: "X25519_REGULATOR_SK",
} as const satisfies Record<string, keyof Env>;

export const TOKEN_ROLES = {
  admin: "ADMIN_TOKEN",
  approver: "APPROVER_TOKEN",
  regulator: "REGULATOR_TOKEN",
  integrator: "INTEGRATOR_TOKEN",
} as const;

export type EvmRole = keyof typeof EVM_ROLES;
/**
 * Vendor agent keys (F7). With a separate vendor signing process they live only in that process's own profile;
 * the coordinator profile never holds them.
 */
export const VENDOR_AGENT_ROLES = ["agentKowloon", "agentShadow", "agentBusan"] as const satisfies readonly EvmRole[];
export type X25519Role = keyof typeof X25519_ROLES;

export type KeySet = {
  source: "env" | "sandbox";
  evm: Record<EvmRole, Hex>;
  x25519: Record<X25519Role, Hex>;
  tokens: Record<keyof typeof TOKEN_ROLES, string>;
};

/**
 * Deterministic, PUBLICLY KNOWN keys for the local sandbox (anvil only). They let a judge run
 * `pnpm demo` with zero setup. They are refused on every other chain.
 */
export function sandboxKey(label: string): Hex {
  return keccak256(toBytes(`travelpass-sandbox/v1/${label}`));
}

export function sandboxKeySet(): KeySet {
  const evm = Object.fromEntries(Object.keys(EVM_ROLES).map((r) => [r, sandboxKey(`evm/${r}`)])) as KeySet["evm"];
  const x25519 = Object.fromEntries(
    Object.keys(X25519_ROLES).map((r) => [r, sandboxKey(`x25519/${r}`)]),
  ) as KeySet["x25519"];
  return {
    source: "sandbox",
    evm,
    x25519,
    tokens: { admin: "sandbox", approver: "sandbox", regulator: "sandbox", integrator: "sandbox" },
  };
}

/**
 * Keys from .env.local; on anvil (31337) any missing key falls back to the sandbox set.
 * On HSK testnet/mainnet every key must come from the environment and sandbox keys are refused.
 */
export function resolveKeys(
  env: Env,
  ledgerChainId: number,
  profile: "shared" | "coordinator" = "shared",
  o: { externalPayerSigner?: boolean; externalVendorSigner?: boolean } = {},
): KeySet {
  if (o.externalVendorSigner && VENDOR_AGENT_ROLES.some((r) => env[EVM_ROLES[r]]))
    throw new Error(
      "Coordinator profile must not contain vendor agent keys when a separate vendor signer is configured",
    );
  if (o.externalPayerSigner && (env.AGENT_PROCUREMENT_PK || env.PRINCIPAL_MIRAE_PK))
    throw new Error(
      "Coordinator profile must not contain the payer or principal key when an external payer signer is configured",
    );
  if (profile === "coordinator" && ledgerChainId !== ANVIL_ID && env.DEPLOYER_PK)
    throw new Error("Live coordinator must not contain the registry admin/deployer credential");
  if (
    profile === "coordinator" &&
    (env.INST_HANGANG_PK || env.INST_HARBOUR_PK || env.X25519_HANGANG_SK || env.X25519_HARBOUR_SK)
  )
    throw new Error("Coordinator profile must not contain institution signing or encryption credentials");
  const sandbox = sandboxKeySet();
  const isLocal = ledgerChainId === ANVIL_ID;
  const missing: string[] = [];
  const pick = (envName: keyof Env, fallback: Hex): Hex => {
    const v = env[envName] as Hex | undefined;
    if (v) {
      if (!isLocal && Object.values(sandbox.evm).concat(Object.values(sandbox.x25519)).includes(v)) {
        throw new Error(`${String(envName)} is a public sandbox key - generate real keys with pnpm keys:generate`);
      }
      return v;
    }
    if (isLocal) return fallback;
    missing.push(String(envName));
    return fallback;
  };
  const evm = Object.fromEntries(
    (Object.entries(EVM_ROLES) as [EvmRole, keyof Env][])
      .filter(
        ([r]) =>
          profile !== "coordinator" ||
          (!["instHangang", "instHarbour"].includes(r) &&
            (isLocal || r !== "deployer") &&
            !(o.externalPayerSigner && (r === "agentProcurement" || r === "principalMirae")) &&
            !(o.externalVendorSigner && (VENDOR_AGENT_ROLES as readonly string[]).includes(r))),
      )
      .map(([r, n]) => [r, pick(n, sandbox.evm[r])]),
  ) as KeySet["evm"];
  const x25519 = Object.fromEntries(
    (Object.entries(X25519_ROLES) as [X25519Role, keyof Env][])
      .filter(([r]) => profile !== "coordinator" || r === "REGULATOR")
      .map(([r, n]) => [r, pick(n, sandbox.x25519[r])]),
  ) as KeySet["x25519"];
  if (missing.length) {
    throw new Error(`Missing keys for chain ${ledgerChainId}: ${missing.join(", ")} - run pnpm keys:generate`);
  }
  const allEnv = Object.keys(evm).every((r) => env[EVM_ROLES[r as EvmRole]]);
  const tokens = {
    admin: env.ADMIN_TOKEN ?? (isLocal ? "sandbox" : ""),
    approver: env.APPROVER_TOKEN ?? (isLocal ? "sandbox" : ""),
    regulator: env.REGULATOR_TOKEN ?? (isLocal ? "sandbox" : ""),
    // Optional outside the sandbox: without it the payment-intent API refuses every request (fail closed).
    integrator: env.INTEGRATOR_TOKEN ?? (isLocal ? "sandbox" : ""),
  };
  if (!isLocal && (!tokens.admin || !tokens.approver || !tokens.regulator)) {
    throw new Error("ADMIN_TOKEN, APPROVER_TOKEN and REGULATOR_TOKEN are required outside the local sandbox");
  }
  const distinct = Object.values(tokens).filter((t) => t && t !== "sandbox");
  if (new Set(distinct).size !== distinct.length)
    throw new Error("ADMIN_TOKEN, APPROVER_TOKEN, REGULATOR_TOKEN and INTEGRATOR_TOKEN must all differ");
  return { source: allEnv ? "env" : "sandbox", evm, x25519, tokens };
}

export function addressOf(pkHex: Hex) {
  return privateKeyToAccount(pkHex).address;
}
