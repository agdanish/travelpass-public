// Captures real sandbox-node outputs (pnpm demo: anvil + mock HSP) for the in-browser demo engine (apps/web/src/demo).
// Usage: node scripts/demo-capture.mjs <out.json> [run,run,...]   (node at http://localhost:4000, sandbox mode, fresh DATA_DIR)
import { writeFileSync } from "node:fs";

const B = "http://localhost:4000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (p) => {
  const r = await fetch(B + p);
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`);
  return r.json();
};
const post = async (p, body) => {
  const r = await fetch(B + p, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${p} ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const TERMINAL = ["DONE", "REFUSED", "FAILED", "VOIDED", "CANCELLED", "DECLINED", "EXPIRED"];

async function drive(flowIds, decide) {
  const approvals = [];
  const seen = new Set();
  const t0 = Date.now();
  for (;;) {
    if (Date.now() - t0 > 240_000) throw new Error(`timeout ${flowIds}`);
    const pend = await get("/api/approvals?status=pending");
    for (const a of pend) {
      if (!flowIds.includes(a.flowId) || seen.has(a.id)) continue;
      seen.add(a.id);
      const action = decide(a);
      approvals.push({ ...a, decision: action });
      await sleep(400);
      await post(`/api/approvals/${a.id}/${action}`, {});
    }
    const details = await Promise.all(flowIds.map((id) => get(`/api/flows/${id}`)));
    if (details.every((d) => TERMINAL.includes(d.flow?.state ?? d.state))) return { details, approvals };
    await sleep(250);
  }
}

async function scenario(name, body, decide = () => "approve") {
  const r = body.objective ? await post("/api/flows/objective", body) : await post("/api/flows", body);
  let ids = [r.flowId ?? r.id].filter(Boolean);
  if (r.flowIds) ids = r.flowIds;
  if (body.scenario === "S5b") {
    // S5b launches four flows of one group; collect them from the flow list.
    await sleep(1500);
    const all = await get("/api/flows");
    ids = all.filter((f) => f.scenario === "S5b").map((f) => f.id);
  }
  const { details, approvals } = await drive(ids, decide);
  const bundles = {};
  for (const id of ids) {
    try {
      bundles[id] = await get(`/api/proof/bundles/${encodeURIComponent(id)}`);
    } catch {
      bundles[id] = null;
    }
  }
  console.log(
    name,
    ids
      .map(
        (id, i) =>
          `${id} ${details[i].flow?.state ?? details[i].state} ${details[i].flow?.reason ?? details[i].reason ?? ""}`,
      )
      .join(" | "),
  );
  return { name, request: body, flowIds: ids, details, approvals, bundles };
}

const out = {
  capturedAt: new Date().toISOString(),
  health: await get("/health"),
  worldBefore: await get("/api/world"),
  runs: [],
};
const only = (process.argv[3] ?? "").split(",").filter(Boolean);
const want = (n) => !only.length || only.includes(n);
if (want("PROCURE"))
  out.runs.push(
    await scenario("PROCURE", {
      objective:
        "We need the most complete and freshest Asia EV battery supply chain dataset: at least 90% supplier coverage and data no older than 30 days. Coverage and freshness matter more than price. Budget 1.00 USD.",
    }),
  );
if (want("S1")) out.runs.push(await scenario("S1", { scenario: "S1" }));
if (want("S1-declined")) out.runs.push(await scenario("S1-declined", { scenario: "S1" }, () => "decline"));
if (want("S1-declined-presubmit"))
  out.runs.push(
    await scenario("S1-declined-presubmit", { scenario: "S1" }, (a) =>
      a.kind === "pre-submit" ? "decline" : "approve",
    ),
  );
if (want("S2")) out.runs.push(await scenario("S2", { scenario: "S2" }));
if (want("S3")) out.runs.push(await scenario("S3", { scenario: "S3" }));
if (want("S1-receiving-veto")) {
  // Receiving-institution veto: HARBOUR-HK freezes its own agent (Kowloon), then S1 to Kowloon is refused; then unfreeze.
  const w = await get("/api/world");
  const kowloon = w.agents.find((a) => a.id === "kowloon");
  out.freeze = await post(`/api/institutions/${kowloon.institutionId}/agents/${kowloon.address}/status`, {
    status: "Frozen",
  });
  out.worldFrozen = await get("/api/world");
  out.runs.push(await scenario("S1-receiving-veto", { scenario: "S1" }));
  out.unfreeze = await post(`/api/institutions/${kowloon.institutionId}/agents/${kowloon.address}/status`, {
    status: "Active",
  });
}
out.worldAfter = await get("/api/world");
out.flows = await get("/api/flows");
out.records = await get("/api/records");
out.proof = await get("/api/proof");
out.regulatorLog = await get("/api/regulator/log");
try {
  out.regulatorOpen = await post("/api/regulator/open", { recordId: out.records[0]?.recordId });
} catch (e) {
  out.regulatorOpen = { error: String(e.message) };
}
out.regulatorLogAfter = await get("/api/regulator/log");
out.agentCards = {};
for (const a of out.worldAfter.agents) {
  try {
    out.agentCards[a.id] = await get(`/a2a/agents/${a.id}/.well-known/agent-card.json`);
  } catch {}
}
out.institutionCards = {};
for (const i of out.worldAfter.institutions) {
  try {
    out.institutionCards[i.id] = await get(`/a2a/institutions/${i.id}/.well-known/agent-card.json`);
  } catch {}
}
writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log("written", process.argv[2]);
