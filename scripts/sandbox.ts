import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Starts anvil on `url` unless one is already answering there. */
export async function ensureAnvil(url = "http://127.0.0.1:8545"): Promise<ChildProcess | null> {
  const up = async () => {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        // An occupied but unresponsive port must not hang startup (the probe has no other timeout).
        signal: AbortSignal.timeout(1_000),
      });
      return r.ok;
    } catch {
      return false;
    }
  };
  if (await up()) return null;
  const local = join(homedir(), ".foundry", "bin", "anvil");
  const bin = process.env.ANVIL_BIN ?? (existsSync(local) ? local : "anvil");
  const port = new URL(url).port || "8545";
  const proc = spawn(bin, ["--port", port, "--chain-id", "31337", "--silent"], { stdio: "ignore" });
  proc.on("error", () => {
    console.error("Could not start anvil. Install Foundry (https://getfoundry.sh) or set ANVIL_BIN.");
    process.exit(1);
  });
  for (let i = 0; i < 100; i++) {
    if (await up()) return proc;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("anvil did not start");
}
