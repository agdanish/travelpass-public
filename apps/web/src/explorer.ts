/**
 * Block explorer links for the transactions a recorded proof snapshot names without a URL: the HSP payments settle on a test
 * network (Ethereum Sepolia by default), the contracts live on HSK Chain. These are the hosts pinned in
 * packages/config/src/chains.ts, the only home of chain ids and hosts. The web app does not import that package (it brings
 * viem and zod into the bundle), so e2e/links.spec.ts compares this table with it and fails on any difference.
 */
export const EXPLORERS: Record<number, string> = {
  177: "https://hsk.blockscout.com",
  133: "https://testnet-explorer.hskchain.net",
  11155111: "https://sepolia.etherscan.io",
  84532: "https://sepolia.basescan.org",
  421614: "https://sepolia.arbiscan.io",
};

const TX = /^0x[0-9a-fA-F]{64}$/;

/** The explorer page of a transaction; null when the chain is not pinned or the value is not a transaction hash. */
export function explorerTx(chainId: number | null | undefined, hash: string | null | undefined): string | null {
  const base = chainId ? EXPLORERS[chainId] : undefined;
  return base && hash && TX.test(hash) ? `${base}/tx/${hash}` : null;
}
