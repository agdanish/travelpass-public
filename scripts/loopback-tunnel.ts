import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { startTunnels, TunnelConfigSchema } from "./lib/loopback-tunnel";

/**
 * Role entrypoint for separately deployed roles (see deploy/ and docs/release/DEPLOYMENT.md):
 *
 *   tsx scripts/loopback-tunnel.ts --config <role>/tunnels.json [-- <role command...>]
 *
 * Starts this role's PSK-authenticated links, then runs the role command with the same environment and stdio.
 * The role exits when its command exits; SIGTERM/SIGINT are forwarded. The config file holds link keys: mode 600.
 * Logs carry link names and error codes only, never keys.
 */
const at = process.argv.indexOf("--config");
const file = at > 0 ? process.argv[at + 1] : undefined;
const sep = process.argv.indexOf("--");
const command = sep > 0 ? process.argv.slice(sep + 1) : [];
try {
  if (!file) throw new Error("--config <tunnels.json> required");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("tunnel config must have mode 600");
  const parsed = TunnelConfigSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success)
    throw new Error(`tunnel config invalid (fields: ${parsed.error.issues.map((i) => i.path.join(".") || "root")})`);
  const tunnels = await startTunnels(parsed.data, (e) =>
    console.log(JSON.stringify({ tunnel: parsed.data.role, ...e })),
  );
  if (!command.length) {
    const stop = () => void tunnels.close().then(() => process.exit(0));
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
  } else {
    const [cmd, ...args] = command as [string, ...string[]];
    const child = spawn(cmd, args, { stdio: "inherit", env: process.env });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    process.on("SIGTERM", forward("SIGTERM"));
    process.on("SIGINT", forward("SIGINT"));
    child.on("exit", (code, signal) => {
      void tunnels.close().then(() => process.exit(code ?? (signal ? 1 : 0)));
    });
  }
} catch (error) {
  console.error(`Tunnel startup refused: ${(error as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
}
