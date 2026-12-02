import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvVars, sandboxKeySet } from "@travelpass/config";
import { ensureAnvilDeployment, Store, startNode } from "@travelpass/node";
import { arg } from "./lib";
import { startAnvil } from "./lib/anvil";

/**
 * Repeatable LOCAL latency measurement of the external payment-intent integration (anvil + mock HSP, auto
 * approvals, fast mock progression). It measures this prototype's own overhead only: no live HSP, network,
 * human approval time or production hardware. Usage: pnpm exec tsx scripts/measure-integration.ts --runs 4 --out <file>
 */
// At most 2 payments per payee: a 3rd within 120 s is correctly refused as STRUCTURING and would skew the sample.
const runs = Math.min(Number(arg("runs") ?? 4), 4);
const freePort = async () => {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
};
const anvil = await startAnvil(await freePort());
const root = mkdtempSync(join(tmpdir(), "tp-measure-"));
writeFileSync(join(root, "pnpm-workspace.yaml"), "");
const keys = sandboxKeySet();
const deployment = await ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl: "http://localhost:4000", root });
const node = await startNode({
  env: parseEnvVars({ HSP_MODE: "mock", APPROVAL_MODE: "auto", LEDGER_NETWORK: "anvil" }),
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
const samples: { submitMs: number; decisionMs: number; decision: string }[] = [];
try {
  const vendors = [
    ["kowloon", "ev-battery-q4-2026", "dataset", "0.60"],
    ["busan", "busan-congestion-slice", "data-feed", "0.50"],
  ] as const;
  for (let i = 0; i < runs; i++) {
    const [vendor, sku, purpose, maxUsd] = vendors[i % vendors.length];
    const t0 = performance.now();
    const res = await fetch(`${node.baseUrl}/api/v1/payment-intents`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": `measure-${i}` },
      body: JSON.stringify({ vendor, sku, purpose, maxUsd, reference: `MEASURE-${i}` }),
    });
    const { intentId } = (await res.json()) as { intentId: string };
    const submitMs = performance.now() - t0;
    let decision = "pending";
    while (decision === "pending") {
      await new Promise((r) => setTimeout(r, 50));
      decision = (
        (await (await fetch(`${node.baseUrl}/api/v1/payment-intents/${intentId}`)).json()) as { decision: string }
      ).decision;
    }
    samples.push({ submitMs, decisionMs: performance.now() - t0, decision });
  }
} finally {
  await node.close();
  anvil.stop();
}
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return { min: Math.round(s[0]), p50: Math.round(s[Math.floor(s.length / 2)]), max: Math.round(s[s.length - 1]) };
};
const report = {
  measuredAt: new Date().toISOString(),
  scope:
    "Local anvil + mock HSP with auto approvals and accelerated mock settlement; prototype overhead only. Not a live HSP, network or production latency claim.",
  runs: samples.length,
  decisions: samples.map((s) => s.decision),
  submitMs: stats(samples.map((s) => s.submitMs)),
  submitToTerminalDecisionMs: stats(samples.map((s) => s.decisionMs)),
  integrationSurface: {
    endpoints: [
      "POST /api/v1/payment-intents",
      "GET /api/v1/payment-intents/:id",
      "GET /api/flows/:id/reconcile",
      "GET /api/proof/bundles/:id",
    ],
    clientLinesOfCode: "scripts/integration-client.ts (dependency-free fetch client)",
  },
};
console.log(JSON.stringify(report, null, 2));
const out = arg("out");
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
