import type { A2AClient } from "@travelpass/a2a";
import type { Wallet } from "@travelpass/chain";
import { type EvmRole, parseEnvVars } from "@travelpass/config";
import { canonicalHash, formatUsd, parseUsd } from "@travelpass/core";
import type { Address, Hex, PrivateKeyAccount } from "viem";
import type { Runtime } from "./runtime";
import type { Store } from "./store";
import { INSTITUTION_AGENT_LIMIT_USD, type InstitutionDef, type InstitutionId } from "./world";

export type InstitutionPolicy = {
  v: 1;
  version: string;
  maxPaymentUsd: string;
  slippageBps: number;
  maxFeeUsd: string;
  allowedJurisdictions: string[];
  effectiveFrom?: string;
  effectiveUntil?: string;
  institutionType?: "kr-registered-vasp" | "hk-licensed-stablecoin-issuer" | "custodian" | "other";
  allowedPurposes?: string[];
};
export function defaultInstitutionPolicy(): InstitutionPolicy {
  const defaults = parseEnvVars({});
  return {
    v: 1,
    version: "prototype-policy-v1",
    maxPaymentUsd: formatUsd(parseUsd(INSTITUTION_AGENT_LIMIT_USD)),
    slippageBps: defaults.HSP_MAX_RATE_SLIPPAGE_BPS,
    maxFeeUsd: defaults.HSP_MAX_FEE_USD,
    allowedJurisdictions: ["KR", "HK"],
  };
}

export type InstitutionContext = {
  env: { TRAVELPASS_EXT_URI: string };
  signer: PrivateKeyAccount;
  secret: Hex;
  wallet: Wallet;
  store: Store;
  ledger: Pick<Runtime["ledger"], "chainId" | "pub" | "registry" | "ledger" | "deployment">;
  baseUrl: string;
  a2a: A2AClient;
  now: () => Date;
  address: (role: EvmRole) => Address;
  endpoints?: Partial<Record<InstitutionId, string>>;
  authenticate: boolean;
  policy: InstitutionPolicy;
  /** Versioned profile: when present, the version in force at decision time is applied and bound. */
  policies?: InstitutionPolicy[];
  settlement: Runtime["settlement"];
};

/** Shared-process compatibility adapter; standalone workers construct this context with only their own credentials. */
export function institutionContext(rt: Runtime, def: InstitutionDef): InstitutionContext {
  return {
    env: { TRAVELPASS_EXT_URI: rt.env.TRAVELPASS_EXT_URI },
    signer: rt.accounts[def.keyRole],
    secret: rt.keys.x25519[def.kid],
    wallet: rt.ledger.wallets[def.keyRole] as Wallet,
    store: rt.store,
    ledger: {
      chainId: rt.ledger.chainId,
      pub: rt.ledger.pub,
      registry: rt.ledger.registry,
      ledger: rt.ledger.ledger,
      deployment: rt.ledger.deployment,
    },
    baseUrl: rt.baseUrl,
    a2a: rt.a2a,
    now: () => rt.now(),
    // Public role addresses (descriptor or held keys): the payer key may live only in the separate signer process.
    address: (role) => rt.address(role),
    authenticate: true,
    policy: defaultInstitutionPolicy(),
    settlement: rt.settlement,
  };
}
export const institutionPolicyHash = (policy: InstitutionPolicy) => canonicalHash(policy);
