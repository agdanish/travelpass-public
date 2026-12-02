import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ANVIL_ID } from "@travelpass/config";

export function anvilBin(): string {
  const local = join(homedir(), ".foundry", "bin", "anvil");
  return process.env.ANVIL_BIN ?? (existsSync(local) ? local : "anvil");
}
export async function startAnvil(port: number): Promise<{ url: string; proc: ChildProcess; stop: () => void }> {
  const proc = spawn(anvilBin(), ["--port", String(port), "--chain-id", String(ANVIL_ID), "--silent"], {
    stdio: "ignore",
    windowsHide: true,
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (r.ok) return { url, proc, stop: () => proc.kill("SIGTERM") };
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  proc.kill();
  throw new Error("anvil did not start");
}
