import { AsyncLocalStorage } from "node:async_hooks";
import { A2AClient } from "@travelpass/a2a";
import {
  assertSettlementChain,
  type Corroboration,
  LedgerClient,
  publicClientFor,
  type ReceiptSource,
  RegistryClient,
  settlementClientSet,
  TokenReader,
  type Wallet,
  walletFor,
} from "@travelpass/chain";
import {
  type Deployment,
  type Env,
  EVM_ROLES,
  type EvmRole,
  findPinnedToken,
  type KeySet,
  mockSettlementToken,
  type PinnedToken,
  settlementRpcUrls,
  settlementTokens,
} from "@travelpass/config";
import {
  type AgentAuthority,
  type Approval,
  type ApprovalKind,
  canonicalHash,
  type FlowEvent,
  type FlowState,
  recoverAuthoritySigner,
  type SignedAgentAuthority,
  sameAddress,
  signAuthority,
  uuidv7,
} from "@travelpass/core";
import {
  anvilSettler,
  HspAdapter,
  type HspClient,
  McpTransport,
  type MockHspOptions,
  MockHspServer,
  MockTransport,
} from "@travelpass/hsp";
import type { Address, PublicClient } from "viem";
import { type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import type { Store } from "./store";
import { AGENTS, PRINCIPALS, principalRef } from "./world";

export type EmitInput = Omit<FlowEvent, "seq" | "at"> & { at?: string };

export class EventBus {
  private listeners = new Set<(e: FlowEvent) => void>();
  constructor(private readonly store: Store) {}
  emit(e: EmitInput): FlowEvent {
    const full: FlowEvent = { ...e, seq: this.store.nextSeq(e.flowId), at: e.at ?? new Date().toISOString() };
    this.store.addEvent(full);
    for (const l of this.listeners) {
      try {
        l(full);
      } catch {
        /* a broken SSE client must not break a flow */
      }
    }
    return full;
  }
  subscribe(l: (e: FlowEvent) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

const KIND_TEXT: Record<ApprovalKind, { en: string; ko: string }> = {
  "step-up": { en: "Step-up approval needed", ko: "추가 승인 필요" },
  "pre-sign": { en: "Approval needed before signing", ko: "서명 전 승인 필요" },
  "pre-submit": { en: "Approval needed before submitting", ko: "제출 전 승인 필요" },
};

/**
 * Human approvals (SDD §6.9). Decided only by a human in the web UI; `auto` exists for the sandbox
 * and tests and is refused at startup unless HSP_MODE=mock. A red check makes approval impossible.
 */
export class ApprovalService {
  private waiters = new Map<string, (a: Approval) => void>();
  constructor(
    private readonly store: Store,
    private readonly events: EventBus,
    private readonly mode: "interactive" | "auto",
    private readonly autoDelayMs = 300,
  ) {}

  request(flowId: string, state: FlowState, kind: ApprovalKind, shown: Approval["shown"]): Promise<Approval> {
    const a: Approval = { id: uuidv7(), flowId, kind, shown, status: "pending", createdAt: new Date().toISOString() };
    this.store.saveApproval(a);
    const p = new Promise<Approval>((resolve) => this.waiters.set(a.id, resolve));
    this.events.emit({
      flowId,
      state,
      actor: "principal",
      title: KIND_TEXT[kind],
      detail: `Recipient ${shown.payTo} · payer ${shown.payer} · ${shown.tokenTotalRaw} raw units`,
      proof: { kind: "approval" },
      data: { approvalId: a.id, kind, shown },
    });
    if (this.mode === "auto") {
      setTimeout(() => {
        try {
          this.decide(a.id, shown.checks.every((c) => c.ok) ? "approved" : "declined", "auto-approver (sandbox only)");
        } catch {
          /* already decided */
        }
      }, this.autoDelayMs);
    }
    return p;
  }

  /**
   * `principalSignature`: for a step-up, the principal's EIP-712 signature over `shown.stepUpApproval`, produced by the
   * principal's own tooling. It is evidence the flow verifies, never a substitute for the human decision.
   */
  decide(
    id: string,
    decision: "approved" | "declined" | "expired",
    by: string,
    evidence: { principalSignature?: string } = {},
  ): Approval {
    const a = this.store.approvals().find((x) => x.id === id);
    if (!a) throw new Error("approval not found");
    if (a.status !== "pending") throw new Error(`approval already ${a.status}`);
    if (decision === "approved" && a.shown.checks.some((c) => !c.ok)) {
      throw new Error("cannot approve while a check is red");
    }
    const sig = evidence.principalSignature;
    if (sig !== undefined && (a.kind !== "step-up" || !a.shown.stepUpApproval || !/^0x[0-9a-fA-F]{130}$/.test(sig)))
      throw new Error("a principal signature applies only to a step-up approval and must be a 65-byte signature");
    const done: Approval = {
      ...a,
      status: decision,
      decidedAt: new Date().toISOString(),
      decidedBy: by,
      ...(sig && decision === "approved" ? { principalSignature: sig } : {}),
    };
    this.store.saveApproval(done);
    this.waiters.get(id)?.(done);
    this.waiters.delete(id);
    return done;
  }
}

export type SettlementSide = {
  chainId: number;
  /** Reads state and logs; rides a fallback transport across the configured settlement RPCs. */
  pub: PublicClient;
  /** Individual operator-configured RPCs (primary first) for receipt evidence. */
  sources: ReceiptSource[];
  /** Receipt corroboration policy override; unset = chain default (cross-source except on local anvil). */
  corroboration?: Corroboration;
  token: PinnedToken;
  reader: TokenReader;
};

export type Runtime = {
  env: Env;
  keys: KeySet;
  baseUrl: string;
  store: Store;
  events: EventBus;
  approvals: ApprovalService;
  a2a: A2AClient;
  hsp: HspClient;
  mockHsp: MockHspServer | null;
  merchantName: string;
  pollMs: number;
  pendingAfterMs: number;
  ledger: {
    chainId: number;
    pub: PublicClient;
    registry: RegistryClient;
    ledger: LedgerClient;
    deployment: Deployment;
    wallets: Partial<Record<EvmRole, Wallet>>;
  };
  settlement: SettlementSide;
  accounts: Record<EvmRole, PrivateKeyAccount>;
  address: (role: EvmRole) => Address;
  procurementMandate: SignedAgentAuthority;
  flowCtx: AsyncLocalStorage<{ flowId: string }>;
  now: () => Date;
};

export type RuntimeConfig = {
  env: Env;
  keys: KeySet;
  baseUrl: string;
  store: Store;
  deployment: Deployment;
  ledgerRpcUrl?: string;
  hsp: { mode: "mock"; options?: Partial<MockHspOptions> } | { mode: "mcp"; url: string };
  settlement: { chainId: number; rpcUrl?: string };
  approvalMode: "interactive" | "auto";
  pollMs?: number;
  pendingAfterMs?: number;
  publicAddresses?: Record<EvmRole, Address>;
  /** Principal-signed procurement mandate supplied instead of the principal key (isolated topology). */
  presignedMandate?: SignedAgentAuthority;
};

/** The fixed prototype procurement mandate terms; signed by the principal, offline in the isolated topology. */
export function procurementMandateTerms(o: {
  principalSigner: Address;
  agent: Address;
  settlement: { chainId: number; token: Address };
  /** F5: the owner's pre-sign approver the principal commits to (isolated payer signer only). */
  ownerApprover?: Address;
}): AgentAuthority {
  return {
    v: 1,
    mandateId: "MIRAE-PROC-2026-11",
    principalRef: principalRef(PRINCIPALS.MIRAE),
    principalSigner: o.principalSigner,
    agent: o.agent,
    purposes: ["dataset", "data-feed"],
    maxPerPaymentUsd: "1.00",
    dailyBudgetUsd: "25.00",
    assets: [{ chainId: o.settlement.chainId, token: o.settlement.token }],
    allowedJurisdictions: ["KR", "HK"],
    humanPresence: "required",
    validFrom: "2026-11-20T00:00:00.000Z",
    expiresAt: "2026-12-31T23:59:59.000Z",
    ...(o.ownerApprover ? { ownerApprover: o.ownerApprover } : {}),
  };
}

export async function createRuntime(cfg: RuntimeConfig): Promise<Runtime> {
  const { env, keys, deployment } = cfg;
  if (cfg.approvalMode === "auto" && cfg.hsp.mode !== "mock") {
    throw new Error("APPROVAL_MODE=auto is refused unless HSP_MODE=mock");
  }
  const ledgerPub = publicClientFor(deployment.chainId, cfg.ledgerRpcUrl);
  const wallets: Partial<Record<EvmRole, Wallet>> = {};
  for (const role of ["deployer", "regulator", "instHangang", "instHarbour"] as EvmRole[]) {
    if (!keys.evm[role]) continue;
    wallets[role] = walletFor(deployment.chainId, keys.evm[role], cfg.ledgerRpcUrl);
  }
  const accounts = Object.fromEntries(
    (Object.keys(EVM_ROLES) as EvmRole[]).filter((r) => keys.evm[r]).map((r) => [r, privateKeyToAccount(keys.evm[r])]),
  ) as Record<EvmRole, PrivateKeyAccount>;
  if (cfg.publicAddresses) {
    for (const [role, account] of Object.entries(accounts))
      if (account.address.toLowerCase() !== cfg.publicAddresses[role as EvmRole]?.toLowerCase())
        throw new Error("Public descriptor does not match the loaded credential identity");
  }

  const store = cfg.store;
  const events = new EventBus(store);
  const flowCtx = new AsyncLocalStorage<{ flowId: string }>();
  const onCall = (r: { tool: string }) => store.addHspCall(flowCtx.getStore()?.flowId ?? null, r.tool, r);

  let hsp: HspClient;
  let mockHsp: MockHspServer | null = null;
  let settlement: SettlementSide;
  if (cfg.hsp.mode === "mock") {
    if (!deployment.mockUsdc || deployment.chainId !== 31337) {
      throw new Error("HSP_MODE=mock settles on anvil with MockUSDC3009 - run with LEDGER_NETWORK=anvil");
    }
    const settler = await anvilSettler(ledgerPub, wallets.deployer as Wallet, deployment.mockUsdc as Address);
    mockHsp = new MockHspServer({ settler, ...cfg.hsp.options });
    hsp = new HspAdapter(new MockTransport(mockHsp), { onCall });
    const token = mockSettlementToken(31337, deployment.mockUsdc as Address);
    settlement = {
      chainId: 31337,
      pub: ledgerPub,
      sources: [{ label: "primary", pub: ledgerPub }],
      token,
      reader: new TokenReader(ledgerPub, token.address),
    };
  } else {
    hsp = new HspAdapter(new McpTransport({ url: cfg.hsp.url }), { onCall });
    const token = settlementTokens(cfg.settlement.chainId).find((t) => t.protocols.includes("eip3009"));
    if (!token) throw new Error(`No pinned EIP-3009 settlement token for chain ${cfg.settlement.chainId}`);
    const set = settlementClientSet(
      cfg.settlement.chainId,
      settlementRpcUrls(cfg.settlement.chainId, cfg.settlement.rpcUrl, env.SETTLEMENT_RPC_FALLBACK_URLS),
    );
    await assertSettlementChain(set, cfg.settlement.chainId);
    settlement = {
      chainId: cfg.settlement.chainId,
      pub: set.pub,
      sources: set.sources,
      token,
      reader: new TokenReader(set.pub, token.address),
    };
  }
  if (!findPinnedToken(settlement.chainId, settlement.token.address, [settlement.token])) {
    throw new Error("settlement token is not allowlisted");
  }

  const mirae = PRINCIPALS.MIRAE;
  const principalAddress = cfg.publicAddresses?.[mirae.keyRole] ?? accounts[mirae.keyRole]?.address;
  const agentAddress =
    cfg.publicAddresses?.[AGENTS.procurement.keyRole] ?? accounts[AGENTS.procurement.keyRole]?.address;
  if (!principalAddress || !agentAddress) throw new Error("principal and procurement agent identities required");
  const terms = procurementMandateTerms({
    principalSigner: principalAddress,
    agent: agentAddress,
    settlement: { chainId: settlement.chainId, token: settlement.token.address },
    // The approver commitment is principal-signed; the coordinator only carries it and never holds the approver key.
    ...(cfg.presignedMandate?.authority.ownerApprover
      ? { ownerApprover: cfg.presignedMandate.authority.ownerApprover }
      : {}),
  });
  let procurementMandate: SignedAgentAuthority;
  if (cfg.presignedMandate) {
    // Isolated topology: the coordinator holds no principal key; it only receives the principal-signed mandate.
    if (accounts[mirae.keyRole]) throw new Error("A presigned mandate must not be combined with the principal key");
    if (canonicalHash(cfg.presignedMandate.authority) !== canonicalHash(terms))
      throw new Error("Presigned mandate terms differ from the configured procurement mandate");
    if (!sameAddress(await recoverAuthoritySigner(cfg.presignedMandate), principalAddress))
      throw new Error("Presigned mandate is not signed by the configured principal");
    procurementMandate = cfg.presignedMandate;
  } else {
    procurementMandate = await signAuthority(accounts[mirae.keyRole], terms);
  }

  return {
    env,
    keys,
    baseUrl: cfg.baseUrl.replace(/\/$/, ""),
    store,
    events,
    approvals: new ApprovalService(store, events, cfg.approvalMode),
    a2a: new A2AClient(),
    hsp,
    mockHsp,
    merchantName: cfg.hsp.mode === "mock" ? env.HSP_MERCHANT_NAME || "TravelPass" : env.HSP_MERCHANT_NAME,
    pollMs: cfg.pollMs ?? (cfg.hsp.mode === "mock" ? 1_000 : env.HSP_POLL_MS),
    pendingAfterMs: cfg.pendingAfterMs ?? 600_000,
    ledger: {
      chainId: deployment.chainId,
      pub: ledgerPub,
      registry: new RegistryClient(ledgerPub, deployment.registry as Address),
      ledger: new LedgerClient(ledgerPub, deployment.ledger as Address),
      deployment,
      wallets,
    },
    settlement,
    accounts,
    address: (role) => cfg.publicAddresses?.[role] ?? accounts[role].address,
    procurementMandate,
    flowCtx,
    now: () => new Date(),
  };
}
