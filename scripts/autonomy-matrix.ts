/**
 * pnpm autonomy:matrix [--only id,id] [--no-write] - runs one business request under varied conditions on the
 * isolated local topology (anvil + mock HSP; simulated payment rail; all entities fictional) and writes
 * docs/release/AUTONOMY_MATRIX.json and AUTONOMY_MATRIX.md from the executed flows.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_WEIGHTS, NEGOTIATION_STRATEGY, SUPPLIER_ENGINE } from "@travelpass/ai";
import { repoRoot } from "@travelpass/config";
import {
  BUSINESS_GOAL,
  BUSINESS_REQUEST,
  baseMarket,
  type MatrixRecord,
  runAutonomyMatrix,
} from "./lib/autonomy-matrix";

const args = process.argv.slice(2);
const onlyArg = args.indexOf("--only");
const only = onlyArg >= 0 ? (args[onlyArg + 1] ?? "").split(",").filter(Boolean) : undefined;
const write = !args.includes("--no-write") && !only;

const started = new Date();
const records = await runAutonomyMatrix({ ...(only ? { only } : {}), log: (s) => console.log(s) });
const passed = records.filter((r) => r.pass).length;
console.log(`\n${passed}/${records.length} cases match their expected outcome`);

if (write) {
  let commit = "unknown";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    /* not a git checkout */
  }
  const llmProvider = records.find((r) => r.agent)?.agent?.llmProvider ?? "none";
  const llmUsed = records.some((r) => r.agent?.wordingSource === "llm");
  const doc = {
    v: 1,
    generatedAt: started.toISOString(),
    gitCommit: commit,
    command: "pnpm autonomy:matrix",
    environment:
      "Local only: anvil (chain 31337), mock HSP (simulated payment rail), MockUSDC3009; isolated topology - coordinator process, two institution worker processes, separate payer-signer process with simulated owner-device approvals; sandbox auto-approver for the coordinator's human approvals.",
    notLive: "No public chain, live HSP, real wallet signature, deployment or purchase was involved.",
    decisionEngine: {
      supplierEvaluation: SUPPLIER_ENGINE,
      weights: DEFAULT_WEIGHTS,
      negotiation: NEGOTIATION_STRATEGY,
      llm: {
        provider: llmProvider,
        executed: llmUsed,
        note: llmUsed
          ? "An LLM reworded at least one rationale (wording only; decisions are deterministic)."
          : "No LLM was executed in this run; every rationale is the deterministic text.",
      },
    },
    businessRequest: { goal: BUSINESS_GOAL, ...BUSINESS_REQUEST },
    signedMandate: {
      maxPerPaymentUsd: "1.00",
      dailyBudgetUsd: "25.00",
      purposes: ["dataset", "data-feed"],
      jurisdictions: ["KR", "HK"],
    },
    baseMarket: baseMarket(),
    summary: { cases: records.length, matchingExpected: passed },
    cases: records,
  };
  const root = repoRoot();
  writeFileSync(join(root, "docs/release/AUTONOMY_MATRIX.json"), `${JSON.stringify(doc, null, 2)}\n`);
  writeFileSync(join(root, "docs/release/AUTONOMY_MATRIX.md"), markdown(doc, records));
  console.log("wrote docs/release/AUTONOMY_MATRIX.json and docs/release/AUTONOMY_MATRIX.md");
}
process.exit(passed === records.length ? 0 : 1);

function markdown(
  doc: { generatedAt: string; gitCommit: string; decisionEngine: { llm: { note: string } } },
  rs: MatrixRecord[],
) {
  const esc = (s: unknown) => String(s ?? "").replaceAll("|", "\\|");
  const agentCell = (r: MatrixRecord) => {
    const a = r.agent;
    if (!a) return "-";
    const pick = a.proposedOffer
      ? `${a.proposedOffer.split(":")[0]} @ ${a.agreedUsd ?? a.listUsd}`
      : "no eligible offer";
    const neg = a.negotiation.length
      ? ` (negotiation: ${a.negotiation.map((n) => `bid ${n.bidUsd} → ${n.reply}${n.usd ? ` ${n.usd}` : ""}`).join("; ")})`
      : "";
    return `${a.decisionSource === "fault-injection" ? "FAULT-INJECTED: " : ""}${pick}${neg}`;
  };
  const refusal = (r: MatrixRecord) => {
    const failed = r.deterministic.find((d) => d.outcome.startsWith("FAIL"));
    return failed
      ? `${failed.control}: ${failed.outcome}`
      : r.outcome.state === "DONE"
        ? "all pass"
        : (r.outcome.reason ?? "-");
  };
  const rows = rs
    .map(
      (r) =>
        `| ${esc(r.id)} | ${esc(r.condition)} | ${esc(agentCell(r))} | ${esc(refusal(r))} | ${esc(
          [
            `pre-clearance: ${r.institutions.preclearance}`,
            r.institutions.exactPaymentConsents.length
              ? `exact-payment consent: ${r.institutions.exactPaymentConsents.join(", ")}`
              : "",
            r.institutions.refusal?.by ? `stopped by: ${r.institutions.refusal.by}` : "",
            r.institutions.hskRecord.length ? `HSK: ${r.institutions.hskRecord.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("; "),
        )} | ${r.signatureIssued ? "yes" : "no"} | ${esc(
          r.settlement.verifiedOnChain
            ? `settled ${r.settlement.orderUsd} USD (${r.settlement.tokenTotalRaw} raw), on-chain verified`
            : "none",
        )} | ${esc(
          r.delivery.status === "delivered"
            ? `hash verified: ${r.delivery.independentlyVerified ? "yes" : "no"}; tampered copy rejected: ${r.delivery.tamperedCopyRejected ? "yes" : "no"}; proof ${r.proof?.ok ? "ok" : "FAIL"}`
            : "none",
        )} | ${r.outcome.state}${r.outcome.reason ? ` (${r.outcome.reason})` : ""} | ${r.pass ? "yes" : "NO"} |`,
    )
    .join("\n");
  const best = rs.find((r) => r.id === "best-value");
  const scoreRows = (best?.agent?.candidates ?? [])
    .map(
      (c) =>
        `| ${c.id} | ${c.usd} | ${c.priceScore ?? "-"} | ${c.qualityScore ?? "-"} | ${c.score ?? "-"} | ${esc(c.excludedBecause.join("; ") || "eligible")} |`,
    )
    .join("\n");
  return `# Autonomy matrix

Generated by \`pnpm autonomy:matrix\` at ${doc.generatedAt} (commit \`${doc.gitCommit}\`) from real local execution.
Machine-readable record: [AUTONOMY_MATRIX.json](./AUTONOMY_MATRIX.json).

**Scope: local only.** Anvil (chain 31337), the mock HSP (simulated payment rail) and MockUSDC3009 on the isolated
topology: coordinator, two institution worker processes with their own keys and policies, and a separate payer-signer
process (owner-device approvals simulated by the harness). The coordinator's human approvals use the sandbox
auto-approver. No public chain, live HSP payment, real wallet signature, deployment or purchase was involved. All
entities and market data are fictional.

## Method

Every case runs the **same business request** through the opt-in \`PROCURE\` flow:

> ${BUSINESS_GOAL}

Only the conditions change: vendor catalogues (price, declared quality, private negotiation floor), the HSK registry
(Shadow is deny-listed by the seeded regulator), the receiving institution's policy, the principal's mandate, and two
labelled fault injections that replace the agent's choice to show that deterministic controls still decide. The signed
mandate is unchanged: 1.00 USD per payment, 25.00 USD per day, dataset/data-feed, KR/HK.

The agent:

1. **Discovers** vendors from the HSK registry (institutions → registered agents → Agent Card URLs), fetches each
   Agent Card over A2A and checks that its TravelPass extension names the same address and registry.
2. **Requests quotes** over A2A and **evaluates** them with \`${SUPPLIER_ENGINE}\`: hard filters mirror the request
   and the signed mandate (category, purpose, jurisdiction, price ≤ min(budget, per-payment limit), minimum coverage,
   maximum age, registry active, card bound); eligible offers are scored price = 100 × cheapest / price, quality =
   0.7 × coverage + 0.3 × freshness (100 − days × 100/90), total = (${DEFAULT_WEIGHTS.price} × price + ${DEFAULT_WEIGHTS.quality} × quality) / 100.
3. **Negotiates** with \`${NEGOTIATION_STRATEGY}\`: opening bid 80% of list (cents, ≤ ceiling); a counter is accepted
   only if ≤ list and ≤ ceiling; at most two rounds; the vendor must create the HSP order at the agreed price.
4. Proposes **one exact purchase**. From here the unchanged TravelPass flow applies: budget ceiling, mandate policy
   (autonomous requests never request a step-up), registry/payee/HSP-order terms checks, Travel Rule + KYA exchange and
   co-signed HSK pre-clearance, verify-before-sign, authorization guard, exact-payment consent by both institution
   processes, the separate signer's own limits and owner approval, HSP finalize/submit, on-chain settlement
   verification, the receiving institution's countersigned HSK settlement anchor, A2A delivery and buyer-side
   integrity verification against the content hash committed in the order.

${doc.decisionEngine.llm.note}

## Results

| Case | Condition | Agent decision (advisory) | Deterministic controls | Institutions | Signature | Settlement | Delivery + proof | Final | Expected |
|---|---|---|---|---|---|---|---|---|---|
${rows}

### Scoring detail (best-value case)

| Offer | USD | Price score | Quality score | Total | Exclusion |
|---|---|---|---|---|---|
${scoreRows}

## Advisory vs deterministic

| Advisory (agent layer; may be wrong, cannot authorize) | Deterministic (decides; cannot be overridden by the agent) |
|---|---|
| Registry pre-screen, Agent Card binding check, offer filtering and scoring, choice of supplier, negotiation bids and acceptance, rationale text (optionally reworded by an LLM under the unvetted-claims guard) | Procurement budget ceiling, signed-mandate policy (no autonomous step-up), registry status/deny list at terms time, payee and HSP order amount equality, Travel Rule clearance, verify-before-sign, authorization guard (withdrawal), both institutions' exact-payment consent under their own policies, separate signer limits and owner approval, on-chain settlement verification, delivery integrity |

The fault-injection cases (\`fault-denylisted\`, \`fault-over-mandate\`) and \`vendor-reneges\` show the right-hand column
refusing a proposal the left-hand column got wrong, before the payer signs.

## Limitations

- Local simulation only (anvil + mock HSP); it is not live HSP or mainnet evidence.
- Each case runs on a fresh deployment. In a shared deployment, repeated rapid purchases from the same vendor are
  additionally refused by the originating institution's velocity (structuring) screening, which was observed when an
  earlier draft of this matrix reused one deployment; that control is not a row here.
- The isolated topology's separate payer signer only signs clearances naming two distinct institutions, so the agent's
  domestic alternative (Busan, same institution as the payer) settles only on the single-process sandbox; both rows
  are shown. The agent does not yet filter on that deployment property itself.
- Quality figures are vendor-declared fictional data; the agent does not verify them independently. Delivery
  verification proves integrity against the order-time commitment, not that the content is accurate.
- Discovery is limited to registered agents the coordinator can reach in its own A2A directory (the demo's in-process
  vendor agents). The registry's Agent Card URL match is recorded but endpoints are not taken from untrusted cards.
- The decision engine is a documented weighted score, not a learned model. ${doc.decisionEngine.llm.note}
- The coordinator's human approvals are answered by the sandbox auto-approver; owner-device approvals at the separate
  signer are simulated by the harness.
- \`PROCURE\` is programmatic only (no HTTP endpoint was added); fault injection is a labelled demo toggle that the
  HTTP API cannot set.
- Mandate withdrawal is enforced by the existing authorization guard after pre-clearance (the record is voided on HSK);
  it does not cancel signatures already issued.
`;
}
