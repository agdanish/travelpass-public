/**
 * pnpm demo - the judge's sandbox: anvil + deploy + seed + node service with the web app on
 * http://localhost:4000 (interactive approvals: you click Approve). Simulated payment rail.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fromRoot } from "@travelpass/config";
import { ensureAnvil } from "./sandbox";

/** pnpm is a .cmd shim on Windows, which spawn cannot execute directly; run it via the shell as one fixed command. */
const spawnPnpm = (args: string[], options: Parameters<typeof spawn>[2]) =>
  process.platform === "win32"
    ? spawn(`pnpm ${args.join(" ")}`, { ...options, shell: true })
    : spawn("pnpm", args, options);

const anvil = await ensureAnvil("http://127.0.0.1:8545");
if (!existsSync(fromRoot("apps", "web", "dist", "index.html"))) {
  console.log("Building the web app once (pnpm web:build)…");
  await new Promise<void>((res, rej) =>
    spawnPnpm(["web:build"], { stdio: "inherit", cwd: fromRoot() }).on("exit", (c) =>
      c === 0 ? res() : rej(new Error("web build failed")),
    ),
  );
}
const node = spawnPnpm(["exec", "tsx", "services/node/src/main.ts"], {
  stdio: "inherit",
  cwd: fromRoot(),
  env: {
    ...process.env,
    HSP_MODE: "mock",
    LEDGER_NETWORK: "anvil",
    APPROVAL_MODE: process.env.APPROVAL_MODE ?? "interactive",
  },
});
const stop = () => {
  node.kill("SIGTERM");
  anvil?.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
node.on("exit", (code) => {
  anvil?.kill("SIGTERM");
  process.exit(code ?? 0);
});
