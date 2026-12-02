/**
 * pnpm live:run <S1|S2|S3|S4|S5|S5b|S6 ...|all> - runs TravelPass scenarios LIVE from the allowlisted server:
 * HSP QA via MCP, ledger on HSK testnet (chain 133), settlement on Ethereum Sepolia (Circle USDC).
 * Every approval (before signing, before submitting, step-up) is shown here and needs a typed "yes" from the
 * human: recipient, payer, raw amount and every check. The agent never answers these prompts, and an approval
 * with a red check cannot be approved. The node listens on 127.0.0.1 only (nothing is exposed).
 * Afterwards the proof snapshot is exported; review and explicitly name files before `pnpm proof:push --reviewed ...`.
 * `--sandbox` = rehearsal on anvil with the mock HSP (same prompts, simulated payment rail, nothing exported).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  chainInfo,
  fromRoot,
  ledgerChainId,
  loadEnv,
  parseEnvVars,
  requireDeployment,
  resolveKeys,
} from "@travelpass/config";
import type { FlowEvent } from "@travelpass/core";
import { AGENTS, ensureAnvilDeployment, type FlowData, openRecord, Store, startNode } from "@travelpass/node";
import type { Hex } from "viem";
import { exportProofBundle } from "../services/node/src/proof-bundle";
import { verifyProofOnchain } from "../services/node/src/proof-verifier";
import { confirmYes, info, ok, warn } from "./lib";
import { ensureAnvil } from "./sandbox";

const ALL = ["S1", "S2", "S3", "S4", "S5", "S5b", "S6"] as const;
type Name = (typeof ALL)[number];
const argv = process.argv.slice(2);
const sandbox = argv.includes("--sandbox");
const asked = argv.filter((a) => !a.startsWith("--"));
const list: Name[] = asked.includes("all") ? [...ALL] : (asked as Name[]);
if (list.length === 0 || list.some((n) => !ALL.includes(n))) {
  warn(`usage: pnpm live:run <${ALL.join("|")}|all> [more scenarios] [--sandbox]`);
  process.exit(1);
}
if (!process.stdin.isTTY) {
  warn("live:run needs a human at an interactive terminal.");
  process.exit(1);
}

let anvil = null as ChildProcess | null;

async function bootSandbox() {
  const rpcUrl = "http://127.0.0.1:8545";
  anvil = await ensureAnvil(rpcUrl);
  const env = parseEnvVars({ ...process.env, HSP_MODE: "mock", LEDGER_NETWORK: "anvil", APPROVAL_MODE: "interactive" });
  const keys = resolveKeys(env, 31337);
  const deployment = await ensureAnvilDeployment({ keys, rpcUrl, baseUrl: env.PUBLIC_BASE_URL });
  return startNode({
    env,
    keys,
    deployment,
    port: 0,
    host: "127.0.0.1",
    store: new Store(":memory:"),
    ledgerRpcUrl: rpcUrl,
    hsp: {
      mode: "mock",
      options: { progression: { verifiedMs: 300, processingMs: 600, includedMs: 900, safeMs: 1_500 } },
    },
    settlement: { chainId: 31337, rpcUrl },
    approvalMode: "interactive",
    pollMs: 500,
  });
}

async function bootLive() {
  process.env.HSP_MODE = "mcp";
  process.env.LEDGER_NETWORK = "hsk-testnet";
  process.env.APPROVAL_MODE = "interactive";
  const env = loadEnv();
  if (env.HSP_MODE !== "mcp" || env.LEDGER_NETWORK !== "hsk-testnet" || env.APPROVAL_MODE !== "interactive")
    throw new Error("live:run is testnet-only: HSP_MODE=mcp, LEDGER_NETWORK=hsk-testnet, APPROVAL_MODE=interactive");
  const chainId = ledgerChainId(env.LEDGER_NETWORK);
  const keys = resolveKeys(env, chainId);
  const deployment = requireDeployment(chainId);
  return startNode({
    env,
    keys,
    deployment,
    port: 0,
    host: "127.0.0.1",
    store: new Store(join(fromRoot(env.DATA_DIR), `travelpass-${chainId}.db`)),
    ledgerRpcUrl: env.LEDGER_RPC_URL ?? chainInfo(chainId).rpcUrl,
    hsp: { mode: "mcp", url: env.HSP_MCP_URL },
    settlement: {
      chainId: env.SETTLEMENT_CHAIN_ID ?? 11155111,
      ...(env.SETTLEMENT_RPC_URL ? { rpcUrl: env.SETTLEMENT_RPC_URL } : {}),
    },
    approvalMode: "interactive",
    // Legacy single-process live path: the coordinator holds the payer key. Prefer coordinator:serve + signer:serve.
    allowInProcessSigner: argv.includes("--in-process-signer"),
  });
}
if (!sandbox && !argv.includes("--in-process-signer")) {
  warn(
    "live:run signs in-process. Use the isolated topology (docs/release/TESTNET_REHEARSAL.md), or pass --in-process-signer to accept that the coordinator holds the payer key.",
  );
  process.exit(1);
}

const node = sandbox ? await bootSandbox() : await bootLive();
const { rt, services } = node;
const startedIso = new Date().toISOString();

process.on("SIGINT", () => {
  console.log(
    "\nStopped by you. A payment that was already submitted keeps going on its own; nothing is retried or replaced.",
  );
  anvil?.kill("SIGTERM");
  process.exit(130);
});

// ------------------------------------------------------------------ output (held back while a prompt is open)
const held: string[] = [];
let prompting = false;
const say = (s: string) => (prompting ? held.push(s) : console.log(s));

/** Drops anything typed before this moment, so a "yes" typed ahead can never approve a payment unseen. */
async function drainTypeAhead() {
  const stdin = process.stdin;
  if (!stdin.isTTY) return;
  stdin.setRawMode(true);
  stdin.resume();
  await new Promise((r) => setTimeout(r, 150));
  while (stdin.read() !== null) {
    /* discard */
  }
  stdin.setRawMode(false);
  stdin.pause();
}

// ------------------------------------------------------------------ human approvals at this terminal
const TITLE = {
  "pre-sign": "APPROVAL 1 - sign this payment authorization?",
  "pre-submit": "APPROVAL 2 - submit this payment?",
  "step-up": "STEP-UP - above the mandate limit. Approve this one payment?",
} as const;
const queue: string[] = [];
let pumping = false;

async function ask(id: string) {
  const a = rt.store.approvals().find((x) => x.id === id);
  if (a?.status !== "pending" || a.createdAt < startedIso) return;
  prompting = true;
  try {
    const s = a.shown;
    console.log(`\n${TITLE[a.kind]}   (flow ${a.flowId.slice(0, 8)})`);
    console.log(`  Recipient: ${s.payTo}`);
    console.log(`  Payer:     ${s.payer}`);
    console.log(`  Amount:    ${s.tokenAmountHuman} · ${s.tokenTotalRaw} raw units · ${s.usd} USD · ${s.network}`);
    console.log(`  Merchant:  ${s.merchantName}${s.quoteExpiresAt ? ` · quote expires ${s.quoteExpiresAt}` : ""}`);
    for (const c of s.checks) console.log(`  ${c.ok ? "✓" : "✗"} ${c.label}`);
    let decision: "approved" | "declined" = "declined";
    if (s.checks.some((c) => !c.ok)) warn("A check is red, so this cannot be approved. Declining.");
    else {
      await drainTypeAhead();
      if (await confirmYes("Check the recipient, payer and amount above. Approve?")) decision = "approved";
    }
    try {
      rt.approvals.decide(a.id, decision, "human (terminal)");
      console.log(decision === "approved" ? "✓ approved" : "✗ declined");
    } catch (e) {
      warn(`not applied: ${(e as Error).message}`);
    }
  } finally {
    prompting = false;
    for (const l of held.splice(0)) console.log(l);
  }
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) await ask(queue.shift() as string);
  } finally {
    pumping = false;
  }
}

const printed = new Set<string>();
rt.events.subscribe((e: FlowEvent) => {
  const key = `${e.flowId}:${e.seq}`;
  if (printed.has(key)) return;
  printed.add(key);
  const proof = e.proof?.txHash ? `  [${e.proof.kind} ${e.proof.txHash.slice(0, 12)}…]` : "";
  say(`${e.at.slice(11, 19)}  ${e.state.padEnd(24)} ${e.actor.padEnd(11)} ${e.title.en}${proof}`);
  const id = (e.data as { approvalId?: string } | undefined)?.approvalId;
  if (e.proof?.kind === "approval" && id) {
    queue.push(id);
    pump().catch((err) => warn(`approval prompt failed: ${(err as Error).message}`));
  }
});

// ------------------------------------------------------------------ scenarios (same logic as scripts/scenario.ts)
async function run(s: "S1" | "S2" | "S3" | "S5" | "S5b") {
  const r = services.runner.start(s);
  await services.runner.done(r.groupId ?? r.flowId);
  return r.flowIds.map((id) => rt.store.getFlow(id));
}
const outcome = (f: { state?: string; reason?: string | null } | null | undefined) =>
  `${f?.state}${f?.reason ? ` (${f.reason})` : ""}`;

async function runScenario(name: Name) {
  console.log(`\n══════ ${name} ══════`);
  if (name === "S4") {
    const kowloon = rt.address(AGENTS.kowloon.keyRole);
    const tx = await services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Frozen", "SUSPICIOUS_ACTIVITY");
    console.log(`Harbourline froze the Kowloon agent on HSK: ${tx.hash}`);
    const [f] = await run("S1");
    console.log(
      `→ ${outcome(f)} · time-to-stop ${((((f?.data ?? {}) as FlowData).timeToStopMs ?? 0) / 1000).toFixed(1)} s`,
    );
    await services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Active", "");
    const [g] = await run("S1");
    console.log(`→ after unfreeze: ${outcome(g)}`);
  } else if (name === "S6") {
    const [f] = await run("S1");
    console.log(`→ ${outcome(f)}`);
    const view = await openRecord(
      rt,
      services.nodes,
      ((f?.data ?? {}) as FlowData).recordId as Hex,
      "Demo Supervisory Authority (fictional)",
    );
    console.log("Regulator view:");
    for (const c of view.checks) console.log(`  ${c.ok ? "✓" : "✗"} ${c.label}`);
  } else {
    const flows = await run(name);
    console.log(`→ ${flows.map(outcome).join(" · ")}`);
  }
}

// ------------------------------------------------------------------ go
console.log(
  sandbox
    ? "TravelPass SANDBOX rehearsal (anvil + mock HSP; simulated payment rail; all entities fictional)"
    : "TravelPass LIVE run - HSP QA via MCP · ledger on HSK testnet (133) · settlement on Ethereum Sepolia (Circle USDC)",
);
console.log(`  Scenarios:  ${list.join(" ")}`);
console.log(`  Merchant:   ${rt.merchantName}`);
console.log(`  Payer:      ${rt.address(AGENTS.procurement.keyRole)} (Mirae procurement agent, fictional)`);
console.log(`  Ledger:     ${rt.ledger.deployment.ledger}`);
console.log("  You approve every payment here. Paying scenarios: S1 0.50 USD, S5 2.00 USD, S5b up to 4 x 0.30 USD.");
if (!(await confirmYes("Start?"))) {
  await node.close();
  anvil?.kill("SIGTERM");
  process.exit(1);
}
for (const n of list) await runScenario(n);

if (!sandbox) {
  const proofDir = fromRoot("apps", "web", "public", "proof-bundles");
  for (const flow of rt.store.listFlows(500).filter((f) => f.state === "DONE" && f.createdAt >= startedIso)) {
    try {
      const bundle = await exportProofBundle(rt, services.nodes, flow.id);
      const verified = await verifyProofOnchain(bundle, {
        principalSigner: rt.address("principalMirae"),
        ledger: {
          chainId: rt.ledger.chainId,
          registry: rt.ledger.deployment.registry as `0x${string}`,
          address: rt.ledger.deployment.ledger as `0x${string}`,
          pub: rt.ledger.pub,
        },
        settlement: { chainId: rt.settlement.chainId, pub: rt.settlement.pub, sources: rt.settlement.sources },
      });
      if (!verified.ok) throw new Error("Independent proof verification failed");
      mkdirSync(proofDir, { recursive: true });
      writeFileSync(join(proofDir, `${flow.id}.json`), `${JSON.stringify(bundle, null, 2)}\n`);
      ok(`sanitized v${bundle?.v} bundle: listed independent checks passed, full authority not verified: ${flow.id}`);
    } catch {
      warn(
        `proof bundle unavailable for ${flow.id}; preserve the flow for investigation, do not claim verified evidence`,
      );
    }
  }
  info("exporting the proof snapshot...");
  const code = await new Promise<number>((resolve) => {
    const p = spawn("pnpm", ["-s", "proof:export", "--url", node.baseUrl], { stdio: "inherit" });
    p.on("error", () => resolve(1));
    p.on("exit", (c) => resolve(c ?? 1));
  });
  if (code === 0)
    ok("proof snapshot written. Review exact files, then run pnpm proof:push --reviewed <explicit paths>");
  else warn("proof:export failed. Nothing is lost: the records are on-chain and in data/. Tell Claude.");
}
await node.close();
anvil?.kill("SIGTERM");
process.exit(0);
