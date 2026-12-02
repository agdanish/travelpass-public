import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvVars, sandboxKeySet } from "@travelpass/config";
import { ensureAnvilDeployment, Store, startNode } from "@travelpass/node";

export function anvilBin(): string {
  const local = join(homedir(), ".foundry", "bin", "anvil");
  return process.env.ANVIL_BIN ?? (existsSync(local) ? local : "anvil");
}

/** A currently free local TCP port (avoids fixed-port collisions between test files and leftover processes). */
export async function freeLocalPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

export async function startAnvil(port: number): Promise<{ url: string; proc: ChildProcess; stop: () => void }> {
  const proc = spawn(anvilBin(), ["--port", String(port), "--chain-id", "31337", "--silent"], { stdio: "ignore" });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(1_000), // an occupied, unresponsive port must not hang the readiness probe
      });
      if (r.ok) return { url, proc, stop: () => proc.kill("SIGTERM") };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error("anvil did not start");
}

/** Fresh anvil + deploy + seed + node service (mock HSP, auto approvals, fast polling). */
export async function startSandbox(port: number) {
  const anvil = await startAnvil(port);
  const root = mkdtempSync(join(tmpdir(), "travelpass-it-"));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "");
  const env = parseEnvVars({ HSP_MODE: "mock", APPROVAL_MODE: "auto", LEDGER_NETWORK: "anvil" });
  const keys = sandboxKeySet();
  const deployment = await ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl: "http://localhost:4000", root });
  const node = await startNode({
    env,
    keys,
    deployment,
    port: 0,
    host: "127.0.0.1",
    store: new Store(":memory:"),
    ledgerRpcUrl: anvil.url,
    hsp: { mode: "mock", options: { progression: { verifiedMs: 40, processingMs: 80, includedMs: 120, safeMs: 250 } } },
    settlement: { chainId: 31337, rpcUrl: anvil.url },
    approvalMode: "auto",
    pollMs: 100,
  });
  return {
    ...node,
    deployment,
    anvil,
    stop: async () => {
      await node.close();
      anvil.stop();
    },
  };
}
