import { execSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { chainInfo, type Env, LEDGER_NETWORKS, type LedgerNetwork, ledgerChainId, loadEnv } from "@travelpass/config";

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq?.split("=").slice(1).join("=");
}

/**
 * Ledger network and RPC. `--rpc-url` wins; the profile's LEDGER_RPC_URL applies only to the profile's own
 * LEDGER_NETWORK, so `--network hsk-mainnet` on a testnet profile never reaches the testnet RPC (and vice versa).
 */
export function network(env: Env): { network: LedgerNetwork; chainId: number; rpcUrl: string } {
  const n = (arg("network") ?? env.LEDGER_NETWORK) as LedgerNetwork;
  if (!LEDGER_NETWORKS.includes(n)) throw new Error(`--network must be one of ${LEDGER_NETWORKS.join(", ")}`);
  const chainId = ledgerChainId(n);
  const profileRpc = n === env.LEDGER_NETWORK ? env.LEDGER_RPC_URL : undefined;
  return { network: n, chainId, rpcUrl: arg("rpc-url") ?? profileRpc ?? chainInfo(chainId).rpcUrl };
}

export function gitCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

/** Human confirmation at a TTY: the agent never answers these prompts. */
export async function confirmYes(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error("This step needs a human at an interactive terminal (stdin is not a TTY).");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question}\nType "yes" to continue: `);
    return answer.trim() === "yes";
  } finally {
    rl.close();
  }
}

export const env = () => loadEnv();
export const ok = (s: string) => console.log(`✓ ${s}`);
export const info = (s: string) => console.log(`  ${s}`);
export const warn = (s: string) => console.log(`⚠ ${s}`);
