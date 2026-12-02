import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { ANVIL_ID, addressOf, type Deployment, type KeySet, repoRoot } from "@travelpass/config";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { RemotePayerSignerConfig } from "./signer-server";

/**
 * Sandbox payer signer in its OWN OS process (the same `scripts/signer-serve.ts` the isolated topology uses).
 * The coordinator then holds no payer key: it reaches the key only through the mutually authenticated transport,
 * and the signer re-verifies the exact payload, clearance, authority, consents and budget from its own trust roots.
 *
 * A per-run SIMULATED owner device (scripts/sandbox-owner-device.ts, its own process) approves each signer-derived
 * request; its key is generated inside that process and never reaches the coordinator. The sandbox payer key itself is
 * a public development key that the coordinator process provisions, so this demonstrates the interface and the
 * process separation, not secret custody (use the isolated topology for that).
 */
async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
const quote = (data: Record<string, string | number | bigint>) =>
  Object.entries(data)
    .map(([k, v]) => `${k}=${JSON.stringify(String(v))}\n`)
    .join("");

export async function startSandboxSignerProcess(o: {
  dataDir: string;
  keys: KeySet;
  deployment: Deployment;
  rpcUrl: string;
  principalSigner: Address;
  maxPerPaymentRaw?: bigint;
  dailyBudgetRaw?: bigint;
  /** "approve" (default): the simulated owner device approves; "none": nothing is approved (tests). */
  ownerApproval?: "approve" | "none";
}) {
  if (o.deployment.chainId !== ANVIL_ID || !o.deployment.mockUsdc)
    throw new Error("the sandbox signer process runs only on local anvil with the mock settlement token");
  mkdirSync(o.dataDir, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(o.dataDir, "payer-signer-"));
  const coordinatorKey = generatePrivateKey();
  const transportKey = generatePrivateKey();
  const port = await freePort();
  const endpoint = `http://127.0.0.1:${port}/`;
  const cleanEnv = Object.fromEntries(
    ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"].flatMap(
      (name) => (process.env[name] ? [[name, process.env[name] as string]] : []),
    ),
  );
  // The simulated owner device is its own process: the coordinator never holds the owner approval key.
  let approvedCount = 0;
  let device: ChildProcess | undefined;
  let ownerApprover: Address;
  if ((o.ownerApproval ?? "approve") === "approve") {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/sandbox-owner-device.ts", "--signer", endpoint],
      {
        cwd: repoRoot(),
        env: cleanEnv,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    device = child;
    process.once("exit", () => child.kill("SIGTERM"));
    ownerApprover = await new Promise<Address>((resolve, reject) => {
      let buffer = "";
      const timeout = setTimeout(() => reject(new Error("sandbox owner device did not start")), 30_000);
      child.stdout?.on("data", (chunk) => {
        buffer += String(chunk);
        let nl = buffer.indexOf("\n");
        while (nl >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          nl = buffer.indexOf("\n");
          try {
            const msg = JSON.parse(line) as { ownerApprover?: Address; approved?: string };
            if (msg.ownerApprover) {
              clearTimeout(timeout);
              resolve(msg.ownerApprover);
            }
            if (msg.approved) approvedCount++;
          } catch {
            /* not a device message */
          }
        }
      });
      child.once("exit", () => reject(new Error("sandbox owner device exited")));
    });
  } else {
    ownerApprover = privateKeyToAccount(generatePrivateKey()).address; // nobody holds this key: nothing is approved
  }
  const secrets = join(dir, ".env.local");
  writeFileSync(
    secrets,
    quote({
      PAYER_KEY: o.keys.evm.agentProcurement,
      TRANSPORT_KEY: transportKey,
      COORDINATOR_IDENTITY_ADDRESS: addressOf(coordinatorKey),
      OWNER_APPROVER_ADDRESS: ownerApprover,
      PRINCIPAL_SIGNER_ADDRESS: o.principalSigner,
      LEDGER_CHAIN_ID: ANVIL_ID,
      REGISTRY_ADDRESS: o.deployment.registry,
      LEDGER_ADDRESS: o.deployment.ledger,
      SETTLEMENT_CHAIN_ID: ANVIL_ID,
      SETTLEMENT_TOKEN: o.deployment.mockUsdc,
      TOKEN_DECIMALS: 6,
      MAX_PER_PAYMENT_RAW: o.maxPerPaymentRaw ?? 100_000_000n,
      DAILY_BUDGET_RAW: o.dailyBudgetRaw ?? 10_000_000_000n,
      MAX_WINDOW_SECONDS: 3660,
      LEDGER_RPC_URL: o.rpcUrl,
      SETTLEMENT_RPC_URL: o.rpcUrl,
    }),
    { mode: 0o600, flag: "wx" },
  );
  let output = "";
  const child: ChildProcess = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/signer-serve.ts",
      "--secrets",
      secrets,
      "--store",
      join(dir, "signer.db"),
      "--port",
      String(port),
    ],
    { cwd: repoRoot(), env: cleanEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  // Never leave the signer orphaned if the coordinator exits abruptly.
  const killOnExit = () => child.kill("SIGTERM");
  process.once("exit", killOnExit);
  child.stdout?.on("data", (c) => {
    output = (output + String(c)).slice(-2048);
  });
  child.stderr?.on("data", (c) => {
    output = (output + String(c)).slice(-2048);
  });
  const stopProcess = async (p: ChildProcess | undefined) => {
    if (!p || p.exitCode !== null || p.signalCode !== null) return;
    const closed = new Promise<void>((resolve) => p.once("exit", () => resolve()));
    p.kill("SIGTERM");
    await closed;
  };
  const stop = async () => {
    await Promise.all([stopProcess(child), stopProcess(device)]);
  };
  for (let n = 0, ready = false; !ready; n++) {
    if (child.exitCode !== null) throw new Error(`sandbox payer signer failed to start: ${output}`);
    if (n >= 400) {
      await stop();
      throw new Error("sandbox payer signer did not start");
    }
    try {
      ready = (await fetch(new URL("/health", endpoint), { signal: AbortSignal.timeout(500) })).ok;
    } catch {
      /* starting */
    }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const config: RemotePayerSignerConfig = {
    endpoint,
    clientKey: coordinatorKey as Hex,
    signerTransportAddress: addressOf(transportKey),
    expectedPayer: addressOf(o.keys.evm.agentProcurement),
  };
  return {
    config,
    endpoint,
    pid: child.pid,
    ownerDevicePid: device?.pid,
    ownerApprover,
    approvedCount: () => approvedCount,
    stop,
  };
}
