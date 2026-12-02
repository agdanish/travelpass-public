import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { publicClientFor, RegistryClient, walletFor } from "@travelpass/chain";
import {
  ANVIL_ID,
  EVM_ROLES,
  type EvmRole,
  type KeySet,
  parseEnvVars,
  repoRoot,
  sandboxKeySet,
  X25519_ROLES,
} from "@travelpass/config";
import { ensureAnvilDeployment, Store, startNode } from "@travelpass/node";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { defaultInstitutionPolicy, type InstitutionPolicy } from "../../services/node/src/institution-context";
import { loadInstitutionOperator } from "../../services/node/src/institution-operator";
import { loadCoordinatorProfile, writeInstitutionProfiles } from "../../services/node/src/isolated-profile";
import { type PendingApproval, signOwnerApproval } from "../../services/node/src/payer-signer";
import { VendorOperatorClient } from "../../services/node/src/vendor-signer";
import type { InstitutionId } from "../../services/node/src/world";
import { startAnvil } from "./anvil";

const handedOut = new Set<number>();
/** A free loopback port, never handed out twice in this process (the OS may reuse a just-closed port). */
async function freePort() {
  for (;;) {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (!handedOut.has(port)) {
      handedOut.add(port);
      return port;
    }
  }
}
async function stopProcess(proc: ChildProcess) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
  proc.kill("SIGTERM");
  await closed;
}

/** Three real OS processes, fresh random identities, separate files/DBs; only local anvil/mock HSP is used. */
export type SignerOptions = {
  /**
   * "approve": a harness-held owner key approves every signer-derived request (simulated owner device);
   * "manual": the owner key is written to its own OWNER-APPROVER/.env.local for `pnpm signer:approve`;
   * "none": nobody approves.
   */
  ownerApproval?: "approve" | "manual" | "none";
  maxPerPaymentRaw?: bigint;
  dailyBudgetRaw?: bigint;
};

export async function startIsolatedSandbox(
  over: Partial<InstitutionPolicy> = {},
  signerOptions: SignerOptions = {},
  /** Optional versioned profile for the receiving institution (replaces its single policy). */
  receiverPolicies?: InstitutionPolicy[],
  /** Extra Node.js flags for the child processes only (e.g. a heap cap for a low-memory benchmark). Default none. */
  processOptions: {
    nodeArgs?: string[];
    /** Optional advisory model for the coordinator profile (as `institution:profiles --llm` provisions it). */
    llm?: { provider: string; model: string; apiKey?: string; baseUrl?: string };
  } = {},
) {
  const nodeArgs = processOptions.nodeArgs ?? [];
  const root = mkdtempSync(join(tmpdir(), "travelpass-isolated-"));
  const keys = sandboxKeySet();
  for (const role of Object.keys(EVM_ROLES) as EvmRole[]) keys.evm[role] = generatePrivateKey();
  for (const role of Object.keys(X25519_ROLES) as (keyof KeySet["x25519"])[])
    keys.x25519[role] = `0x${randomBytes(32).toString("hex")}`;
  const addresses = Object.fromEntries(
    Object.entries(keys.evm).map(([role, key]) => [role, privateKeyToAccount(key).address]),
  ) as Record<EvmRole, Address>;
  const anvil = await startAnvil(await freePort());
  const coordinatorPort = await freePort();
  const baseUrl = `http://127.0.0.1:${coordinatorPort}`;
  const deployment = await ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl, root });
  if (!deployment.mockUsdc) throw new Error("local mock settlement token missing");
  const endpoints = {
    "HANGANG-KR": `http://127.0.0.1:${await freePort()}/a2a/institutions/HANGANG-KR`,
    "HARBOUR-HK": `http://127.0.0.1:${await freePort()}/a2a/institutions/HARBOUR-HK`,
  };
  const signerEndpoint = `http://127.0.0.1:${await freePort()}/`;
  const vendorEndpoint = `http://127.0.0.1:${await freePort()}/`;
  // The owner approval key exists only in this harness (standing in for the owner's device); never in a profile.
  const ownerApproverKey = generatePrivateKey();
  const ownerApprover = privateKeyToAccount(ownerApproverKey);
  const registry = new RegistryClient(publicClientFor(ANVIL_ID, anvil.url), deployment.registry as Address);
  for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const) {
    const current = await registry.getInstitution(id);
    if (!current) throw new Error("local institution was not seeded");
    const role = id === "HANGANG-KR" ? "instHangang" : "instHarbour";
    await registry.updateInstitution(
      walletFor(ANVIL_ID, keys.evm[role], anvil.url),
      id,
      current.signer,
      current.encryptionKey,
      endpoints[id],
    );
  }
  const descriptor = {
    deployment,
    coordinatorUrl: baseUrl,
    ledgerRpcUrl: anvil.url,
    settlement: { chainId: ANVIL_ID, rpcUrl: anvil.url, token: deployment.mockUsdc },
    addresses,
    payerSigner: { endpoint: signerEndpoint },
    vendorSigner: { endpoint: vendorEndpoint },
    institutions: {
      "HANGANG-KR": {
        endpoint: endpoints["HANGANG-KR"],
        policy: { ...defaultInstitutionPolicy(), version: "KR-policy-v1" },
      },
      "HARBOUR-HK": {
        endpoint: endpoints["HARBOUR-HK"],
        policy: receiverPolicies ?? { ...defaultInstitutionPolicy(), version: "HK-policy-v1", ...over },
      },
    },
  };
  const env = parseEnvVars({
    HSP_MODE: "mock",
    APPROVAL_MODE: "auto",
    LEDGER_NETWORK: "anvil",
    LEDGER_RPC_URL: anvil.url,
    SETTLEMENT_RPC_URL: anvil.url,
  });
  const profiles = await writeInstitutionProfiles({
    root: join(root, "profiles"),
    descriptor,
    env,
    keys,
    payerSigner: {
      ownerApprover: ownerApprover.address,
      tokenDecimals: 6,
      maxPerPaymentRaw: signerOptions.maxPerPaymentRaw ?? 1_100_000n,
      dailyBudgetRaw: signerOptions.dailyBudgetRaw ?? 25_000_000n,
    },
    ...(processOptions.llm ? { llm: processOptions.llm } : {}),
  });
  const descriptorFile = profiles.descriptor;
  let ownerApproverSecrets: string | undefined;
  if (signerOptions.ownerApproval === "manual") {
    const dir = join(root, "profiles", "OWNER-APPROVER");
    mkdirSync(dir, { mode: 0o700 });
    ownerApproverSecrets = join(dir, ".env.local");
    writeFileSync(
      ownerApproverSecrets,
      `OWNER_APPROVER_KEY="${ownerApproverKey}"
`,
      { mode: 0o600, flag: "wx" },
    );
  }
  const children = {} as Record<InstitutionId, ChildProcess>;
  const dirs = {} as Record<InstitutionId, string>;
  const outputs = {} as Record<InstitutionId, string>;
  const spawnInstitution = (id: InstitutionId) => {
    const dir = join(root, "profiles", id);
    dirs[id] = dir;
    const cleanEnv = Object.fromEntries(
      ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE"].flatMap(
        (name) => (process.env[name] ? [[name, process.env[name] as string]] : []),
      ),
    );
    const child = spawn(
      process.execPath,
      [
        ...nodeArgs,
        "--import",
        "tsx",
        "scripts/institution-serve.ts",
        "--institution",
        id,
        "--descriptor",
        descriptorFile,
        "--secrets",
        join(dir, ".env.local"),
        "--store",
        join(dir, "institution.db"),
      ],
      {
        cwd: repoRoot(),
        env: cleanEnv,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    children[id] = child;
    outputs[id] = "";
    child.stdout?.on("data", (chunk) => {
      outputs[id] += String(chunk).slice(0, 1024);
    });
    child.stderr?.on("data", (chunk) => {
      outputs[id] += String(chunk).slice(0, 2048);
    });
  };
  const waitForInstitution = async (id: InstitutionId) => {
    for (let n = 0; n < 300; n++) {
      if (children[id].exitCode !== null) throw new Error(`isolated ${id} startup failed: ${outputs[id]}`);
      try {
        if ((await fetch(`${new URL(endpoints[id]).origin}/health`, { signal: AbortSignal.timeout(500) })).ok) return;
      } catch {
        /* starting */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`isolated ${id} did not start`);
  };
  for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const) spawnInstitution(id);
  const cleanEnv = Object.fromEntries(
    ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE"].flatMap((name) =>
      process.env[name] ? [[name, process.env[name] as string]] : [],
    ),
  );
  let signerOutput = "";
  const spawnSigner = () => {
    const child = spawn(
      process.execPath,
      [
        ...nodeArgs,
        "--import",
        "tsx",
        "scripts/signer-serve.ts",
        "--secrets",
        profiles.payerSigner.secrets,
        "--store",
        profiles.payerSigner.store,
        "--port",
        new URL(signerEndpoint).port,
      ],
      { cwd: repoRoot(), env: cleanEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    child.stdout?.on("data", (chunk) => {
      signerOutput += String(chunk).slice(0, 1024);
    });
    child.stderr?.on("data", (chunk) => {
      signerOutput += String(chunk).slice(0, 2048);
    });
    return child;
  };
  let signerChild = spawnSigner();
  const waitForSigner = async () => {
    for (let n = 0, ready = false; !ready; n++) {
      if (signerChild.exitCode !== null) throw new Error(`isolated payer signer startup failed: ${signerOutput}`);
      if (n >= 300) throw new Error("isolated payer signer did not start");
      try {
        ready = (await fetch(new URL("/health", signerEndpoint), { signal: AbortSignal.timeout(500) })).ok;
      } catch {
        /* starting */
      }
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  // Vendor signing process (F7): holds the registered vendor agents' keys; the coordinator holds none.
  let vendorOutput = "";
  const spawnVendor = () => {
    const child = spawn(
      process.execPath,
      [
        ...nodeArgs,
        "--import",
        "tsx",
        "scripts/vendor-serve.ts",
        "--secrets",
        profiles.vendorSigner.secrets,
        "--store",
        profiles.vendorSigner.store,
        "--port",
        new URL(vendorEndpoint).port,
      ],
      { cwd: repoRoot(), env: cleanEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    child.stdout?.on("data", (chunk) => {
      vendorOutput += String(chunk).slice(0, 1024);
    });
    child.stderr?.on("data", (chunk) => {
      vendorOutput += String(chunk).slice(0, 2048);
    });
    return child;
  };
  let vendorChild = spawnVendor();
  const waitForVendor = async () => {
    for (let n = 0, ready = false; !ready; n++) {
      if (vendorChild.exitCode !== null) throw new Error(`isolated vendor signer startup failed: ${vendorOutput}`);
      if (n >= 300) throw new Error("isolated vendor signer did not start");
      try {
        ready = (await fetch(new URL("/health", vendorEndpoint), { signal: AbortSignal.timeout(500) })).ok;
      } catch {
        /* starting */
      }
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  let ownerTimer: NodeJS.Timeout | undefined;
  const ownerApproved: string[] = [];
  const stopAll = async () => {
    if (ownerTimer) clearInterval(ownerTimer);
    await Promise.all([...Object.values(children), signerChild, vendorChild].map(stopProcess));
    await stopProcess(anvil.proc);
  };
  try {
    await waitForSigner();
    if ((signerOptions.ownerApproval ?? "approve") === "approve") {
      let busy = false;
      ownerTimer = setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
          const pending = (await (await fetch(new URL("/pending", signerEndpoint))).json()) as PendingApproval[];
          for (const p of pending) {
            if (ownerApproved.includes(p.signingDigest)) continue;
            const approval = {
              signingDigest: p.signingDigest,
              preparationHash: p.preparationHash,
              recordId: p.recordId,
              payer: p.payer,
              to: p.to,
              value: p.value,
              expiresAt: String(Math.floor(Date.now() / 1000) + 300),
            };
            const signature = await signOwnerApproval(ownerApprover, approval, {
              settlementChainId: p.chainId,
              token: p.token,
            });
            const r = await fetch(new URL("/approvals", signerEndpoint), {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ approval, signature }),
            });
            if (r.ok) ownerApproved.push(p.signingDigest);
          }
        } catch {
          /* signer restarting or stopped */
        } finally {
          busy = false;
        }
      }, 100);
    }
    for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const) await waitForInstitution(id);
    await waitForVendor();
    const profile = loadCoordinatorProfile({ descriptor: descriptorFile, secrets: profiles.coordinator });
    const node = await startNode({
      env: profile.env,
      keys: profile.keys,
      deployment,
      port: coordinatorPort,
      host: "127.0.0.1",
      store: new Store(":memory:"),
      ledgerRpcUrl: anvil.url,
      hsp: {
        mode: "mock",
        options: { progression: { verifiedMs: 40, processingMs: 80, includedMs: 120, safeMs: 250 } },
      },
      settlement: { chainId: ANVIL_ID, rpcUrl: anvil.url },
      approvalMode: "auto",
      pollMs: 100,
      publicAddresses: profile.publicAddresses,
      isolatedInstitutions: profile.remote,
      isolatedVendorSigner: profile.vendorSigner,
      ...(profile.payerSigner ? { isolatedPayerSigner: profile.payerSigner } : {}),
      ...(profile.presignedMandate ? { presignedMandate: profile.presignedMandate } : {}),
    });
    // Vendor operator (harness standing in for each vendor's own tooling): catalogue changes reach the vendor desk
    // only with the operator credential from the vendor signer's own profile, never through the coordinator.
    const vendorOperator = new VendorOperatorClient(
      vendorEndpoint,
      parseEnv(readFileSync(profiles.vendorSigner.secrets, "utf8")).OPERATOR_TOKEN as string,
    );
    for (const [id, vendor] of Object.entries(node.services.vendors))
      if (vendor) {
        vendor.catalogSync = (offers) => vendorOperator.setCatalog(id, offers);
        vendor.compromiseSync = (payerFlowId) => vendorOperator.markCompromised(id, payerFlowId);
        vendor.renegeSync = (on) => vendorOperator.setReneges(id, on);
      }
    // Institution operator clients: each reads ONLY its own institution's profile (never the coordinator's).
    const operators = Object.fromEntries(
      (["HANGANG-KR", "HARBOUR-HK"] as const).map((id) => [
        id,
        loadInstitutionOperator({
          institution: id,
          secrets: profiles.workers[id].secrets,
          descriptor: descriptorFile,
        }).client,
      ]),
    ) as Record<InstitutionId, ReturnType<typeof loadInstitutionOperator>["client"]>;
    return {
      ...node,
      operators,
      descriptor,
      descriptorFile,
      dirs,
      endpoints,
      outputs,
      signerEndpoint,
      signerDir: join(root, "profiles", "PAYER-SIGNER"),
      signerOutput: () => signerOutput,
      vendorEndpoint,
      vendorDir: join(root, "profiles", "VENDOR-SIGNER"),
      vendorOutput: () => vendorOutput,
      vendorOperator,
      stopVendor: () => stopProcess(vendorChild),
      /** Restarts the vendor signer on the SAME credential file and durable store. */
      restartVendor: async () => {
        await stopProcess(vendorChild);
        vendorChild = spawnVendor();
        await waitForVendor();
      },
      ownerApprover,
      /**
       * Suspends the local chain (the anvil process), so every RPC call from every process hangs, and returns the
       * function that resumes it. Reproduces a stalled settlement/ledger RPC.
       */
      stallChain: () => {
        anvil.proc.kill("SIGSTOP");
        return () => {
          anvil.proc.kill("SIGCONT");
        };
      },
      /** Stands in for the principal's own device (F2 step-up signatures); never written to any profile. */
      principal: privateKeyToAccount(keys.evm.principalMirae),
      ownerApproverSecrets,
      ownerApproved,
      stopSigner: () => stopProcess(signerChild),
      /** Restarts the signer process on the SAME credential file and durable store. */
      restartSigner: async () => {
        await stopProcess(signerChild);
        signerChild = spawnSigner();
        await waitForSigner();
      },
      /** Suspends one institution process (every command to it hangs until the coordinator's timeout); returns resume. */
      stallInstitution: (id: InstitutionId) => {
        children[id].kill("SIGSTOP");
        return () => {
          children[id].kill("SIGCONT");
        };
      },
      stopInstitution: (id: InstitutionId) => stopProcess(children[id]),
      /** Restarts an institution worker on the SAME credential file and durable store. */
      restartInstitution: async (id: InstitutionId) => {
        await stopProcess(children[id]);
        spawnInstitution(id);
        await waitForInstitution(id);
      },
      stop: async () => {
        await node.close();
        node.rt.store.db.close();
        await stopAll();
      },
    };
  } catch (error) {
    await stopAll();
    throw error;
  }
}
