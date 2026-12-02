import type { Chain } from "viem";
import { arbitrumSepolia, baseSepolia, foundry, hashkey, hashkeyTestnet, sepolia } from "viem/chains";

export const HSK_MAINNET_ID = 177 as const;
export const HSK_TESTNET_ID = 133 as const;
export const ANVIL_ID = 31337 as const;
export const SEPOLIA_ID = 11155111 as const;

export type LedgerNetwork = "anvil" | "hsk-testnet" | "hsk-mainnet";
export const LEDGER_NETWORKS = ["anvil", "hsk-testnet", "hsk-mainnet"] as const;

type ChainInfo = {
  chain: Chain;
  rpcUrl: string;
  /**
   * Same-chain fallback RPCs for historical receipts and logs. Evidence (28 Nov 2026): the default Sepolia endpoint
   * routes most requests to backends that keep about 8,192 blocks of receipts and logs (null receipt / error 4444
   * beyond that); these endpoints served the same historical receipt and block receipts consistently. Override with
   * SETTLEMENT_RPC_FALLBACK_URLS (comma-separated, or "none").
   */
  fallbackRpcUrls?: readonly string[];
  explorer?: string;
  label: string;
  short: string;
};

/** Pinned networks (SDD §12.1). RPC URLs can be overridden by env (LEDGER_RPC_URL / SETTLEMENT_RPC_URL). */
const CHAINS: Record<number, ChainInfo> = {
  [HSK_MAINNET_ID]: {
    chain: hashkey,
    rpcUrl: "https://mainnet.hsk.xyz",
    explorer: "https://hsk.blockscout.com",
    label: "HSK Chain mainnet",
    short: "HSK mainnet",
  },
  [HSK_TESTNET_ID]: {
    chain: hashkeyTestnet,
    rpcUrl: "https://testnet.hsk.xyz",
    explorer: "https://testnet-explorer.hskchain.net",
    label: "HSK Chain testnet",
    short: "HSK testnet",
  },
  [ANVIL_ID]: { chain: foundry, rpcUrl: "http://127.0.0.1:8545", label: "Local anvil", short: "anvil" },
  [SEPOLIA_ID]: {
    chain: sepolia,
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    fallbackRpcUrls: ["https://sepolia.gateway.tenderly.co", "https://ethereum-sepolia.gateway.tatum.io"],
    explorer: "https://sepolia.etherscan.io",
    label: "Ethereum Sepolia",
    short: "Sepolia",
  },
  84532: {
    chain: baseSepolia,
    rpcUrl: "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    label: "Base Sepolia",
    short: "Base Sepolia",
  },
  421614: {
    chain: arbitrumSepolia,
    rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    explorer: "https://sepolia.arbiscan.io",
    label: "Arbitrum Sepolia",
    short: "Arb Sepolia",
  },
};

export function chainInfo(chainId: number): ChainInfo {
  const info = CHAINS[chainId];
  if (!info) throw new Error(`Unsupported chain id ${chainId}`);
  return info;
}

export function isKnownChain(chainId: number): boolean {
  return chainId in CHAINS;
}

export function ledgerChainId(network: LedgerNetwork): number {
  return network === "anvil" ? ANVIL_ID : network === "hsk-testnet" ? HSK_TESTNET_ID : HSK_MAINNET_ID;
}

export function networkOfChainId(chainId: number): LedgerNetwork {
  if (chainId === ANVIL_ID) return "anvil";
  if (chainId === HSK_TESTNET_ID) return "hsk-testnet";
  if (chainId === HSK_MAINNET_ID) return "hsk-mainnet";
  throw new Error(`Chain ${chainId} is not a ledger network`);
}

export function explorerTxUrl(chainId: number, hash: string): string | undefined {
  const e = CHAINS[chainId]?.explorer;
  return e ? `${e}/tx/${hash}` : undefined;
}

export function explorerAddressUrl(chainId: number, address: string): string | undefined {
  const e = CHAINS[chainId]?.explorer;
  return e ? `${e}/address/${address}` : undefined;
}

/** Rule: no HSK mainnet (chain 177) write unless a human set CONFIRM_MAINNET=yes. */
export function assertWriteAllowed(chainId: number, confirmMainnet: string | undefined): void {
  if (chainId === HSK_MAINNET_ID && confirmMainnet !== "yes") {
    throw new Error("Refusing to write to HSK mainnet (chain 177): a human must set CONFIRM_MAINNET=yes in .env.local");
  }
}

/**
 * Settlement RPC list: primary first, then same-chain fallbacks. `fallbacksEnv` is the operator's
 * SETTLEMENT_RPC_FALLBACK_URLS: a comma-separated list replaces the defaults, "none" disables fallbacks.
 */
export function settlementRpcUrls(chainId: number, primary?: string, fallbacksEnv?: string): string[] {
  const info = chainInfo(chainId);
  const first = primary ?? info.rpcUrl;
  const fallbacks =
    fallbacksEnv === undefined || fallbacksEnv.trim() === ""
      ? [...(info.fallbackRpcUrls ?? [])]
      : fallbacksEnv.trim().toLowerCase() === "none"
        ? []
        : fallbacksEnv
            .split(",")
            .map((u) => u.trim())
            .filter(Boolean);
  for (const u of fallbacks)
    if (!/^https?:\/\//.test(u)) throw new Error("settlement fallback RPC must be an http(s) URL");
  return [first, ...fallbacks.filter((u) => u !== first)].filter((u, i, all) => all.indexOf(u) === i);
}

/**
 * Provider independence for settlement-receipt corroboration (F4). Two RPCs corroborate each other only when they
 * belong to different operator groups. The group is derived from the URL's hostname, never from the URL as a whole:
 *
 * - loopback, private-network and `localhost` hosts are one group, `local` (the operator's own infrastructure);
 * - a public IP literal is its own group (`ip:<address>`);
 * - otherwise the registrable domain (last two labels, or last three under a two-letter ccTLD's `co`/`com`/`net`/
 *   `org`/`ac`/`gov`/`edu` second level), so `a.example.com` and `b.example.com` are the same operator;
 * - registrable domains known to belong to the same company are merged by `RPC_OPERATOR_ALIASES` (for example
 *   `publicnode.com` and `allnodes.com`).
 *
 * Paths, ports, query strings and API keys never make two URLs independent. A custom domain that proxies to a
 * provider cannot be recognised and counts as its own operator: the operator is responsible for not configuring two
 * front-ends of one provider (documented in docs/release/SETTLEMENT_RPC_EVIDENCE.md).
 */
export const RPC_OPERATOR_ALIASES: Readonly<Record<string, string>> = {
  "publicnode.com": "allnodes",
  "allnodes.com": "allnodes",
  "infura.io": "consensys-infura",
  "metamask.io": "consensys-infura",
  "alchemy.com": "alchemy",
  "alchemyapi.io": "alchemy",
  "quiknode.pro": "quicknode",
  "quicknode.com": "quicknode",
  "tenderly.co": "tenderly",
  "tatum.io": "tatum",
  "ankr.com": "ankr",
  "drpc.org": "drpc",
  "blastapi.io": "bware-blast",
  "bwarelabs.com": "bware-blast",
  "chainstack.com": "chainstack",
  "p2pify.com": "chainstack",
};

const SECOND_LEVELS = new Set(["co", "com", "net", "org", "ac", "gov", "edu", "ne", "or"]);

function isPrivateOrLoopbackIp(host: string): boolean {
  if (host === "::1" || host === "[::1]") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return /^\[?(fc|fd|fe80)/i.test(host);
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 0;
}

export function rpcOperatorGroup(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "unknown";
  }
  if (!host) return "unknown";
  if (host === "localhost" || host.endsWith(".localhost") || isPrivateOrLoopbackIp(host)) return "local";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || host.startsWith("[")) return `ip:${host}`;
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  const second = labels[labels.length - 2] ?? "";
  const take = labels.length >= 3 && tld.length === 2 && SECOND_LEVELS.has(second) ? 3 : 2;
  const registrable = labels.slice(-take).join(".");
  return RPC_OPERATOR_ALIASES[registrable] ?? registrable;
}
