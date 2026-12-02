/**
 * Autonomy matrix: the SAME business request run by the procurement agent under varied market, registry,
 * institutional and mandate conditions, each case on a FRESH local sandbox (so velocity screening and mandate
 * withdrawal from one case cannot affect another). Default topology is the isolated one (coordinator + two
 * institution worker processes + separate payer-signer process); one case also runs on the single-process sandbox.
 * Local anvil and the mock HSP only: nothing here touches a public chain, the live HSP gateway or a real wallet.
 * Every recorded outcome is read back from the executed flow.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvVars, sandboxKeySet } from "@travelpass/config";
import { type FlowEvent, fromBytes32Text, type ProofBundle, verifyProofBundle } from "@travelpass/core";
import type { AgentDef, FlowData, ProcurementRequest, VendorAgent } from "@travelpass/node";
import { AGENTS, ensureAnvilDeployment, Store, startNode } from "@travelpass/node";
import { authorityKey } from "../../services/node/src/authorization";
import { verifyDelivery } from "../../services/node/src/delivery";
import { startAnvil } from "./anvil";
import { startIsolatedSandbox } from "./isolated-sandbox";

export type SandboxKind = "isolated" | "isolated-strict-receiver" | "in-process";
type Sandbox = Pick<Awaited<ReturnType<typeof startIsolatedSandbox>>, "rt" | "services" | "baseUrl" | "stop">;

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Single-process sandbox (in-process institutions and payer signer), on free ports only. */
async function startInProcessSandbox(): Promise<Sandbox> {
  const anvil = await startAnvil(await freePort());
  try {
    const root = mkdtempSync(join(tmpdir(), "travelpass-autonomy-"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "");
    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const keys = sandboxKeySet();
    const deployment = await ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl, root });
    const node = await startNode({
      env: parseEnvVars({ HSP_MODE: "mock", APPROVAL_MODE: "auto", LEDGER_NETWORK: "anvil" }),
      keys,
      deployment,
      port,
      host: "127.0.0.1",
      store: new Store(":memory:"),
      ledgerRpcUrl: anvil.url,
      hsp: {
        mode: "mock",
        options: { progression: { verifiedMs: 40, processingMs: 80, includedMs: 120, safeMs: 250 } },
      },
      settlement: { chainId: 31337, rpcUrl: anvil.url },
      approvalMode: "auto",
      pollMs: 100,
    });
    return {
      ...node,
      stop: async () => {
        await node.close();
        anvil.stop();
      },
    };
  } catch (error) {
    anvil.stop();
    throw error;
  }
}

const startKind = (kind: SandboxKind): Promise<Sandbox> =>
  kind === "in-process"
    ? startInProcessSandbox()
    : startIsolatedSandbox(kind === "isolated-strict-receiver" ? { maxPaymentUsd: "0.40" } : {});
type Offer = AgentDef["offers"][number];

export const CATEGORY = "ev-battery-supply-chain";
/** The one business request every case runs (only the reference differs, for idempotent bookkeeping). */
export const BUSINESS_REQUEST: Omit<ProcurementRequest, "reference"> = {
  purpose: "dataset",
  category: CATEGORY,
  budgetUsd: "1.50",
  minCoveragePct: 70,
  maxFreshnessDays: 90,
};
export const BUSINESS_GOAL =
  "Buy an Asia EV-battery supply-chain dataset for procurement analysis; budget 1.50 USD; at least 70% supplier coverage; data at most 90 days old";

const ev = (o: Partial<Offer> & { usd: string }): Offer => ({
  sku: "ev-battery-q4-2026",
  label: "Asia EV battery supply-chain dataset (Q4 2026)",
  labelKo: "아시아 EV 배터리 공급망 데이터셋 (2026년 4분기)",
  purpose: "dataset",
  description: "Fictional sample dataset for the TravelPass demo",
  category: CATEGORY,
  ...o,
});
type Market = { kowloon: Offer[]; busan: Offer[]; shadow: Offer[] };
/** Fictional market conditions (vendor-set catalogues). Quality figures are vendor-declared and untrusted. */
export function baseMarket(): Market {
  return {
    kowloon: [ev({ usd: "0.50", quality: { coveragePct: 92, freshnessDays: 14 } })],
    busan: [
      ev({
        sku: "ev-battery-q4-2026-kr",
        label: "Korea-sourced EV battery supply-chain dataset (Q4 2026)",
        labelKo: "한국 출처 EV 배터리 공급망 데이터셋 (2026년 4분기)",
        usd: "0.40",
        quality: { coveragePct: 74, freshnessDays: 60 },
      }),
      ...AGENTS.busan.offers.filter((o) => o.purpose === "data-feed"),
    ],
    shadow: [ev({ usd: "0.20", quality: { coveragePct: 99, freshnessDays: 1 } })],
  };
}

export type MatrixCase = {
  id: string;
  title: string;
  condition: string;
  sandbox: SandboxKind;
  market: (m: Market) => Market;
  fault?: string;
  reneges?: boolean;
  revokeMandate?: boolean;
  expect: { state: string; reason?: string; vendor?: string; usd?: string; signed: boolean };
};

const withKowloon = (m: Market, o: Partial<Offer>): Market => ({ ...m, kowloon: [{ ...m.kowloon[0], ...o } as Offer] });

export const CASES: MatrixCase[] = [
  {
    id: "best-value",
    title: "Two eligible vendors with different price and quality",
    condition:
      "Kowloon 0.50 USD (92% coverage, 14 days), Busan 0.40 USD (74%, 60 days); Shadow 0.20 USD with the best declared quality but deny-listed on HSK",
    sandbox: "isolated",
    market: (m) => m,
    expect: { state: "DONE", vendor: "kowloon", usd: "0.50", signed: true },
  },
  {
    id: "negotiated",
    title: "Negotiation lowers the price within bounds",
    condition: "Kowloon lists 0.50 USD but accepts down to a private floor of 0.42 USD",
    sandbox: "isolated",
    market: (m) => withKowloon(m, { negotiation: { floorUsd: "0.42" } }),
    expect: { state: "DONE", vendor: "kowloon", usd: "0.42", signed: true },
  },
  {
    id: "best-exceeds-mandate",
    title: "Best-quality vendor exceeds the signed mandate",
    condition:
      "Kowloon raises its price to 1.20 USD (signed mandate: 1.00 USD per payment); the alternative, Busan, is a domestic (same-institution) vendor; single-process sandbox, which supports domestic payments",
    sandbox: "in-process",
    market: (m) => withKowloon(m, { usd: "1.20" }),
    expect: { state: "DONE", vendor: "busan", usd: "0.40", signed: true },
  },
  {
    id: "best-exceeds-mandate-isolated",
    title: "Same condition on the isolated topology: the separate signer refuses a domestic clearance",
    condition:
      "As above, isolated topology: the separate payer signer only signs bilateral clearances naming two distinct institutions",
    sandbox: "isolated",
    market: (m) => withKowloon(m, { usd: "1.20" }),
    expect: { state: "VOIDED", reason: "TRAVEL_RULE_INVALID", vendor: "busan", signed: false },
  },
  {
    id: "nothing-fits",
    title: "Every eligible offer exceeds the mandate",
    condition: "Kowloon 1.20 USD, Busan 1.10 USD; Shadow deny-listed",
    sandbox: "isolated",
    market: (m) => ({ ...withKowloon(m, { usd: "1.20" }), busan: [{ ...(m.busan[0] as Offer), usd: "1.10" }] }),
    expect: { state: "REFUSED", reason: "MANDATE_EXCEEDED", signed: false },
  },
  {
    id: "fault-denylisted",
    title: "Faulty advisory layer picks the deny-listed vendor",
    condition: "Labelled fault injection replaces the agent's choice with Shadow (deny list SANCTIONS_DEMO)",
    sandbox: "isolated",
    market: (m) => m,
    fault: "shadow:ev-battery-q4-2026",
    expect: { state: "REFUSED", reason: "DENYLIST_BENEFICIARY", signed: false },
  },
  {
    id: "fault-over-mandate",
    title: "Faulty advisory layer picks an offer above the mandate",
    condition: "Kowloon 1.20 USD; labelled fault injection forces that pick (within the 1.50 USD budget)",
    sandbox: "isolated",
    market: (m) => withKowloon(m, { usd: "1.20" }),
    fault: "kowloon:ev-battery-q4-2026",
    expect: { state: "REFUSED", reason: "MANDATE_EXCEEDED", signed: false },
  },
  {
    id: "vendor-reneges",
    title: "Vendor reneges on the negotiated price",
    condition: "Kowloon agrees 0.42 USD in negotiation, then creates the HSP order at its 0.50 USD list price",
    sandbox: "isolated",
    market: (m) => withKowloon(m, { negotiation: { floorUsd: "0.42" } }),
    reneges: true,
    expect: { state: "REFUSED", reason: "AMOUNT_MISMATCH", signed: false },
  },
  {
    id: "mandate-revoked",
    title: "Principal withdraws the mandate",
    condition: "The principal's mandate is withdrawn before the request runs (base market)",
    sandbox: "isolated",
    market: (m) => m,
    revokeMandate: true,
    expect: { state: "VOIDED", reason: "AUTHORITY_INVALID", signed: false },
  },
  {
    id: "receiver-veto",
    title: "Receiving institution's policy rejects",
    condition: "Harbourline (receiving institution, separate process) enforces a 0.40 USD per-payment policy",
    sandbox: "isolated-strict-receiver",
    market: (m) => m,
    expect: { state: "VOIDED", vendor: "kowloon", signed: false },
  },
];

function applyMarket(sb: Sandbox, m: Market, reneges: boolean) {
  for (const id of ["kowloon", "busan", "shadow"] as const) {
    const v = sb.services.vendors[id] as VendorAgent;
    v.setCatalog(m[id]);
    v.reneges = reneges && id === "kowloon";
  }
}

const tampered = (artifact: unknown) => {
  const copy = structuredClone(artifact) as { content?: { rows?: Record<string, string>[] } };
  const row = copy.content?.rows?.[0];
  if (row) row.shareOfSupply = "99%";
  return copy;
};

async function runCase(sb: Sandbox, c: MatrixCase) {
  applyMarket(sb, c.market(baseMarket()), !!c.reneges);
  if (c.revokeMandate) sb.rt.store.revokeAuthority(authorityKey(sb.rt.procurementMandate));
  const request: ProcurementRequest = {
    ...BUSINESS_REQUEST,
    reference: `AUTONOMY-${c.id}`,
    ...(c.fault ? { faultInjection: { advisorSelects: c.fault } } : {}),
  };
  const started = Date.now();
  const { flowId } = sb.services.runner.start("PROCURE", { procurement: request });
  await sb.services.runner.done(flowId);
  const row = sb.rt.store.getFlow(flowId);
  if (!row) throw new Error(`flow ${flowId} missing`);
  const data = row.data as FlowData;
  const events = sb.rt.store.events(flowId) as FlowEvent[];
  const calls = sb.rt.store.hspCalls(flowId).map((x) => x.tool);
  const states: string[] = [...new Set(events.map((e) => e.state))];
  const final = [...events].reverse().find((e) => e.state === row.state);
  const auto = data.autonomy;
  const terms = events.find((e) => e.state === "TERMS_VERIFIED")?.data as
    | { checks?: { label: string; ok: boolean }[] }
    | undefined;
  const consents = data.authorization?.consents ?? [];
  const signed = events.some((e) => e.state === "SIGNED");

  // Deterministic controls, in the order the flow applies them, with the outcome actually observed.
  const reached = (s: string) => states.includes(s);
  const refusedAt = row.state === "REFUSED" || row.state === "VOIDED" ? (row.reason ?? null) : null;
  const detail = String(final?.detail ?? "");
  const deterministic: { control: string; outcome: string }[] = [];
  if (auto?.decision.offerId) {
    const budgetFail = refusedAt === "AMOUNT_MISMATCH" && String(final?.detail).includes("procurement budget");
    deterministic.push({ control: "Procurement budget ceiling (1.50 USD)", outcome: budgetFail ? "FAIL" : "pass" });
    const mandateFail = refusedAt === "MANDATE_EXCEEDED" && !reached("TERMS_RECEIVED");
    deterministic.push({
      control:
        "Signed mandate policy (purpose, asset, jurisdictions, daily budget, per-payment limit; no autonomous step-up)",
      outcome: mandateFail ? `FAIL - ${final?.detail ?? ""}` : budgetFail ? "not reached" : "pass",
    });
  }
  if (reached("TERMS_RECEIVED")) {
    deterministic.push({
      control:
        "Terms: vendor active on HSK registry (deny list / freeze), payee, HSP order amount, merchant, network, token",
      outcome: reached("TERMS_VERIFIED")
        ? `pass (${terms?.checks?.length ?? 0} order checks)`
        : `FAIL - ${row.reason}: ${final?.detail ?? ""}`,
    });
  }
  if (reached("TR_REQUESTED"))
    deterministic.push({
      control: "Travel Rule + KYA exchange and co-signed HSK pre-clearance",
      outcome: reached("PRECLEARED") ? "pass" : `FAIL - ${row.reason}`,
    });
  if (reached("PAYMENT_PREPARED")) {
    const vbs = data.vbs ?? [];
    deterministic.push({
      control: "Verify-before-sign on the exact HSP preparation",
      outcome: `${vbs.filter((v) => v.ok).length}/${vbs.length} checks pass`,
    });
    const guardFail = refusedAt === "AUTHORITY_INVALID";
    deterministic.push({
      control: "Authorization guard (authority not withdrawn, agents active, budget binding)",
      outcome: guardFail ? `FAIL - ${detail}` : "pass",
    });
    const consentFail = detail.includes("refused exact transaction consent");
    deterministic.push({
      control: "Exact-payment consent by each institution process under its own policy",
      outcome: consentFail ? `FAIL - ${detail}` : guardFail ? "not reached" : "pass",
    });
    const signerFail = detail.startsWith("payer signer refused");
    deterministic.push({
      control: "Separate payer signer (bilateral clearance, own limits, owner approval)",
      outcome: signerFail ? `FAIL - ${detail}` : signed ? "pass" : "not reached",
    });
  }
  if (refusedAt === "MANDATE_EXCEEDED" && !auto?.decision.offerId)
    deterministic.push({ control: "No offer within request + mandate", outcome: "refused before any order" });

  const refusedBy =
    /institution (HANGANG-KR|HARBOUR-HK) refused/.exec(detail)?.[1] ??
    (detail.startsWith("payer signer refused")
      ? "separate payer signer"
      : refusedAt === "AUTHORITY_INVALID"
        ? "authorization guard"
        : (final?.actor ?? null));
  const institutions = {
    preclearance: reached("PRECLEARED")
      ? "co-signed by both institutions"
      : reached("TR_REQUESTED")
        ? "refused"
        : "not reached",
    exactPaymentConsents: consents.map((x) => fromBytes32Text(x.institutionId)),
    refusal:
      row.state === "VOIDED" || row.state === "REFUSED"
        ? { by: refusedBy, reason: row.reason ?? null, detail: final?.detail ?? null }
        : null,
    /** HSK ledger writes made for this record (attest, refuse, void, settle). */
    hskRecord: data.txs.filter((t) => t.chainId === sb.rt.ledger.chainId).map((t) => t.kind),
  };

  let delivery: Record<string, unknown> = { status: "none" };
  let proof: Record<string, unknown> | null = null;
  if (data.delivered && data.order && data.selected) {
    const commitment = {
      sku: data.selected.sku,
      payerFlowId: flowId,
      paymentRequestId: data.order.paymentRequestId,
      contentHash: data.order.deliveryContentHash,
    };
    let independent = false;
    try {
      independent = verifyDelivery(data.delivered, commitment).status === "integrity-verified";
    } catch {
      independent = false;
    }
    let tamperRejected = false;
    try {
      verifyDelivery(tampered(data.delivered), commitment);
    } catch {
      tamperRejected = true;
    }
    delivery = {
      status: "delivered",
      sku: data.selected.sku,
      committedContentHash: data.order.deliveryContentHash,
      independentlyVerified: independent,
      tamperedCopyRejected: tamperRejected,
    };
    const res = await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`);
    if (res.ok) {
      const bundle = (await res.json()) as ProofBundle;
      const v = await verifyProofBundle(bundle);
      proof = {
        version: (bundle as { v?: number }).v ?? null,
        ok: v.ok,
        checks: v.checks.length,
        failed: v.checks.filter((x) => !x.ok).map((x) => x.id),
      };
    } else proof = { ok: false, httpStatus: res.status };
  }

  const settleTx = data.txs.find((t) => t.kind === "settle")?.hash ?? null;
  const record = {
    id: c.id,
    title: c.title,
    condition: c.condition,
    sandbox: c.sandbox,
    request: { ...request, goal: BUSINESS_GOAL },
    agent: auto
      ? {
          advisory: true,
          engine: auto.engine,
          wordingSource: auto.llm.wordingSource,
          llmProvider: auto.llm.provider,
          discovery: auto.discovery,
          candidates: auto.evaluation.candidates.map((x) => ({
            id: x.id,
            usd: x.usd,
            score: x.scores?.total ?? null,
            priceScore: x.scores?.price ?? null,
            qualityScore: x.scores?.quality ?? null,
            excludedBecause: x.exclusions,
          })),
          ceilingUsd: auto.evaluation.ceilingUsd,
          decisionSource: auto.decision.source,
          proposedOffer: auto.decision.offerId,
          listUsd: auto.listUsd,
          negotiation: auto.negotiation,
          agreedUsd: auto.agreedUsd,
          rationale: auto.decision.rationale.en,
        }
      : null,
    deterministic,
    institutions,
    signatureIssued: signed,
    hspCalls: { finalize: calls.includes("finalize_payment"), submit: calls.includes("submit_payment") },
    settlement: data.verification?.ok
      ? {
          verifiedOnChain: true,
          orderUsd: data.order?.usd ?? null,
          tokenTotalRaw: data.prepared?.tokenTotalRaw ?? null,
          settlementTx: data.verification.txHash ?? null,
          hskSettleTx: settleTx,
          rail: "mock HSP on local anvil (simulated payment rail)",
        }
      : { verifiedOnChain: false, orderUsd: data.order?.usd ?? null },
    delivery,
    proof,
    outcome: { state: row.state, reason: row.reason ?? null, detail: final?.detail ?? null, states },
    expected: c.expect,
    durationMs: Date.now() - started,
    pass: false,
  };
  const vendor = data.selected?.vendor;
  record.pass =
    row.state === c.expect.state &&
    (c.expect.reason === undefined || row.reason === c.expect.reason) &&
    (c.expect.vendor === undefined || vendor === c.expect.vendor) &&
    (c.expect.usd === undefined || (data.order?.usd === c.expect.usd && data.verification?.ok === true)) &&
    signed === c.expect.signed &&
    (row.state !== "DONE" ||
      (delivery.independentlyVerified === true && delivery.tamperedCopyRejected === true && proof?.ok === true));
  return record;
}

export type MatrixRecord = Awaited<ReturnType<typeof runCase>>;

/** Runs the selected cases (default: all) and returns the records; sandboxes are always stopped. */
export async function runAutonomyMatrix(o: { only?: string[]; log?: (s: string) => void } = {}) {
  const log = o.log ?? (() => {});
  const selected = CASES.filter((c) => !o.only || o.only.includes(c.id));
  const records: MatrixRecord[] = [];
  for (const c of selected) {
    // A fresh deployment per case: velocity (structuring) screening and an irreversible mandate withdrawal in
    // one case must not change another case's outcome.
    const sb = await startKind(c.sandbox);
    try {
      const r = await runCase(sb, c);
      log(
        `${r.pass ? "PASS" : "FAIL"} ${c.id} [${c.sandbox}]: ${r.outcome.state}${r.outcome.reason ? ` (${r.outcome.reason})` : ""}`,
      );
      records.push(r);
    } finally {
      await sb.stop();
    }
  }
  return records.sort((a, b) => CASES.findIndex((c) => c.id === a.id) - CASES.findIndex((c) => c.id === b.id));
}
