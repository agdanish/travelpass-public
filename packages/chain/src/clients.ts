import { assertWriteAllowed, chainInfo, rpcOperatorGroup } from "@travelpass/config";
import {
  type Abi,
  type Account,
  type Address,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  createNonceManager,
  createPublicClient,
  createWalletClient,
  fallback,
  type Hash,
  type Hex,
  http,
  type NonceManager,
  nonceManager,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getTransactionCount } from "viem/actions";
import type { ReceiptSource } from "./receipt-evidence";

export type Wallet = WalletClient<Transport, Chain, Account>;

export function publicClientFor(chainId: number, rpcUrl?: string): PublicClient {
  const info = chainInfo(chainId);
  return createPublicClient({
    chain: info.chain,
    transport: http(rpcUrl ?? info.rpcUrl, { retryCount: 3, timeout: 20_000 }),
    pollingInterval: chainId === 31337 ? 100 : 1_000,
  }) as PublicClient;
}

/**
 * viem's shared nonce manager caches nonces per (address, chain id). Every local anvil reports chain 31337, so two
 * separate anvil instances in one process would share a stale nonce and a fresh chain would receive a gapped
 * transaction that never mines. Local anvil therefore gets one nonce manager per RPC URL; public chains keep the
 * shared manager.
 */
const anvilNonceManagers = new Map<string, NonceManager>();
function nonceManagerFor(chainId: number, url: string): NonceManager {
  if (chainId !== 31337) return nonceManager;
  let manager = anvilNonceManagers.get(url);
  if (!manager) {
    // Same behaviour as viem's JSON-RPC source: the pending transaction count of this anvil instance.
    manager = createNonceManager({
      source: {
        get: ({ address, client }) => getTransactionCount(client, { address, blockTag: "pending" }),
        set: () => undefined,
      },
    });
    anvilNonceManagers.set(url, manager);
  }
  return manager;
}

/**
 * Settlement client set: `pub` rides viem's fallback transport across all URLs (errors such as rate limits, timeouts
 * or "pruned history" move to the next RPC), and `sources` exposes each RPC separately for receipt evidence, where a
 * silent null receipt must be handled explicitly (see receipt-evidence.ts). Labels never include the URL (it may carry
 * an API key). Each source carries its operator group (`rpcOperatorGroup`, hostname-based) for the cross-source
 * corroboration policy. `trustedOwnNode` (default: SETTLEMENT_RPC_TRUSTED_OWN_NODE=yes) marks the primary as the
 * operator's own trusted node, whose receipts are then accepted without a second operator: use it only for a node you
 * run yourself, never for a public provider.
 */
export function settlementClientSet(chainId: number, urls: readonly string[], opts: { trustedOwnNode?: boolean } = {}) {
  if (!urls.length) throw new Error("at least one settlement RPC URL is required");
  const info = chainInfo(chainId);
  const transports = urls.map((u) => http(u, { retryCount: 1, timeout: 20_000 }));
  const pub = (
    urls.length === 1
      ? publicClientFor(chainId, urls[0])
      : createPublicClient({
          chain: info.chain,
          transport: fallback(transports, { retryCount: 1 }),
          pollingInterval: chainId === 31337 ? 100 : 1_000,
        })
  ) as PublicClient;
  const trustedOwnNode = opts.trustedOwnNode ?? process.env.SETTLEMENT_RPC_TRUSTED_OWN_NODE === "yes";
  if (trustedOwnNode && chainId !== 31337)
    console.warn(
      "settlement: the primary RPC is operator-trusted as its own node (SETTLEMENT_RPC_TRUSTED_OWN_NODE); its receipts are accepted without cross-source corroboration",
    );
  const sources: ReceiptSource[] = urls.map((u, i) => ({
    label: i === 0 ? "primary" : `fallback-${i}`,
    pub: publicClientFor(chainId, u),
    operator: rpcOperatorGroup(u),
    ...(i === 0 && trustedOwnNode ? { trustedOwnNode: true } : {}),
  }));
  return { pub, sources };
}

/**
 * Fails closed at startup if any configured settlement RPC reports another chain. An unreachable RPC is reported,
 * not fatal: receipt retrieval re-checks chain identity per call and never uses a wrong-chain source.
 */
export async function assertSettlementChain(set: ReturnType<typeof settlementClientSet>, chainId: number) {
  const unreachable: string[] = [];
  for (const s of set.sources) {
    let id: number;
    try {
      id = await s.pub.getChainId();
    } catch {
      unreachable.push(s.label);
      continue;
    }
    if (id !== chainId) throw new Error(`settlement RPC ${s.label} reports chain ${id}, expected ${chainId}`);
  }
  if (unreachable.length === set.sources.length) throw new Error("no settlement RPC is reachable");
  return { unreachable };
}

export function walletFor(chainId: number, privateKey: Hex, rpcUrl?: string): Wallet {
  const info = chainInfo(chainId);
  const url = rpcUrl ?? info.rpcUrl;
  return createWalletClient({
    account: privateKeyToAccount(privateKey, { nonceManager: nonceManagerFor(chainId, url) }),
    chain: info.chain,
    transport: http(url, { retryCount: 3, timeout: 20_000 }),
    pollingInterval: chainId === 31337 ? 100 : 1_000,
  });
}

export type TxResult = { hash: Hash; blockNumber: bigint; blockTimestamp: Date; gasUsed: bigint };

export class ChainWriteError extends Error {
  override name = "ChainWriteError";
  constructor(
    message: string,
    readonly errorName?: string,
    readonly args?: readonly unknown[],
  ) {
    super(message);
  }
}

/** Decodes a custom error name from a viem error (e.g. "AgentNotActive"). */
export function revertName(e: unknown): { name?: string; args?: readonly unknown[] } {
  if (e instanceof BaseError) {
    const revert = e.walk((err) => err instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      return { name: revert.data?.errorName ?? revert.reason, args: revert.data?.args };
    }
  }
  return {};
}

const isTransient = (e: unknown) =>
  e instanceof BaseError &&
  /timeout|timed out|ECONNRESET|socket|fetch failed|HTTP request failed|nonce too low|replacement transaction/i.test(
    e.message,
  );

/**
 * Simulate → send → wait for 1 confirmation. Reverts are decoded and never retried;
 * transport errors are retried up to 3 times (SDD §4.4).
 */
export async function write<const abi extends Abi>(
  pub: PublicClient,
  wallet: Wallet,
  call: { address: Address; abi: abi; functionName: string; args?: readonly unknown[] },
): Promise<TxResult> {
  const chainId = await pub.getChainId();
  assertWriteAllowed(chainId, process.env.CONFIRM_MAINNET);
  if (wallet.chain.id !== chainId) throw new Error("Wallet/RPC network mismatch; refusing chain write");
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { request } = await pub.simulateContract({
        ...(call as unknown as Parameters<PublicClient["simulateContract"]>[0]),
        account: wallet.account,
      });
      const hash = await wallet.writeContract(request as Parameters<Wallet["writeContract"]>[0]);
      const receipt = await pub.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 120_000 });
      if (receipt.status !== "success") throw new ChainWriteError(`${call.functionName} reverted in ${hash}`);
      const block = await pub.getBlock({ blockNumber: receipt.blockNumber });
      return {
        hash,
        blockNumber: receipt.blockNumber,
        blockTimestamp: new Date(Number(block.timestamp) * 1000),
        gasUsed: receipt.gasUsed,
      };
    } catch (e) {
      const r = revertName(e);
      if (r.name) throw new ChainWriteError(`${call.functionName} reverted: ${r.name}`, r.name, r.args);
      lastError = e;
      if (!isTransient(e) || attempt === 3) break;
      await new Promise((res) => setTimeout(res, 500 * 2 ** attempt));
    }
  }
  const msg = lastError instanceof BaseError ? lastError.shortMessage : String(lastError);
  throw new ChainWriteError(`${call.functionName} failed: ${msg}`);
}
