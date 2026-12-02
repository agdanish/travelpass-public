import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { repoRoot } from "./paths";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const txHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

export const DeploymentSchema = z.object({
  chainId: z.number().int(),
  registry: address,
  ledger: address,
  mockUsdc: address.nullable(),
  deployer: address,
  regulator: address,
  deployBlock: z.number().int(),
  gitCommit: z.string(),
  deployedAt: z.string(),
  txs: z.object({ registry: txHash, ledger: txHash, mockUsdc: txHash.nullable() }),
  verified: z.object({ registry: z.string().optional(), ledger: z.string().optional() }).optional(),
});

export type Deployment = z.infer<typeof DeploymentSchema>;

export function deploymentPath(chainId: number, root: string = repoRoot()): string {
  return join(root, "deployments", `${chainId}.json`);
}

export function readDeployment(chainId: number, root?: string): Deployment | null {
  const file = deploymentPath(chainId, root);
  if (!existsSync(file)) return null;
  return DeploymentSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function requireDeployment(chainId: number, root?: string): Deployment {
  const d = readDeployment(chainId, root);
  if (!d) throw new Error(`No deployment for chain ${chainId} - run pnpm deploy --network <network> first`);
  return d;
}

export function writeDeployment(d: Deployment, root?: string): string {
  const file = deploymentPath(d.chainId, root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(DeploymentSchema.parse(d), null, 2)}\n`);
  return file;
}

/**
 * Superseded deployments stay verifiable: historical proof bundles are anchored to the contracts they were issued
 * against. `deployments/history/<chainId>-<ledger>.json` is written once and never overwritten.
 */
export function archiveDeployment(chainId: number, root: string = repoRoot()): string | null {
  const current = readDeployment(chainId, root);
  if (!current) return null;
  const file = join(root, "deployments", "history", `${chainId}-${current.ledger.toLowerCase()}.json`);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) copyFileSync(deploymentPath(chainId, root), file);
  return file;
}

/** Current plus archived deployments for a chain (repository-committed trust anchors only). */
export function knownDeployments(
  chainId: number,
  root: string = repoRoot(),
): { file: string; deployment: Deployment }[] {
  const out: { file: string; deployment: Deployment }[] = [];
  const current = readDeployment(chainId, root);
  if (current) out.push({ file: deploymentPath(chainId, root), deployment: current });
  const dir = join(root, "deployments", "history");
  if (existsSync(dir))
    for (const name of readdirSync(dir).sort()) {
      if (!name.startsWith(`${chainId}-`) || !name.endsWith(".json")) continue;
      const deployment = DeploymentSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8")));
      if (deployment.chainId === chainId) out.push({ file: join(dir, name), deployment });
    }
  return out;
}
