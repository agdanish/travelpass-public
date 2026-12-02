import {
  ANVIL_ID,
  chainInfo,
  containsSecret,
  type Deployment,
  EVM_ROLES,
  type EvmRole,
  type IsolatedDeployment,
  IsolatedDeploymentSchema,
  type KeySet,
  settlementTokens,
} from "@travelpass/config";
import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { defaultInstitutionPolicy } from "../../services/node/src/institution-context";

export type DescriptorPorts = {
  coordinator: number;
  hangang: number;
  harbour: number;
  signer: number;
  /** Vendor signing process (F7); defaults to 4104. */
  vendor?: number;
};
export const DEFAULT_PORTS: Required<DescriptorPorts> = {
  coordinator: 4000,
  hangang: 4101,
  harbour: 4102,
  signer: 4103,
  vendor: 4104,
};

/**
 * Builds the PUBLIC isolated-topology descriptor for a deployed network from pinned config and the owner's own
 * key set (only derived public addresses are emitted). No RPC call, no chain write, no secret in the output.
 */
export function buildIsolatedDescriptor(o: {
  deployment: Deployment;
  keys: KeySet;
  settlementChainId: number;
  ledgerRpcUrl?: string;
  settlementRpcUrl?: string;
  ports?: DescriptorPorts;
  payerSigner?: boolean;
}): IsolatedDeployment {
  if (o.deployment.chainId === ANVIL_ID) throw new Error("use the local isolated sandbox for anvil");
  const token = settlementTokens(o.settlementChainId).find((t) => t.protocols.includes("eip3009"));
  if (!token) throw new Error(`no pinned EIP-3009 settlement token for chain ${o.settlementChainId}`);
  const ports = { vendor: DEFAULT_PORTS.vendor, ...(o.ports ?? DEFAULT_PORTS) };
  if (new Set(Object.values(ports)).size !== 5) throw new Error("ports must be distinct");
  const loop = (port: number, path = "/") => `http://127.0.0.1:${port}${path}`;
  const addresses = Object.fromEntries(
    (Object.keys(EVM_ROLES) as EvmRole[]).map((role) => [role, privateKeyToAccount(o.keys.evm[role]).address]),
  ) as Record<EvmRole, Address>;
  const descriptor = IsolatedDeploymentSchema.parse({
    deployment: o.deployment,
    coordinatorUrl: loop(ports.coordinator),
    ledgerRpcUrl: o.ledgerRpcUrl ?? chainInfo(o.deployment.chainId).rpcUrl,
    settlement: {
      chainId: o.settlementChainId,
      rpcUrl: o.settlementRpcUrl ?? chainInfo(o.settlementChainId).rpcUrl,
      token: token.address,
    },
    addresses,
    institutions: {
      "HANGANG-KR": {
        endpoint: loop(ports.hangang, "/a2a/institutions/HANGANG-KR"),
        policy: { ...defaultInstitutionPolicy(), version: "KR-policy-v1" },
      },
      "HARBOUR-HK": {
        endpoint: loop(ports.harbour, "/a2a/institutions/HARBOUR-HK"),
        policy: { ...defaultInstitutionPolicy(), version: "HK-policy-v1" },
      },
    },
    ...(o.payerSigner === false ? {} : { payerSigner: { endpoint: loop(ports.signer) } }),
    vendorSigner: { endpoint: loop(ports.vendor) },
  });
  const secrets = [...Object.values(o.keys.evm), ...Object.values(o.keys.x25519)].map((s) => s.toLowerCase());
  if (containsSecret(JSON.stringify(descriptor), secrets)) throw new Error("descriptor would contain secret material");
  return descriptor;
}
