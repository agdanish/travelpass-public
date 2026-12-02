/**
 * pnpm scenario S1|S2|S3|S4|S5|S5b|S6 - runs one scenario headless in the sandbox (anvil + mock HSP,
 * auto approvals) and prints the timeline. Sandbox only: simulated payment rail.
 */
import { parseEnvVars, resolveKeys } from "@travelpass/config";
import type { FlowEvent } from "@travelpass/core";
import { AGENTS, ensureAnvilDeployment, type FlowData, openRecord, Store, startNode } from "@travelpass/node";
import type { Hex } from "viem";
import { ensureAnvil } from "./sandbox";

const scenario = (process.argv[2] ?? "S1") as "S1" | "S2" | "S3" | "S4" | "S5" | "S5b" | "S6";
const rpcUrl = "http://127.0.0.1:8545";
const anvil = await ensureAnvil(rpcUrl);
const env = parseEnvVars({ ...process.env, HSP_MODE: "mock", LEDGER_NETWORK: "anvil", APPROVAL_MODE: "auto" });
const keys = resolveKeys(env, 31337);
const deployment = await ensureAnvilDeployment({ keys, rpcUrl, baseUrl: env.PUBLIC_BASE_URL });
const node = await startNode({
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
  approvalMode: "auto",
  pollMs: 500,
});
const { rt, services } = node;
const printed = new Set<string>();
rt.events.subscribe((e: FlowEvent) => {
  const key = `${e.flowId}:${e.seq}`;
  if (printed.has(key)) return;
  printed.add(key);
  const proof = e.proof?.txHash ? `  [${e.proof.kind} ${e.proof.txHash.slice(0, 12)}…]` : "";
  console.log(`${e.at.slice(11, 19)}  ${e.state.padEnd(24)} ${e.actor.padEnd(11)} ${e.title.en}${proof}`);
});

async function run(s: "S1" | "S2" | "S3" | "S5" | "S5b") {
  const r = services.runner.start(s);
  await services.runner.done(r.groupId ?? r.flowId);
  return r.flowIds.map((id) => rt.store.getFlow(id));
}

console.log(`TravelPass sandbox - scenario ${scenario} (simulated payment rail; all entities fictional)\n`);
if (scenario === "S4") {
  const kowloon = rt.address(AGENTS.kowloon.keyRole);
  const tx = await services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Frozen", "SUSPICIOUS_ACTIVITY");
  console.log(`Harbourline froze the Kowloon agent on HSK: ${tx.hash}\n`);
  const [f] = await run("S1");
  console.log(
    `\n→ ${f?.state} ${f?.reason ?? ""} · time-to-stop ${((((f?.data ?? {}) as FlowData).timeToStopMs ?? 0) / 1000).toFixed(1)} s\n`,
  );
  await services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Active", "");
  const [g] = await run("S1");
  console.log(`\n→ after unfreeze: ${g?.state}`);
} else if (scenario === "S6") {
  const [f] = await run("S1");
  const view = await openRecord(
    rt,
    services.nodes,
    ((f?.data ?? {}) as FlowData).recordId as Hex,
    "Demo Supervisory Authority (fictional)",
  );
  console.log("\nRegulator view:");
  for (const c of view.checks) console.log(`  ${c.ok ? "✓" : "✗"} ${c.label}`);
  console.log(`  originator: ${JSON.stringify((view.originator as { person: unknown }).person)}`);
} else {
  const flows = await run(scenario);
  console.log(`\n→ ${flows.map((f) => `${f?.state}${f?.reason ? ` (${f.reason})` : ""}`).join(" · ")}`);
}
await node.close();
anvil?.kill("SIGTERM");
process.exit(0);
