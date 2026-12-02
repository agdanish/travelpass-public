import {
  type Attestation,
  fromBytes32Text,
  institutionIdToBytes32,
  type RegistryView,
  toBytes32Text,
} from "@travelpass/core";
import { type Address, type Hash, type Hex, keccak256, type PublicClient, parseAbiItem, toBytes } from "viem";
import { ledgerAbi, mockUsdcAbi, registryAbi } from "./abi/index";
import { type TxResult, type Wallet, write } from "./clients";

/** keccak256 of ComplianceLedger's Settlement type string (T53). */
export const SETTLEMENT_TYPEHASH = keccak256(
  toBytes(
    "Settlement(bytes32 recordId,bytes32 settlementTxHash,uint256 tokenTotalRaw,bytes32 authorizationNonce,bytes32 approvalsHash,uint256 settlementChainId,address asset)",
  ),
);
export class IncompatibleLedgerError extends Error {}
/** Fails closed before any payment if the ledger cannot accept the current countersigned settle(). */
export async function assertLedgerCompatible(ledger: LedgerClient) {
  if (!(await ledger.capabilities()).countersignedSettlement)
    throw new IncompatibleLedgerError(
      `Ledger ${ledger.address} predates countersigned settlement (T53): a payment could not be anchored. Deploy the current contracts (owner-approved) before any live payment.`,
    );
}
export const INSTITUTION_STATUS = ["None", "Active", "Suspended"] as const;
export const AGENT_STATUS = ["None", "Active", "Frozen", "Revoked"] as const;
export const RECORD_STATUS = ["None", "Cleared", "Settled", "Refused", "Voided"] as const;
export type InstitutionStatus = (typeof INSTITUTION_STATUS)[number];
export type AgentStatus = (typeof AGENT_STATUS)[number];
export type RecordStatus = (typeof RECORD_STATUS)[number];

export type InstitutionInput = {
  id: string;
  name: string;
  jurisdiction: string;
  admin: Address;
  signer: Address;
  encryptionKey: Hex;
  endpoint: string;
};

export type InstitutionView = InstitutionInput & { status: InstitutionStatus; idHex: Hex };
export type AgentView = {
  agent: Address;
  institutionId: string;
  principalRef: Hex;
  agentCardUrl: string;
  status: AgentStatus;
  updatedAt: Date | null;
  denyReason: string;
  active: boolean;
};

const jurisdictionHex = (j: string): Hex => {
  if (!/^[A-Z]{2}$/.test(j)) throw new Error(`jurisdiction must be 2 uppercase letters, got "${j}"`);
  return `0x${Buffer.from(j, "ascii").toString("hex")}` as Hex;
};

export class RegistryClient {
  constructor(
    readonly pub: PublicClient,
    readonly address: Address,
    readonly blockNumber?: bigint,
  ) {}

  atBlock(blockNumber: bigint) {
    return new RegistryClient(this.pub, this.address, blockNumber);
  }

  private read<T>(functionName: string, args: readonly unknown[] = []): Promise<T> {
    return this.pub.readContract({
      address: this.address,
      abi: registryAbi,
      functionName,
      args,
      ...(this.blockNumber === undefined ? {} : { blockNumber: this.blockNumber }),
    } as never) as Promise<T>;
  }

  async getInstitution(id: string): Promise<InstitutionView | null> {
    const r = await this.read<{
      id: Hex;
      name: string;
      jurisdiction: Hex;
      admin: Address;
      signer: Address;
      encryptionKey: Hex;
      endpoint: string;
      status: number;
    }>("getInstitution", [institutionIdToBytes32(id)]);
    if (r.status === 0) return null;
    return {
      id: fromBytes32Text(r.id),
      idHex: r.id,
      name: r.name,
      jurisdiction: Buffer.from(r.jurisdiction.slice(2), "hex").toString("ascii"),
      admin: r.admin,
      signer: r.signer,
      encryptionKey: r.encryptionKey,
      endpoint: r.endpoint,
      status: INSTITUTION_STATUS[r.status] ?? "None",
    };
  }

  async getAgent(agent: Address): Promise<AgentView> {
    const [a, deny, active] = await Promise.all([
      this.read<{ institutionId: Hex; principalRef: Hex; agentCardUrl: string; status: number; updatedAt: bigint }>(
        "getAgent",
        [agent],
      ),
      this.read<Hex>("denyReason", [agent]),
      this.read<boolean>("isAgentActive", [agent]),
    ]);
    return {
      agent,
      institutionId: fromBytes32Text(a.institutionId),
      principalRef: a.principalRef,
      agentCardUrl: a.agentCardUrl,
      status: AGENT_STATUS[a.status] ?? "None",
      updatedAt: a.updatedAt > 0n ? new Date(Number(a.updatedAt) * 1000) : null,
      denyReason: fromBytes32Text(deny),
      active,
    };
  }

  isAgentActive(agent: Address): Promise<boolean> {
    return this.read<boolean>("isAgentActive", [agent]);
  }

  /** True while a regulator freeze/revocation is in force (only the regulator can lift it). */
  regulatorHold(agent: Address): Promise<boolean> {
    return this.read<boolean>("regulatorHold", [agent]);
  }

  async institutionIds(): Promise<string[]> {
    return (await this.read<Hex[]>("institutionIds")).map(fromBytes32Text);
  }

  agentsOf(id: string): Promise<Address[]> {
    return this.read<Address[]>("agentsOf", [institutionIdToBytes32(id)]);
  }

  regulatorEncryptionKey(): Promise<Hex> {
    return this.read<Hex>("regulatorEncryptionKey");
  }

  /** Adapter for core screening (RegistryView). */
  view(): RegistryView {
    return {
      agentStatus: async (agent) => {
        const a = await this.getAgent(agent);
        return { registered: a.status !== "None", status: a.status, institutionId: a.institutionId };
      },
      institutionActive: async (id) => (await this.getInstitution(id))?.status === "Active",
      denyReason: async (account) => fromBytes32Text(await this.read<Hex>("denyReason", [account])),
    };
  }

  // ---------------------------------------------------------------- writes
  private send(wallet: Wallet, functionName: string, args: readonly unknown[]): Promise<TxResult> {
    return write(this.pub, wallet, { address: this.address, abi: registryAbi, functionName, args });
  }

  registerInstitution(wallet: Wallet, i: InstitutionInput) {
    return this.send(wallet, "registerInstitution", [
      {
        id: institutionIdToBytes32(i.id),
        name: i.name,
        jurisdiction: jurisdictionHex(i.jurisdiction),
        admin: i.admin,
        signer: i.signer,
        encryptionKey: i.encryptionKey,
        endpoint: i.endpoint,
        status: 0,
      },
    ]);
  }

  updateInstitution(wallet: Wallet, id: string, signer: Address, encryptionKey: Hex, endpoint: string) {
    return this.send(wallet, "updateInstitution", [institutionIdToBytes32(id), signer, encryptionKey, endpoint]);
  }

  setInstitutionStatus(wallet: Wallet, id: string, status: Exclude<InstitutionStatus, "None">, reason: string) {
    return this.send(wallet, "setInstitutionStatus", [
      institutionIdToBytes32(id),
      INSTITUTION_STATUS.indexOf(status),
      reason ? toBytes32Text(reason) : `0x${"00".repeat(32)}`,
    ]);
  }

  setRegulatorEncryptionKey(wallet: Wallet, key: Hex) {
    return this.send(wallet, "setRegulatorEncryptionKey", [key]);
  }

  registerAgent(wallet: Wallet, agent: Address, institutionId: string, principalRef: Hex, agentCardUrl: string) {
    return this.send(wallet, "registerAgent", [
      agent,
      institutionIdToBytes32(institutionId),
      principalRef,
      agentCardUrl,
    ]);
  }

  setAgentStatus(wallet: Wallet, agent: Address, status: Exclude<AgentStatus, "None">, reason: string) {
    return this.send(wallet, "setAgentStatus", [
      agent,
      AGENT_STATUS.indexOf(status),
      reason ? toBytes32Text(reason) : `0x${"00".repeat(32)}`,
    ]);
  }

  setDenied(wallet: Wallet, account: Address, reason: string) {
    return this.send(wallet, "setDenied", [account, reason ? toBytes32Text(reason) : `0x${"00".repeat(32)}`]);
  }
}

export type LedgerRecord = {
  recordId: Hex;
  status: RecordStatus;
  attestationDigest: Hex;
  originatorAgent: Address;
  beneficiaryAgent: Address;
  originatorInstitution: string;
  beneficiaryInstitution: string;
  settlementChainId: bigint;
  asset: Address;
  amountUsd6: bigint;
  paymentRef: Hex;
  travelRuleHash: Hex;
  screeningHash: Hex;
  authorityHash: Hex;
  settlementTxHash: Hex;
  tokenTotalRaw: bigint;
  approvalsHash: Hex;
  reasonCode: string;
  evidenceHash: Hex;
  closedBy: string;
  createdAt: Date | null;
  closedAt: Date | null;
};

const ZERO32 = `0x${"00".repeat(32)}` as Hex;

export class LedgerClient {
  private cache: { at: number; records: LedgerRecord[] } | null = null;

  constructor(
    readonly pub: PublicClient,
    readonly address: Address,
  ) {}

  private read<T>(functionName: string, args: readonly unknown[] = []): Promise<T> {
    return this.pub.readContract({ address: this.address, abi: ledgerAbi, functionName, args } as never) as Promise<T>;
  }

  hashAttestation(a: Attestation): Promise<Hex> {
    return this.read<Hex>("hashAttestation", [a]);
  }

  recordCount(): Promise<bigint> {
    return this.read<bigint>("recordCount");
  }

  /**
   * Read-only capability probe. Pre-T53 ledgers have no SETTLEMENT_TYPEHASH (the call reverts) and a 4-argument
   * settle(), so the current node would make a payment and then fail to anchor it. Never throws.
   */
  async capabilities(): Promise<{ countersignedSettlement: boolean }> {
    try {
      const typehash = await this.read<Hex>("SETTLEMENT_TYPEHASH");
      return { countersignedSettlement: typehash.toLowerCase() === SETTLEMENT_TYPEHASH.toLowerCase() };
    } catch {
      return { countersignedSettlement: false };
    }
  }

  /** True once an EIP-3009 authorization nonce has settled a record (T53 ledgers only). */
  settledAuthorization(nonce: Hex): Promise<boolean> {
    return this.read<boolean>("settledAuthorization", [nonce]);
  }

  /** The transaction that voided a record, found from the ledger's own Voided event (null if none in range). */
  async findVoidTx(recordId: Hex, fromBlock: bigint): Promise<{ hash: Hex; blockNumber: bigint } | null> {
    const logs = await this.pub.getLogs({
      address: this.address,
      event: parseAbiItem("event Voided(bytes32 indexed recordId, bytes32 reasonCode)"),
      args: { recordId },
      fromBlock,
      toBlock: "latest",
    });
    const l = logs.at(-1);
    return l?.transactionHash ? { hash: l.transactionHash as Hex, blockNumber: l.blockNumber as bigint } : null;
  }

  async getRecord(recordId: Hex): Promise<LedgerRecord> {
    const r = await this.read<Record<string, unknown> & { status: number }>("getRecord", [recordId]);
    const ts = (v: unknown) => ((v as bigint) > 0n ? new Date(Number(v as bigint) * 1000) : null);
    return {
      recordId,
      status: RECORD_STATUS[r.status] ?? "None",
      attestationDigest: r.attestationDigest as Hex,
      originatorAgent: r.originatorAgent as Address,
      beneficiaryAgent: r.beneficiaryAgent as Address,
      originatorInstitution: fromBytes32Text(r.originatorInstitution as Hex),
      beneficiaryInstitution: fromBytes32Text(r.beneficiaryInstitution as Hex),
      settlementChainId: r.settlementChainId as bigint,
      asset: r.asset as Address,
      amountUsd6: r.amountUsd6 as bigint,
      paymentRef: r.paymentRef as Hex,
      travelRuleHash: r.travelRuleHash as Hex,
      screeningHash: r.screeningHash as Hex,
      authorityHash: r.authorityHash as Hex,
      settlementTxHash: r.settlementTxHash as Hex,
      tokenTotalRaw: r.tokenTotalRaw as bigint,
      approvalsHash: r.approvalsHash as Hex,
      reasonCode: fromBytes32Text(r.reasonCode as Hex),
      evidenceHash: r.evidenceHash as Hex,
      closedBy: fromBytes32Text(r.closedBy as Hex),
      createdAt: ts(r.createdAt),
      closedAt: ts(r.closedAt),
    };
  }

  /** Enumeration reader (SDD §9.3): newest first, cached 5 s. */
  async listRecords(opts: { limit?: number; fresh?: boolean } = {}): Promise<LedgerRecord[]> {
    if (!opts.fresh && this.cache && Date.now() - this.cache.at < 5_000) return this.cache.records.slice(0, opts.limit);
    const n = Number(await this.recordCount());
    const ids = await Promise.all(
      Array.from({ length: n }, (_, i) => this.read<Hex>("recordIdAt", [BigInt(n - 1 - i)])),
    );
    const records = await Promise.all(ids.map((id) => this.getRecord(id)));
    this.cache = { at: Date.now(), records };
    return records.slice(0, opts.limit);
  }

  private send(wallet: Wallet, functionName: string, args: readonly unknown[]): Promise<TxResult> {
    this.cache = null;
    return write(this.pub, wallet, { address: this.address, abi: ledgerAbi, functionName, args });
  }

  attest(wallet: Wallet, a: Attestation, originatorSig: Hex, beneficiarySig: Hex) {
    return this.send(wallet, "attest", [a, originatorSig, beneficiarySig]);
  }

  /** Requires the receiving institution's countersignature (see ComplianceLedger.settlementDigest). */
  settle(
    wallet: Wallet,
    recordId: Hex,
    settlementTxHash: Hash,
    tokenTotalRaw: bigint,
    approvalsHash: Hex,
    authorizationNonce: Hex,
    beneficiarySig: Hex,
  ) {
    return this.send(wallet, "settle", [
      recordId,
      settlementTxHash,
      tokenTotalRaw,
      approvalsHash,
      authorizationNonce,
      beneficiarySig,
    ]);
  }

  voidRecord(wallet: Wallet, recordId: Hex, reason: string) {
    return this.send(wallet, "voidRecord", [recordId, toBytes32Text(reason)]);
  }

  refuse(
    wallet: Wallet,
    p: {
      recordId: Hex;
      originatorAgent: Address;
      beneficiaryAgent: Address;
      refusingInstitution: string;
      reason: string;
      evidenceHash?: Hex;
    },
  ) {
    return this.send(wallet, "refuse", [
      p.recordId,
      p.originatorAgent,
      p.beneficiaryAgent,
      institutionIdToBytes32(p.refusingInstitution),
      toBytes32Text(p.reason),
      p.evidenceHash ?? ZERO32,
    ]);
  }
}

/** Reads for an EIP-3009 token (MockUSDC3009 on anvil; Circle USDC on testnets share these signatures). */
export class TokenReader {
  constructor(
    readonly pub: PublicClient,
    readonly address: Address,
  ) {}
  private read<T>(functionName: string, args: readonly unknown[] = []): Promise<T> {
    return this.pub.readContract({
      address: this.address,
      abi: mockUsdcAbi,
      functionName,
      args,
    } as never) as Promise<T>;
  }
  name = () => this.read<string>("name");
  version = () => this.read<string>("version");
  decimals = async () => Number(await this.read<number>("decimals"));
  balanceOf = (a: Address) => this.read<bigint>("balanceOf", [a]);
  authorizationState = (authorizer: Address, nonce: Hex) =>
    this.read<boolean>("authorizationState", [authorizer, nonce]);
}
