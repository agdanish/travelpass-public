import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { assertLedgerCompatible, deployTravelPass, publicClientFor, walletFor } from "@travelpass/chain";
import { type Deployment, type Env, type KeySet, readDeployment, writeDeployment } from "@travelpass/config";
import type { MockHspOptions } from "@travelpass/hsp";
import { type Address, getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createApp, type Services } from "./app";
import { FlowRunner } from "./flow";
import { ComplianceNode } from "./institution";
import { institutionContext } from "./institution-context";
import { type InstitutionService, RemoteInstitution, type RemoteInstitutionConfig } from "./institution-remote";
import { LocalPayerSigner, type PayerSigner } from "./payer-signer";
import { createRuntime, type Runtime } from "./runtime";
import { seedWorld } from "./seed";
import { RemotePayerSigner, type RemotePayerSignerConfig } from "./signer-server";
import { createStartingServer } from "./starting-server";
import { Store } from "./store";
import { VendorAgent } from "./vendor";
import { RemoteVendorSigner, type RemoteVendorSignerConfig, VendorDesk, type VendorSigner } from "./vendor-signer";
import { AGENTS, type AgentId, INSTITUTIONS, type InstitutionId } from "./world";

export * from "./app";
export * from "./decision-provenance";
export * from "./flow";
export * from "./institution";
export * from "./objective";
export * from "./payer-signer";
export * from "./regulator";
export * from "./runtime";
export * from "./sandbox-signer";
export * from "./seed";
export * from "./signer-server";
export * from "./spending-audit";
export * from "./store";
export * from "./vendor";
export * from "./vendor-signer";
export * from "./world";

const VENDOR_IDS = ["kowloon", "shadow", "busan"] as const;

export function buildServices(
  rt: Runtime,
  remote?: Record<InstitutionId, RemoteInstitutionConfig>,
  payerSignerConfig?: RemotePayerSignerConfig,
  vendorSignerConfig?: RemoteVendorSignerConfig,
): Services {
  const nodes = {
    "HANGANG-KR": remote
      ? new RemoteInstitution(INSTITUTIONS["HANGANG-KR"], remote["HANGANG-KR"])
      : new ComplianceNode(institutionContext(rt, INSTITUTIONS["HANGANG-KR"]), INSTITUTIONS["HANGANG-KR"]),
    "HARBOUR-HK": remote
      ? new RemoteInstitution(INSTITUTIONS["HARBOUR-HK"], remote["HARBOUR-HK"])
      : new ComplianceNode(institutionContext(rt, INSTITUTIONS["HARBOUR-HK"]), INSTITUTIONS["HARBOUR-HK"]),
  } satisfies Record<InstitutionId, InstitutionService>;
  // F7: vendor orders are signed by the vendor signing boundary. In-process (sandbox keys) when this process holds
  // the vendor agent keys; otherwise the separate vendor-serve process, and this process holds no vendor key.
  const localDesk = vendorSignerConfig
    ? undefined
    : new VendorDesk({
        accounts: Object.fromEntries(VENDOR_IDS.map((id) => [id, rt.accounts[AGENTS[id].keyRole]])),
        scope: { chainId: rt.ledger.chainId, registry: rt.ledger.deployment.registry },
        now: () => rt.now(),
      });
  if (localDesk && localDesk.vendors().length !== VENDOR_IDS.length)
    throw new Error(
      "No vendor signer configured: hold the vendor agent keys (sandbox) or use the separate vendor signer",
    );
  const vendorSigner: VendorSigner = vendorSignerConfig
    ? new RemoteVendorSigner(vendorSignerConfig)
    : (localDesk as VendorDesk);
  const vendors: Partial<Record<AgentId, VendorAgent>> = {};
  for (const id of VENDOR_IDS) {
    const vendor = new VendorAgent(rt, AGENTS[id], nodes[AGENTS[id].institutionId], vendorSigner);
    if (localDesk) {
      vendor.catalogSync = async (offers) => localDesk.setCatalog(id, offers);
      vendor.compromiseSync = async (payerFlowId) => localDesk.markCompromised(id, payerFlowId);
      vendor.renegeSync = async (on) => localDesk.setReneges(id, on);
    }
    vendors[id] = vendor;
  }
  const payerSigner: PayerSigner = payerSignerConfig
    ? new RemotePayerSigner(payerSignerConfig)
    : new LocalPayerSigner(rt.accounts.agentProcurement);
  return { nodes, vendors, payerSigner, runner: new FlowRunner(rt, nodes, vendors, payerSigner) };
}

/**
 * The in-process payer signer has no boundary against a compromised coordinator: allowed only on the local sandbox
 * (anvil + mock HSP) or by explicit operator opt-in. Any other configuration must use the separate signer process.
 */
export function assertSignerTopology(t: {
  ledgerChainId: number;
  hspMode: string;
  separateSigner: boolean;
  holdsPayerKey: boolean;
  allowInProcessSigner: boolean;
}) {
  if (t.separateSigner) {
    if (t.holdsPayerKey) throw new Error("A coordinator using the separate payer signer must not hold the payer key");
    return;
  }
  if (!t.holdsPayerKey) throw new Error("No payer signer configured");
  if (t.ledgerChainId === 31337 && t.hspMode === "mock") return;
  if (!t.allowInProcessSigner)
    throw new Error(
      "Refusing an in-process payer signer outside the local sandbox: use the separate payer-signer process (coordinator:serve)",
    );
}

/** Deploys (if needed) and seeds the local anvil sandbox. Never used for public networks. */
export async function ensureAnvilDeployment(o: {
  keys: KeySet;
  rpcUrl: string;
  baseUrl: string;
  root?: string;
  log?: (s: string) => void;
}) {
  const pub = publicClientFor(31337, o.rpcUrl);
  let d: Deployment | null = readDeployment(31337, o.root);
  const code = d ? await pub.getCode({ address: d.registry as Address }) : undefined;
  if (!d || !code || code === "0x") {
    const deployer = walletFor(31337, o.keys.evm.deployer, o.rpcUrl);
    const { createTestClient, http, parseEther } = await import("viem");
    const { foundry } = await import("viem/chains");
    await createTestClient({ mode: "anvil", chain: foundry, transport: http(o.rpcUrl) }).setBalance({
      address: deployer.account.address,
      value: parseEther("100"),
    });
    const r = await deployTravelPass(pub, deployer, {
      regulator: privateKeyToAccount(o.keys.evm.regulator).address,
      withMockUsdc: true,
    });
    d = {
      chainId: 31337,
      registry: getAddress(r.registry),
      ledger: getAddress(r.ledger),
      mockUsdc: r.mockUsdc ? getAddress(r.mockUsdc) : null,
      deployer: deployer.account.address,
      regulator: privateKeyToAccount(o.keys.evm.regulator).address,
      deployBlock: r.deployBlock,
      gitCommit: "local",
      deployedAt: new Date().toISOString(),
      txs: r.txs,
    };
    writeDeployment(d, o.root);
    o.log?.(`anvil: deployed registry ${d.registry} and ledger ${d.ledger}`);
  }
  await seedWorld({
    chainId: 31337,
    rpcUrl: o.rpcUrl,
    keys: o.keys,
    deployment: d,
    baseUrl: o.baseUrl,
    ...(o.log ? { log: o.log } : {}),
  });
  return d;
}

/** Starts the node service on an HTTP server (port 0 = random) - used by main.ts and the tests. */
export async function startNode(o: {
  env: Env;
  keys: KeySet;
  deployment: Deployment;
  port: number;
  host?: string;
  publicBaseUrl?: string;
  store?: Store;
  ledgerRpcUrl?: string;
  hsp: { mode: "mock"; options?: Partial<MockHspOptions> } | { mode: "mcp"; url: string };
  settlement: { chainId: number; rpcUrl?: string };
  approvalMode: "interactive" | "auto";
  pollMs?: number;
  pendingAfterMs?: number;
  isolatedInstitutions?: Record<InstitutionId, RemoteInstitutionConfig>;
  isolatedPayerSigner?: RemotePayerSignerConfig;
  /** Separate vendor signing process (F7); without it this process must hold the vendor agent keys (sandbox). */
  isolatedVendorSigner?: RemoteVendorSignerConfig;
  presignedMandate?: import("@travelpass/core").SignedAgentAuthority;
  publicAddresses?: Record<import("@travelpass/config").EvmRole, Address>;
  /**
   * The in-process payer signer has no boundary against a compromised coordinator. It is allowed only on the local
   * sandbox (anvil + mock HSP) or when an operator explicitly opts in; live configurations use the separate signer.
   */
  allowInProcessSigner?: boolean;
}): Promise<{ server: Server; rt: Runtime; services: Services; baseUrl: string; close: () => Promise<void> }> {
  // Answers 503 (instead of hanging the connection) until the app is attached below.
  const { server, serve } = createStartingServer();
  await new Promise<void>((r) => server.listen(o.port, o.host ?? "0.0.0.0", r));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = o.publicBaseUrl && o.port !== 0 ? o.publicBaseUrl : `http://127.0.0.1:${port}`;
  const rt = await createRuntime({
    env: o.env,
    keys: o.keys,
    baseUrl,
    store: o.store ?? new Store(":memory:"),
    deployment: o.deployment,
    ...(o.ledgerRpcUrl ? { ledgerRpcUrl: o.ledgerRpcUrl } : {}),
    hsp: o.hsp,
    settlement: o.settlement,
    approvalMode: o.approvalMode,
    ...(o.pollMs ? { pollMs: o.pollMs } : {}),
    ...(o.pendingAfterMs ? { pendingAfterMs: o.pendingAfterMs } : {}),
    ...(o.publicAddresses ? { publicAddresses: o.publicAddresses } : {}),
    ...(o.presignedMandate ? { presignedMandate: o.presignedMandate } : {}),
  });
  try {
    assertSignerTopology({
      ledgerChainId: rt.ledger.chainId,
      hspMode: rt.hsp.mode,
      separateSigner: !!o.isolatedPayerSigner,
      holdsPayerKey: !!rt.accounts.agentProcurement,
      allowInProcessSigner: !!o.allowInProcessSigner,
    });
  } catch (error) {
    await rt.hsp.close?.();
    await new Promise<void>((r) => server.close(() => r()));
    throw error;
  }
  try {
    // Fail closed before serving: a pre-T53 ledger would accept a payment the node then cannot anchor.
    await assertLedgerCompatible(rt.ledger.ledger);
  } catch (error) {
    await rt.hsp.close?.();
    await new Promise<void>((r) => server.close(() => r()));
    throw error;
  }
  let services: Services;
  try {
    services = buildServices(rt, o.isolatedInstitutions, o.isolatedPayerSigner, o.isolatedVendorSigner);
  } catch (error) {
    await rt.hsp.close?.();
    await new Promise<void>((r) => server.close(() => r()));
    throw error;
  }
  serve(createApp(rt, services));
  // Flows the previous process left unfinished (or whose failure handling was interrupted) are finished from chain
  // evidence. Only with the separate payer signer, whose independent audit is that evidence.
  const stopRecovery = o.isolatedPayerSigner ? services.runner.startRecovery() : () => undefined;
  return {
    server,
    rt,
    services,
    baseUrl,
    close: async () => {
      stopRecovery();
      await rt.hsp.close?.();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
