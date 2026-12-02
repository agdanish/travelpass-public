import { type Address, getAddress, isAddressEqual } from "viem";

/**
 * SDD §12.1 - the ONLY place pinned addresses live. Never look a token up by name or symbol:
 * HSK mainnet has look-alike tokens (e.g. an 18-decimal "USDT").
 */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
export const PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
/** HSK official system-contract directory (mainnet/testnet), checked 2026-11-26. */
export const HSK_GAS_PRICE_ORACLE: Address = "0x420000000000000000000000000000000000000F";

export type TokenProtocol = "eip3009" | "permit2";

export type PinnedToken = {
  chainId: number;
  address: Address;
  symbol: string;
  decimals: number;
  /** EIP-712 domain name/version when known; VBS-9 always re-checks on-chain name()/version(). */
  domainName?: string;
  domainVersion?: string;
  protocols: TokenProtocol[];
  /** May HSP settle a TravelPass payment in this token? */
  settlement: boolean;
  note?: string;
};

export const PINNED_TOKENS: readonly PinnedToken[] = [
  {
    chainId: 11155111,
    address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    symbol: "USDC",
    decimals: 6,
    domainName: "USDC",
    domainVersion: "2",
    protocols: ["eip3009"],
    settlement: true,
    note: "Circle USDC on Ethereum Sepolia (faucet.circle.com) - default settlement token",
  },
  {
    chainId: 84532,
    address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    symbol: "USDC",
    decimals: 6,
    domainName: "USDC",
    domainVersion: "2",
    protocols: ["eip3009"],
    settlement: true,
    note: "Circle USDC on Base Sepolia",
  },
  {
    chainId: 421614,
    address: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
    symbol: "USDC",
    decimals: 6,
    domainName: "USD Coin",
    domainVersion: "2",
    protocols: ["eip3009"],
    settlement: true,
    note: "Circle USDC on Arbitrum Sepolia",
  },
  {
    chainId: 133,
    address: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
    symbol: "USDC",
    decimals: 6,
    protocols: ["eip3009"],
    settlement: true,
    note: "HSP test USDC on HSK testnet (published; supply not obtainable)",
  },
  {
    chainId: 133,
    address: "0x372325443233fEbaC1F6998aC750276468c83CC6",
    symbol: "USDT",
    decimals: 6,
    protocols: ["permit2"],
    settlement: true,
    note: "HSP test USDT on HSK testnet (published; supply not obtainable)",
  },
  {
    chainId: 177,
    address: "0x054ed45810DbBAb8B27668922D110669c9D88D0a",
    symbol: "USDC.e",
    decimals: 6,
    protocols: ["eip3009"],
    settlement: false,
    note: "Bridged USDC (FiatTokenV2_2) on HSK mainnet - not used for P0 settlement",
  },
  {
    chainId: 177,
    address: "0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029",
    symbol: "USDT",
    decimals: 6,
    protocols: [],
    settlement: false,
    note: "USDT on HSK mainnet (no permit / EIP-3009) - not used",
  },
];

export const KNOWN_LOOKALIKES: readonly { chainId: number; address: Address; note: string }[] = [
  { chainId: 177, address: "0xD4B119A794f660020B7445b1ACC18B143e0a3E14", note: '18-decimal "USDT" look-alike' },
];

/** The MockUSDC3009 deployed on anvil is allowlisted from deployments/31337.json at runtime. */
export function mockSettlementToken(chainId: number, address: Address): PinnedToken {
  if (chainId !== 31337) throw new Error("MockUSDC3009 is only an allowed settlement token on anvil (31337)");
  return {
    chainId,
    address: getAddress(address),
    symbol: "USDC",
    decimals: 6,
    domainName: "USDC",
    domainVersion: "2",
    protocols: ["eip3009"],
    settlement: true,
    note: "MockUSDC3009 (local sandbox only)",
  };
}

export function findPinnedToken(chainId: number, address: string, extra: readonly PinnedToken[] = []) {
  return [...PINNED_TOKENS, ...extra].find(
    (t) => t.chainId === chainId && isAddressEqual(t.address, address as Address),
  );
}

export function settlementTokens(chainId: number, extra: readonly PinnedToken[] = []): PinnedToken[] {
  return [...PINNED_TOKENS, ...extra].filter((t) => t.chainId === chainId && t.settlement);
}

export function isLookalike(chainId: number, address: string): boolean {
  return KNOWN_LOOKALIKES.some((l) => l.chainId === chainId && isAddressEqual(l.address, address as Address));
}
