import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Operation } from "./approval";
import { type Ctx, FIXED, type Net, type Outcome, type ReconcileResult, type StageDef, tail } from "./context";
import { endpoints, ensureServices, health, SERVICE_PATTERN, stopServices } from "./services";
import { ownerAddress } from "./stages-prepare";
import type { TxRef } from "./state";
import { atomicWrite } from "./state";
import { firstJson, sha256File } from "./util";

const TERMINAL = ["DONE", "REFUSED", "VOIDED", "FAILED"];
const ledgerNetwork = (net: Net) => (net === "testnet" ? "hsk-testnet" : "hsk-mainnet");
const ledgerChain = (net: Net) => (net === "testnet" ? FIXED.testnetChainId : FIXED.mainnetChainId);
const sfx = (net: Net) => (net === "testnet" ? "" : "-mainnet");

type Flow = {
  id: string;
  scenario: string;
  state: string;
  reason?: string | null;
  createdAt?: string;
  hspCalls?: unknown[];
  events?: { detail?: string | null; at?: string }[];
  data?: {
    txs?: { kind: string; hash: string; chainId: number }[];
    authorization?: { consents?: { expiresAt?: string }[] };
  };
};

/**
 * True only for a demonstrated expiry: reason EXPIRED; the owner-signature wait that outlived the quote
 * (APPROVAL_TIMEOUT); or a signer refusal CONSENT_INVALID where EVERY institutional consent had already expired when
 * the flow ended (consents live 600 s, and the signer re-verifies them at each poll, so a refusal after their expiry
 * is an expiry). A CONSENT_INVALID before the consents expired, or without consent data, is never treated as expiry.
 */
export function endedByExpiry(flow: {
  reason?: string | null;
  events?: { detail?: string | null; at?: string }[];
  data?: { authorization?: { consents?: { expiresAt?: string }[] } };
}): boolean {
  if (flow.reason === "EXPIRED") return true;
  const last = flow.events?.at(-1);
  const detail = last?.detail ?? "";
  if (
    /APPROVAL_TIMEOUT|quote expired|authorization expired|proven expired unused|interrupted before any signature/i.test(
      detail,
    )
  )
    return true;
  if (/CONSENT_INVALID/.test(detail)) {
    const expiries = (flow.data?.authorization?.consents ?? [])
      .map((c) => Number(c.expiresAt) * 1000)
      .filter(Number.isFinite);
    const at = Date.parse(last?.at ?? "");
    return expiries.length > 0 && Number.isFinite(at) && expiries.every((e) => e <= at + 5000);
  }
  return false;
}

/**
 * True when the flow was voided only because the payer signer could not complete a verification in time
 * (UNAVAILABLE: its RPC, audit or registry read failed or hung) and at least `settleMs` have passed since, so any
 * verification still running at the signer has finished. No payment happens in that case; the caller still requires
 * that no signature was issued and no settlement transaction exists before offering a replacement.
 */
export function endedBySignerUnavailable(
  flow: { events?: { detail?: string | null; at?: string }[] },
  nowMs: number,
  settleMs = 60_000,
): boolean {
  const last = flow.events?.at(-1);
  if (!/payer signer refused \(UNAVAILABLE\)/.test(last?.detail ?? "")) return false;
  const at = Date.parse(last?.at ?? "");
  return Number.isFinite(at) && nowMs - at >= settleMs;
}

/**
 * A flow voided with signer UNAVAILABLE may still have a verification running inside the signer. Waits (at most the
 * settle window, in short sleeps) until it is over, then re-reads the flow. Any other flow is returned unchanged.
 */
async function afterSignerSettles<F extends { id: string; events?: { detail?: string | null; at?: string }[] }>(
  ctx: Ctx,
  net: Net,
  flow: F,
  settleMs = 60_000,
): Promise<F> {
  let current = flow;
  for (let i = 0; i < 40; i++) {
    const last = current.events?.at(-1);
    if (!/payer signer refused \(UNAVAILABLE\)/.test(last?.detail ?? "")) return current;
    const at = Date.parse(last?.at ?? "");
    const left = at + settleMs - ctx.host.now().getTime();
    if (!Number.isFinite(at) || left <= 0) return current;
    await ctx.host.sleep(Math.min(left, 5000));
    current = (await api<F>(ctx, net, `/api/flows/${flow.id}`)) ?? current;
  }
  return current;
}

async function api<T>(ctx: Ctx, net: Net, path: string): Promise<T | null> {
  const r = await ctx.host.http(new URL(path, endpoints(ctx.p.world(net)).coordinator).toString());
  return r && r.status === 200 ? (r.body as T) : null;
}
async function signerApi<T>(ctx: Ctx, net: Net, path: string): Promise<T | null> {
  const r = await ctx.host.http(new URL(path, endpoints(ctx.p.world(net))["payer-signer"]).toString());
  return r && r.status === 200 ? (r.body as T) : null;
}
const flowsOf = async (ctx: Ctx, net: Net) => (await api<Flow[]>(ctx, net, "/api/flows")) ?? [];

/** Newest flow of a scenario created since `since` (ISO). */
async function newestFlow(ctx: Ctx, net: Net, scenario: string, since?: string) {
  const flows = (await flowsOf(ctx, net)).filter((f) => f.scenario === scenario);
  const recent = since ? flows.filter((f) => !f.createdAt || f.createdAt >= since) : flows;
  return recent[0] ?? null;
}

function objectiveFile(ctx: Ctx) {
  const f = join(ctx.p.stateDir, "objective.txt");
  mkdirSync(ctx.p.stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(f, `${AI_OBJECTIVE}\n`, { mode: 0o600 });
  return f;
}

/** True when a coordinator profile file configures a model (provider and model set). */
export function profileHasModel(file: string): boolean {
  try {
    const env = parseEnv(readFileSync(file, "utf8"));
    return !!env.LLM_PROVIDER && env.LLM_PROVIDER !== "none" && !!env.LLM_MODEL;
  } catch {
    return false;
  }
}

/** The coordinator profile has a model configured (the key itself is never read into the controller's output). */
export function coordinatorHasModel(ctx: Ctx, net: Net) {
  try {
    const env = parseEnv(readFileSync(coordinatorProfile(ctx, net), "utf8"));
    return !!env.LLM_PROVIDER && env.LLM_PROVIDER !== "none" && !!env.LLM_MODEL;
  } catch {
    return false;
  }
}

/** The mainnet payment is AI-driven only when the testnet AI-driven payment was model-driven and fully verified. */
export function aiMainnetMode(ctx: Ctx) {
  return (
    ctx.stage("ai-proof-testnet")?.status === "done" &&
    ctx.stage("ai-procure-testnet")?.outputs.modelDriven === true &&
    coordinatorHasModel(ctx, "mainnet")
  );
}

const coordinatorProfile = (ctx: Ctx, net: Net) => join(ctx.p.profiles(net), "coordinator", ".env.local");
const signerUrl = (ctx: Ctx, net: Net) => endpoints(ctx.p.world(net))["payer-signer"] as string;
const coordinatorUrl = (ctx: Ctx, net: Net) => endpoints(ctx.p.world(net)).coordinator as string;

async function payerUsdc(ctx: Ctx, net: Net) {
  const h = await signerApi<{ payer?: string; issuedSignatures?: number }>(ctx, net, "/health");
  if (!h?.payer) return null;
  try {
    const raw = await ctx.host.chain.erc20Balance(FIXED.settlementChainId, FIXED.sepoliaUsdc, h.payer);
    return { payer: h.payer, raw, issued: Number(h.issuedSignatures ?? 0) };
  } catch {
    return { payer: h.payer, raw: null as bigint | null, issued: Number(h.issuedSignatures ?? 0) };
  }
}

/**
 * True only when the settlement chain itself proves that every authorization the signer has issued is dead: the
 * signer's chain audit answers ok with no payer debit, and each issued authorization is NOT used on chain and chain
 * time is past its validBefore (so it can never execute). Anything else, including an unavailable audit, is false.
 */
export async function issuedAuthorizationsDead(ctx: Ctx, net: Net, issued: number): Promise<boolean> {
  const a = await signerApi<{
    ok?: boolean;
    matched?: unknown[];
    unexplained?: unknown[];
    outstanding?: { usedOnChain?: boolean; releasable?: boolean }[];
  }>(ctx, net, "/audit");
  if (!a || a.ok !== true || !Array.isArray(a.outstanding)) return false;
  if ((a.matched?.length ?? 1) !== 0 || (a.unexplained?.length ?? 1) !== 0) return false;
  return a.outstanding.length >= issued && a.outstanding.every((o) => o.usedOnChain === false && o.releasable === true);
}

/**
 * The persisted "services done" is a record, not a fact: the processes can be gone (session ended, VM restart, OOM).
 * A stage that needs the services checks their health first and starts the missing roles itself, instead of failing on
 * "payer signer unavailable" with nothing left to restart them (VM 2 Dec). Starting services moves no money.
 */
async function servicesReady(ctx: Ctx, net: Net): Promise<boolean> {
  if ((await health(ctx, ctx.p.world(net))).ok) return true;
  ctx.log("a service does not answer although its stage is done: starting the missing role(s)");
  return (await ensureServices(ctx, net)).ok;
}

export const readiness = (net: Net): StageDef => ({
  id: `readiness-${net}`,
  title: `Live readiness on ${net}: wallets, HSP mode, settlement network, payer test USDC`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "I (pre)" : "M6 (pre)",
  kind: "auto",
  readOnly: true,
  retries: 2,
  requires: [net === "testnet" ? "measure-idle-testnet" : "services-mainnet"],
  plan: `pnpm rehearsal:preflight --network ${ledgerNetwork(net)}; coordinator /health (mcp, interactive); payer USDC on Sepolia`,
  async run(ctx) {
    const h = await health(ctx, ctx.p.world(net));
    const coord = h.rows.coordinator?.facts ?? {};
    if (!h.ok)
      return {
        status: "failed",
        errorClass: "service-startup",
        message: "a service is not ready",
        next: "the services stage restarts it on resume",
        transient: true,
      };
    if (coord.hspMode !== "mcp" || coord.approvalMode !== "interactive")
      return {
        status: "failed",
        errorClass: "config",
        message: `coordinator is ${String(coord.hspMode)}/${String(coord.approvalMode)}; live mcp + interactive required`,
        next: "never switch to mock for the live workflow; regenerate the profiles",
      };
    // Institution wallets as the running institutions report them (the same keys sign on this network).
    const signerOf = (id: string) => String(h.rows[id]?.facts.signer ?? "");
    const wallets = [
      ["instHangang", signerOf("HANGANG-KR")],
      ["instHarbour", signerOf("HARBOUR-HK")],
    ].filter(([, a]) => /^0x[0-9a-fA-F]{40}$/.test(a as string));
    const r = await ctx.pnpm([
      "rehearsal:preflight",
      "--network",
      ledgerNetwork(net),
      ...wallets.flatMap(([role, a]) => ["--wallet", `${role}=${a}`]),
    ]);
    const report = firstJson(r.out) as {
      ready?: boolean;
      reasons?: string[];
      ledgerCountersignedSettlement?: boolean;
    } | null;
    const reasons = (report?.reasons ?? []).filter((x) => !x.startsWith("WALLET_UNKNOWN"));
    if (r.code === 1 || !report)
      return {
        status: "failed",
        errorClass: "transient-network",
        message: "rehearsal preflight unavailable",
        next: "retried automatically",
        transient: true,
        logTail: tail(r.out),
      };
    if (report.ledgerCountersignedSettlement === false)
      return {
        status: "failed",
        errorClass: "config",
        message: "the ledger lacks countersigned settlement",
        next: "tell the agent",
      };
    if (reasons.some((x) => x.startsWith("INSUFFICIENT_FUNDS")))
      return {
        status: "awaiting-owner",
        message: reasons.join("; "),
        next: `fund the named ${net} wallet (the agent never funds wallets); the controller re-checks by itself`,
        outputs: { reasons },
      };
    const usdc = await payerUsdc(ctx, net);
    if (!usdc)
      return {
        status: "failed",
        errorClass: "service-startup",
        message: "payer signer health unavailable",
        next: "retried",
        transient: true,
      };
    if (usdc.raw !== null && usdc.raw < FIXED.minPayerUsdcRaw)
      return {
        status: "awaiting-owner",
        message: `payer ${usdc.payer} holds ${usdc.raw} raw test USDC on Sepolia (${FIXED.minPayerUsdcRaw} needed)`,
        next: "top the payer up with Sepolia test USDC yourself; the controller re-checks by itself",
      };
    return {
      status: "done",
      outputs: {
        hspMode: coord.hspMode,
        approvalMode: coord.approvalMode,
        payer: usdc.payer,
        payerUsdcRaw: usdc.raw?.toString() ?? "unreadable",
        preflightReasons: report.reasons ?? [],
      },
    };
  },
});

/** Bounded loop that hands the terminal to the existing approval tools until the flow is terminal. */
/** The natural-language objective the AI-driven payment uses (the same text as AI scenario B in docs/release/AI_EXECUTION.md). */
export const AI_OBJECTIVE =
  "We need the most complete and freshest Asia EV battery supply chain dataset: at least 90% supplier coverage and data no older than 30 days. Coverage and freshness matter more than price. Budget 1.00 USD.";
export const LLM_FILE = (ctx: Ctx) => join(ctx.p.home, "tp-source-1130", "llm.env");

async function driveFlow(ctx: Ctx, net: Net, scenario: "S1" | "S2" | "S3" | "PROCURE") {
  const env = net === "mainnet" ? { LEDGER_NETWORK: "hsk-mainnet" } : {};
  let flowId = ctx.out.flowId as string | undefined;
  const startedAt = (ctx.out.startedAt as string | undefined) ?? ctx.host.now().toISOString();
  if (!ctx.out.startedAt) ctx.remember({ startedAt });
  let measured = false;
  for (let round = 0; round < 12; round++) {
    if (!flowId) {
      // A flow started before an interruption is found again rather than started twice.
      const existing = await newestFlow(ctx, net, scenario, startedAt.slice(0, 10));
      if (existing && round === 0 && ctx.out.startAttempted) flowId = existing.id;
      else {
        const u = await payerUsdc(ctx, net);
        if (ctx.out.issuedAtStart === undefined) ctx.remember({ issuedAtStart: u?.issued ?? 0 });
        ctx.remember({ startAttempted: true });
        ctx.log(`starting ${scenario} with coordinator:approve (type 'yes' at each approval you accept)`);
        await ctx.pnpm(
          [
            "coordinator:approve",
            "--secrets",
            coordinatorProfile(ctx, net),
            "--coordinator",
            coordinatorUrl(ctx, net),
            "--signer",
            signerUrl(ctx, net),
            "--start",
            scenario,
            ...(Number(ctx.out.generation ?? 0) > 0 ? ["--key-suffix", `g${Number(ctx.out.generation)}`] : []),
            ...(scenario === "PROCURE" ? ["--objective-file", objectiveFile(ctx)] : []),
            "--wait",
            "900",
          ],
          { interactive: true, timeoutMs: 20 * 60_000, env },
        );
        flowId = (await newestFlow(ctx, net, scenario, startedAt.slice(0, 10)))?.id;
      }
      if (!flowId) return { flow: null, note: "the flow could not be started" };
      ctx.remember({ flowId });
    }
    const flow = await api<Flow>(ctx, net, `/api/flows/${flowId}`);
    if (!flow) {
      await ctx.host.sleep(5000);
      continue;
    }
    if (TERMINAL.includes(flow.state)) return { flow, note: "" };
    // An expired signing request stays listed at the signer forever; only live ones need the owner.
    const signerPending = ((await signerApi<{ validBefore?: string }[]>(ctx, net, "/pending")) ?? []).filter(
      (p) => Number(p.validBefore) * 1000 > ctx.host.now().getTime(),
    );
    const approvals = (
      (await api<{ id: string; flowId: string }[]>(ctx, net, "/api/approvals?status=pending")) ?? []
    ).filter((a) => a.flowId === flowId);
    if ((signerPending?.length || approvals.length) && (scenario === "S1" || scenario === "PROCURE") && !measured) {
      measured = true;
      // Capacity snapshot during the payment, in the background with its output going to a file only.
      void ctx.sh(
        "bash",
        [
          "scripts/ops-measure.sh",
          "--label",
          "s1",
          "--out",
          join(ctx.p.work, `measure-s1${net === "mainnet" ? "-177" : ""}.json`),
        ],
        { timeoutMs: 120_000, log: `measure-s1-${net}.log` },
      );
    }
    if (signerPending?.length) {
      ctx.log(
        "the payer signer is waiting: running signer:approve (it shows the exact typed data; type 'yes' to sign)",
      );
      const issuedBefore = (await payerUsdc(ctx, net))?.issued ?? 0;
      await ctx.pnpm(["signer:approve", "--secrets", ctx.p.ownerEnv, "--signer", signerUrl(ctx, net)], {
        interactive: true,
        timeoutMs: 15 * 60_000,
      });
      // "Approval accepted" only stores the approval: the signer signs on the coordinator's NEXT poll, which includes a
      // settlement-chain call, so the request stays listed for a moment. Wait (bounded) until the signature has been
      // issued, the request is gone or the flow moved on; only then conclude that the owner did not sign.
      let consumed = false;
      for (let i = 0; i < 45 && !consumed; i++) {
        const nowIssued = (await payerUsdc(ctx, net))?.issued ?? issuedBefore;
        const stillListed = liveSigningLeft(await signerApi<{ validBefore?: string }[]>(ctx, net, "/pending"), ctx);
        const f = await api<Flow>(ctx, net, `/api/flows/${flowId}`);
        consumed = nowIssued > issuedBefore || !stillListed || !f || f.state !== flow.state;
        if (!consumed) await ctx.host.sleep(2000);
      }
      if (!consumed) return { flow, note: "the owner signature was not given (still unsigned after waiting 90 s)" };
      continue;
    }
    if (approvals.length) {
      ctx.log("a coordinator approval is pending: running coordinator:approve");
      await ctx.pnpm(
        [
          "coordinator:approve",
          "--secrets",
          coordinatorProfile(ctx, net),
          "--coordinator",
          coordinatorUrl(ctx, net),
          "--signer",
          signerUrl(ctx, net),
          "--wait",
          "900",
        ],
        { interactive: true, timeoutMs: 20 * 60_000, env },
      );
      const ids = new Set(approvals.map((a) => (a as { id?: string }).id));
      const after = (await api<{ id: string }[]>(ctx, net, "/api/approvals?status=pending")) ?? [];
      if (after.some((a) => ids.has(a.id))) return { flow, note: "left pending by the owner" };
      continue;
    }
    await ctx.host.sleep(15_000);
  }
  const flow = flowId ? await api<Flow>(ctx, net, `/api/flows/${flowId}`) : null;
  return { flow, note: "still running after the bounded wait" };
}

const flowTxs = (flow: Flow | null): TxRef[] =>
  (flow?.data?.txs ?? []).map((t) => ({
    label: `${t.kind} (${t.chainId})`,
    kind: t.kind === "attest" ? "clearance" : t.kind === "settle" ? "countersigned-settlement" : t.kind,
    hash: t.hash,
    chainId: t.chainId,
  }));

type AiFlowData = {
  autonomy?: {
    objective?: {
      text?: string;
      source?: string;
      fallbackUsed?: boolean;
      provider?: string;
      requestedModel?: string | null;
      responseModel?: string | null;
      responseId?: string | null;
      rawSha256?: string | null;
      structured?: unknown;
      weights?: unknown;
      validation?: { ok?: boolean; checks?: string[] };
      at?: string;
    };
    decision?: { offerId?: string | null };
    defaultWeightsPick?: string | null;
    evaluation?: { candidates?: { id: string; usd: string; exclusions: string[]; scores: { total: number } | null }[] };
  };
  selected?: { vendor?: string; sku?: string; usd?: string };
  authorization?: { consents?: { institutionId?: string }[] };
};

/**
 * Checks and records the AI provenance of a settled PROCURE flow: the model's own validated answer was used (not the
 * fallback), it names the provider's response id and the raw answer's hash, and two distinct institutions consented.
 * Writes a sanitized evidence file (no credential, no request header) for the agent and the judge page.
 */
export function aiEvidence(ctx: Ctx, net: Net, detail: Flow) {
  const data = (detail as unknown as { data?: AiFlowData }).data ?? {};
  const o = data.autonomy?.objective;
  const institutions = new Set((data.authorization?.consents ?? []).map((c) => c.institutionId));
  const modelDriven = o?.source === "llm" && o.fallbackUsed === false && o.validation?.ok === true && !!o.responseId;
  const problems: string[] = [];
  if (!o) problems.push("no objective provenance");
  else if (!modelDriven) problems.push(`interpretation source ${o.source}, fallback ${o.fallbackUsed}`);
  if (institutions.size !== 2) problems.push(`${institutions.size} institution consent(s), 2 required`);
  if (!data.selected?.vendor) problems.push("no selected vendor");
  const record = {
    schema: "travelpass.ai-procurement-run/1",
    class: "live HSP QA payment driven by a genuine model interpretation" as const,
    network: net,
    flowId: detail.id,
    releaseSha: ctx.state.releaseSha,
    objective: o
      ? {
          text: o.text,
          provider: o.provider,
          requestedModel: o.requestedModel,
          responseModel: o.responseModel,
          responseId: o.responseId,
          rawSha256: o.rawSha256,
          structured: o.structured,
          weights: o.weights,
          validationChecks: o.validation?.checks ?? [],
          at: o.at,
          modelDriven,
        }
      : null,
    selection: {
      offerId: data.autonomy?.decision?.offerId ?? null,
      vendor: data.selected?.vendor ?? null,
      sku: data.selected?.sku ?? null,
      usd: data.selected?.usd ?? null,
      defaultWeightsPick: data.autonomy?.defaultWeightsPick ?? null,
      candidates: (data.autonomy?.evaluation?.candidates ?? []).map((c) => ({
        id: c.id,
        usd: c.usd,
        exclusions: c.exclusions,
        score: c.scores?.total ?? null,
      })),
    },
    consentingInstitutions: [...institutions],
    transactions: flowTxs(detail),
    limits:
      "The model proposes bounded request fields only; mandate, budget, registry, vendor-signed order, bilateral clearance, owner approvals and verify-before-sign decide the payment.",
  };
  const file = join(ctx.p.work, `ai-procure-${net}.json`);
  mkdirSync(ctx.p.work, { recursive: true });
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return {
    ok: problems.length === 0,
    problems,
    file,
    outputs: {
      modelDriven,
      selectedVendor: data.selected?.vendor ?? null,
      responseModel: o?.responseModel ?? null,
      responseId: o?.responseId ?? null,
      defaultWeightsPick: data.autonomy?.defaultWeightsPick ?? null,
      consentingInstitutions: institutions.size,
    },
  };
}

/** The completed-payment outcome of a DONE flow (also used when a flow finished while the controller was paused). */
async function settledOutcome(ctx: Ctx, net: Net, flow: Flow, scenario: string): Promise<Outcome> {
  const detail = (await api<Flow>(ctx, net, `/api/flows/${flow.id}`)) ?? flow;
  const txs = flowTxs(detail);
  const hspStatus = /payment-(finalized|safe)/.exec(JSON.stringify(detail))?.[0] ?? null;
  if (scenario !== "PROCURE")
    return { status: "done", outputs: { flowId: flow.id, state: flow.state, hspStatus }, txs };
  const ai = aiEvidence(ctx, net, detail);
  return ai.ok
    ? {
        status: "done",
        outputs: { flowId: flow.id, state: flow.state, hspStatus, ...ai.outputs },
        txs,
        evidence: [ai.file],
      }
    : {
        status: "failed",
        errorClass: "unexpected-outcome",
        message: `PROCURE flow ${flow.id} settled but its AI provenance is incomplete: ${ai.problems.join("; ")}`,
        next: "the payment is NOT repeated; it is recorded as a payment without verified AI provenance; tell the agent",
        outputs: { flowId: flow.id, state: flow.state, hspStatus, ...ai.outputs },
      };
}

const liveSigningLeft = (list: { validBefore?: string }[] | null, ctx: Ctx) =>
  (list ?? []).some((p) => Number(p.validBefore) * 1000 > ctx.host.now().getTime());

/**
 * A flow that ended before any signature (for example the owner-signature wait outlived the quote, which the flow
 * turns into a void) can be replaced by ONE fresh flow, never silently: the controller proves no signature was
 * issued and no HSP payment settled, resets this stage's flow fields and the next approval shows the replacement.
 * At most MAX_REPLACEMENTS per stage. Anything else (a signature issued, a settlement, a non-terminal flow) is left
 * to the existing resume and reconciliation paths.
 */
/**
 * Replacements per payment stage. Every replacement needs a fresh typed owner approval AND the chain proof that nothing
 * was paid, so the cap only bounds how often the owner is asked, not what can be paid.
 */
export const MAX_REPLACEMENTS = 4;

export async function replaceDeadFlow(
  ctx: Ctx,
  net: Net,
): Promise<{ previous: string; state: string; reason: string | null } | null> {
  const id = ctx.out.flowId as string | undefined;
  const generation = Number(ctx.out.generation ?? 0);
  if (!id || generation >= MAX_REPLACEMENTS) return null;
  const first = await api<Flow>(ctx, net, `/api/flows/${id}`);
  const flow = first && TERMINAL.includes(first.state) ? await afterSignerSettles(ctx, net, first) : first;
  if (
    !flow ||
    !TERMINAL.includes(flow.state) ||
    flow.state === "DONE" ||
    !(endedByExpiry(flow) || endedBySignerUnavailable(flow, ctx.host.now().getTime()))
  )
    return null;
  const usdc = await payerUsdc(ctx, net);
  if (!usdc) return null;
  const settled = flowTxs(flow).some((t) => t.kind === "settlement");
  if (settled) return null;
  if (usdc.issued > Number(ctx.out.issuedAtStart ?? 0) && !(await issuedAuthorizationsDead(ctx, net, usdc.issued)))
    return null;
  const previous = Array.isArray(ctx.out.previousFlows) ? (ctx.out.previousFlows as string[]) : [];
  const signedBefore = usdc.issued - Number(ctx.out.issuedAtStart ?? 0);
  ctx.remember({
    previousFlows: [...previous, id],
    previousEnded: `${flow.state} (${flow.reason ?? "no reason"})`,
    // How many signatures the ended flow had, all proven expired unused by the chain (0 when none was issued).
    previousSignatures: signedBefore > 0 ? signedBefore : 0,
    generation: generation + 1,
    flowId: undefined,
    startAttempted: false,
    startedAt: undefined,
    issuedAtStart: usdc.issued,
  });
  ctx.log(
    signedBefore > 0
      ? `flow ${id} ended ${flow.state} (${flow.reason ?? ""}); its ${signedBefore} signed authorization(s) are proven expired unused by the settlement chain and no payment was made: a replacement needs a fresh approval`
      : `flow ${id} ended ${flow.state} (${flow.reason ?? ""}) with no signature issued and no payment: a replacement needs a fresh approval`,
  );
  return { previous: id, state: flow.state, reason: flow.reason ?? null };
}

/**
 * The stage's flow ended unpaid after a signature, and that authorization is still inside its validity window, so the
 * replacement gate cannot pass yet. An approval box would only re-touch the dead flow (VM 2 Dec, generation 3), so the
 * stage waits instead and says until when; the watch loop re-checks awaiting-owner stages every 5 minutes and asks for
 * ONE replacement once the chain proves the authorization expired unused. Only this exact case: an unavailable or
 * unclean audit, a used authorization or a settlement returns null and leaves the existing paths in charge.
 */
export async function waitForDeadAuthorizations(ctx: Ctx, net: Net): Promise<Outcome | null> {
  const id = ctx.out.flowId as string | undefined;
  if (!id) return null;
  const flow = await api<Flow>(ctx, net, `/api/flows/${id}`);
  if (
    !flow ||
    !TERMINAL.includes(flow.state) ||
    flow.state === "DONE" ||
    flowTxs(flow).some((t) => t.kind === "settlement") ||
    !(endedByExpiry(flow) || endedBySignerUnavailable(flow, ctx.host.now().getTime()))
  )
    return null;
  const ended = `flow ${id} ended ${flow.state} (${flow.reason ?? "no reason"}) with no payment`;
  const a = await signerApi<{
    ok?: boolean;
    matched?: unknown[];
    unexplained?: unknown[];
    outstanding?: { usedOnChain?: boolean; releasable?: boolean; validBefore?: string }[];
  }>(ctx, net, "/audit");
  if (!a || a.ok !== true || !Array.isArray(a.outstanding)) return null;
  if ((a.matched?.length ?? 1) !== 0 || (a.unexplained?.length ?? 1) !== 0) return null;
  if (a.outstanding.some((o) => o.usedOnChain !== false)) return null;
  if (Number(ctx.out.generation ?? 0) >= MAX_REPLACEMENTS)
    return {
      status: "failed",
      errorClass: "unexpected-outcome",
      message: `${ended}; the replacement cap (${MAX_REPLACEMENTS}) is reached`,
      next: "the controller asks for no further flow of this stage; tell the agent",
      outputs: { flowId: id, state: flow.state },
    };
  const live = a.outstanding.filter((o) => o.releasable !== true).map((o) => Number(o.validBefore));
  if (!live.length || !live.every((v) => Number.isFinite(v) && v > 0)) return null;
  const until = new Date(Math.max(...live) * 1000).toISOString();
  return {
    status: "awaiting-owner",
    message: `${ended}; its signed authorization is valid until ${until} and must expire unused before ONE replacement flow can be offered`,
    next: `waiting until ${until} (plus a block); nothing to type now: the controller re-checks every 5 minutes and then asks for the replacement`,
    outputs: { flowId: id, state: flow.state, waitingUntil: until },
  };
}

export type PaymentVariant = "s1" | "ai";
export const paymentId = (net: Net, v: PaymentVariant) => (v === "s1" ? `s1-${net}` : `ai-procure-${net}`);
/** Which scenario a payment stage runs: the AI stage always PROCURE; the mainnet payment PROCURE only after a verified AI rehearsal. */
const scenarioOf = (ctx: Ctx, net: Net, v: PaymentVariant): "S1" | "PROCURE" =>
  v === "ai" || (net === "mainnet" && aiMainnetMode(ctx)) ? "PROCURE" : "S1";

export const payment = (net: Net, variant: PaymentVariant = "s1"): StageDef => ({
  id: paymentId(net, variant),
  title:
    variant === "ai"
      ? `AI-driven procurement payment on ${net}: natural-language objective -> model -> vendor -> HSP (one payment)`
      : `${net === "testnet" ? "Fresh" : "Mainnet-anchored"} genuine HSP QA payment (S1, or the AI-driven path once rehearsed; one payment)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: variant === "ai" ? "I-AI" : net === "testnet" ? "I" : "M6",
  kind: "approval",
  ...(variant === "ai" ? { optional: true } : {}),
  requires: variant === "ai" ? [`ledger-${net}`] : [`readiness-${net}`],
  plan:
    variant === "ai"
      ? "coordinator:approve --start PROCURE --objective-file (model must be used; otherwise nothing starts) → signer:approve → coordinator:approve"
      : "coordinator:approve --start S1 → signer:approve → coordinator:approve (existing typed and EIP-712 approvals), bounded, never a second S1",
  async propose(ctx): Promise<Operation | Outcome> {
    const scenario = scenarioOf(ctx, net, variant);
    // A flow that finished (settled) while the controller was paused needs no approval: record it as done.
    if (ctx.out.flowId) {
      const finished = await api<Flow>(ctx, net, `/api/flows/${String(ctx.out.flowId)}`);
      if (finished?.state === "DONE") return settledOutcome(ctx, net, finished, String(ctx.out.scenario ?? scenario));
    }
    if (variant === "ai" && ctx.stage(`stop-${net}`)?.status === "done")
      return {
        status: "skipped",
        note: `the ${net} services were stopped; the optional AI-driven payment was not run`,
      };
    if (scenario === "PROCURE" && !coordinatorHasModel(ctx, net))
      return {
        status: "awaiting-owner",
        message: "no model is configured in the coordinator profile, so an AI-driven payment cannot run",
        next: "optional: create ~/tp-source-1130/llm.env (mode 600: LLM_PROVIDER=gemini, LLM_MODEL=gemini-3.5-flash-lite, LLM_API_KEY=<free-tier key>) BEFORE the profiles are generated; otherwise the sequence continues without this stage",
      };
    if (!(await servicesReady(ctx, net)))
      return {
        status: "failed",
        errorClass: "service-startup",
        message: "services did not come back",
        next: "send the diagnostics to the agent; nothing was paid",
        transient: true,
      };
    if (!(await replaceDeadFlow(ctx, net))) {
      // No approval box for a dead flow that cannot be replaced yet: wait for its authorization to expire instead.
      const wait = await waitForDeadAuthorizations(ctx, net);
      if (wait) return wait;
    }
    const usdc = await payerUsdc(ctx, net);
    if (!usdc)
      return {
        status: "failed",
        errorClass: "service-startup",
        message: "payer signer unavailable",
        next: "resume (services are restarted)",
        transient: true,
      };
    const capHsk =
      net === "mainnet" ? ((ctx.stage("mainnet-budget")?.outputs.s1CapHsk as string | undefined) ?? null) : null;
    const ai = scenario === "PROCURE";
    return {
      stage: paymentId(net, variant),
      operation: ai
        ? "Start and settle ONE AI-driven procurement payment (PROCURE from a natural-language objective)"
        : "Start and settle ONE genuine HSP QA payment (scenario S1)",
      network: `Sepolia (HSP QA settlement, chain ${FIXED.settlementChainId}) + ${net === "testnet" ? "HSK testnet (133)" : "HSK mainnet (177)"} anchoring`,
      chainId: FIXED.settlementChainId,
      walletRole: "payer (isolated payer signer)",
      wallet: usdc.payer,
      target: ai
        ? "the vendor selected from the model's validated objective; the exact payee is shown at every typed approval"
        : "the vendor chosen by the bilateral clearance; the exact payee is shown again at every typed approval",
      amount: "about 0.50 test USDC (hard cap 1.10 USDC = signer max 1100000 raw)",
      maxFeeHsk: capHsk,
      details: [
        ...(ai
          ? [
              `Objective: "${AI_OBJECTIVE}"`,
              "The coordinator's model proposes 6 bounded fields; deterministic code maps them to the request and weights",
              "If the model is not actually used (error, invalid answer), the coordinator refuses and NOTHING starts",
            ]
          : []),
        "You then approve three times inside the existing tools: coordinator approval, owner EIP-712 signature (signer:approve), pre-submit approval",
        "Each of those shows merchant, recipient, payer, raw amount and network; type 'decline' at any red check",
        `Anchors: clearance attest + countersigned settle on chain ${ledgerChain(net)}`,
        "The controller never starts a second flow of this stage and never repeats a payment",
        ...(Number(ctx.out.generation ?? 0) > 0
          ? [
              Number(ctx.out.previousSignatures ?? 0) > 0
                ? `REPLACEMENT flow ${Number(ctx.out.generation)}: the previous flow ended ${String(ctx.out.previousEnded)}; its ${Number(ctx.out.previousSignatures)} signed authorization(s) are PROVEN expired unused by the settlement chain, and NO payment was made (signer issued count stays ${usdc.issued}: it is a counter and is never reset)`
                : `REPLACEMENT flow ${Number(ctx.out.generation)}: the previous flow ended ${String(ctx.out.previousEnded ?? "before any signature")} with NO signature issued and NO payment`,
              "Sign promptly: the owner signature must arrive before the quote expires (about 10 minutes from preparation)",
            ]
          : [
              "Sign promptly: the owner signature must arrive before the quote expires (about 10 minutes from preparation)",
            ]),
      ],
      scope: `this single ${ai ? "PROCURE" : "S1"} flow on ${net}`,
      expected: ai
        ? "flow DONE with model-driven provenance, two institutions' consent, HSP payment-safe or better, full-assurance proof"
        : "flow DONE, HSP payment-safe or better, spending audit 1 matched / 0 unexplained",
      bindings: {
        mode: scenario,
        payer: usdc.payer,
        signerIssuedSignatures: String(usdc.issued),
        world: sha256File(ctx.p.world(net)) ?? "missing",
        existingFlow: String(ctx.out.flowId ?? "none"),
        generation: String(ctx.out.generation ?? 0),
      },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx, op) {
    const scenario = (op?.bindings.mode as "S1" | "PROCURE" | undefined) ?? scenarioOf(ctx, net, variant);
    ctx.remember({ scenario });
    // A role that died (for example the coordinator, on a small VM) is restarted before anything is driven; the
    // flow, signer and reservation records are durable and are not touched.
    if (!(await health(ctx, ctx.p.world(net))).ok) {
      ctx.log("a service does not answer: starting the missing role(s) before driving the payment");
      const up = await ensureServices(ctx, net);
      if (!up.ok)
        return {
          status: "failed",
          errorClass: "service-startup",
          message: `services did not come back (restarted: ${up.restarted.join(", ") || "none"})`,
          next: "retried automatically; nothing was paid",
          transient: true,
        };
      // The restarted coordinator finishes an interrupted flow of this stage by itself (it voids it only when the
      // chain proves its authorization dead). Give that a bounded time before driving anything.
      const open = ctx.out.flowId as string | undefined;
      if (open && up.restarted.includes("coordinator")) {
        ctx.log(`waiting up to 150 s for the restarted coordinator to finish interrupted flow ${open}`);
        for (let i = 0; i < 30; i++) {
          const f = await api<Flow>(ctx, net, `/api/flows/${open}`);
          if (!f || TERMINAL.includes(f.state)) break;
          await ctx.host.sleep(5000);
        }
      }
    }
    const { flow, note } = await driveFlow(ctx, net, scenario);
    if (!flow)
      return { status: "awaiting-owner", message: note || "no S1 flow", next: "resume when ready; nothing was paid" };
    const read = (await api<Flow>(ctx, net, `/api/flows/${flow.id}`)) ?? flow;
    const detail = TERMINAL.includes(read.state) ? await afterSignerSettles(ctx, net, read) : read;
    const txs = flowTxs(detail);
    if (flow.state === "DONE") return settledOutcome(ctx, net, flow, scenario);
    if (!TERMINAL.includes(flow.state))
      return {
        status: "awaiting-owner",
        message: `S1 flow ${flow.id} is ${flow.state} (${note})`,
        next: "resume to continue the same flow (no new payment is started)",
        outputs: { flowId: flow.id },
      };
    const paid = txs.some((t) => t.kind === "settlement");
    if (
      !paid &&
      (endedByExpiry(detail) || endedBySignerUnavailable(detail, ctx.host.now().getTime())) &&
      Number(ctx.out.generation ?? 0) < MAX_REPLACEMENTS
    ) {
      const usdc = await payerUsdc(ctx, net);
      if (
        usdc &&
        (usdc.issued <= Number(ctx.out.issuedAtStart ?? 0) || (await issuedAuthorizationsDead(ctx, net, usdc.issued)))
      )
        return {
          status: "awaiting-owner",
          message: `flow ${flow.id} ended ${flow.state} (${flow.reason ?? ""}) before any signature; no payment was made`,
          next: "resume: a fresh approval for ONE replacement flow is requested (sign promptly this time)",
          outputs: { flowId: flow.id, state: flow.state },
        };
    }
    if (paid) {
      // Read-only recovery plan; executing it is the owner's separate decision (it never pays).
      const r = await ctx.pnpm([
        "anchor:recover",
        "--coordinator",
        coordinatorUrl(ctx, net).replace(/\/$/, ""),
        "--flow",
        flow.id,
      ]);
      const plan = firstJson(r.out);
      return {
        status: "uncertain",
        message: `S1 flow ${flow.id} ended ${flow.state} (${flow.reason ?? ""}) after the payment settled; anchor recovery dry run: ${String(plan?.status ?? "unavailable")}`,
        next: `never pay again. Review the dry run, then: APPROVER_TOKEN=<coordinator profile value> pnpm anchor:recover --coordinator ${coordinatorUrl(ctx, net)} --flow ${flow.id} --execute --confirm-record <record id>; then pnpm ops:deploy reconcile s1-${net}`,
        txs,
        outputs: { flowId: flow.id, state: flow.state, paid, recoveryPlan: plan },
      };
    }
    // Ended unpaid after a signature that is still valid: wait for its expiry, then the replacement is offered.
    const wait = await waitForDeadAuthorizations(ctx, net);
    if (wait) return wait;
    return {
      status: "failed",
      errorClass: flow.reason === "USER_DECLINED" ? "owner-declined" : "unexpected-outcome",
      message: `S1 flow ${flow.id} ended ${flow.state} (${flow.reason ?? ""}); no payment settled`,
      next: "the controller does not start another S1 by itself; tell the agent",
      outputs: { flowId: flow.id, state: flow.state },
    };
  },
  async reconcile(ctx): Promise<ReconcileResult> {
    const id = ctx.out.flowId as string | undefined;
    if (!id) {
      const f = ctx.out.startAttempted
        ? await newestFlow(ctx, net, String(ctx.out.scenario ?? "S1"), String(ctx.out.startedAt ?? "").slice(0, 10))
        : null;
      if (!f) return { status: "pending", note: "no S1 flow was created; a new approval is needed" };
      ctx.remember({ flowId: f.id });
    }
    const flow = await api<Flow>(ctx, net, `/api/flows/${ctx.out.flowId}`);
    if (!flow)
      return {
        status: "uncertain",
        message: "the coordinator does not answer; the flow state is unknown",
        next: "resume once the services are up (they are restarted by the services stage)",
      };
    if (flow.state === "DONE") {
      if (ctx.out.scenario !== "PROCURE")
        return { status: "done", outputs: { flowId: flow.id, state: flow.state }, txs: flowTxs(flow) };
      const ai = aiEvidence(ctx, net, flow);
      return ai.ok
        ? {
            status: "done",
            outputs: { flowId: flow.id, state: flow.state, ...ai.outputs },
            txs: flowTxs(flow),
            evidence: [ai.file],
          }
        : {
            status: "failed",
            errorClass: "unexpected-outcome",
            message: `AI provenance incomplete: ${ai.problems.join("; ")}`,
            next: "the payment is not repeated; tell the agent",
            outputs: ai.outputs,
          };
    }
    if (!TERMINAL.includes(flow.state))
      return { status: "pending", note: `flow ${flow.id} is ${flow.state}; approve again to continue the SAME flow` };
    return {
      status: "uncertain",
      message: `flow ${flow.id} ended ${flow.state}`,
      next: "anchor recovery or agent review; never pay again",
      txs: flowTxs(flow),
    };
  },
});

export const anchorRecovery = (net: Net): StageDef => ({
  id: `anchor-recovery-${net}`,
  title: `Anchor recovery dry run (${net}; only when S1 paid but did not anchor; never pays)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "I (recovery)",
  kind: "auto",
  readOnly: true,
  optional: true,
  requires: [],
  plan: "pnpm anchor:recover --coordinator <url> --flow <S1 flow> (dry run; execution is the owner's separate decision)",
  async run(ctx) {
    const s1 = ctx.stage(`s1-${net}`);
    if (s1?.status !== "uncertain" || !s1.outputs.paid)
      return { status: "skipped", note: "S1 did not need anchor recovery" };
    const r = await ctx.pnpm([
      "anchor:recover",
      "--coordinator",
      coordinatorUrl(ctx, net).replace(/\/$/, ""),
      "--flow",
      String(s1.outputs.flowId),
    ]);
    const plan = firstJson(r.out);
    return {
      status: "awaiting-owner",
      message: `anchor recovery plan: ${String(plan?.status ?? "unavailable")}`,
      next: `review the dry run, then run: APPROVER_TOKEN=<from the coordinator profile> pnpm anchor:recover --coordinator ${coordinatorUrl(ctx, net)} --flow ${String(s1.outputs.flowId)} --execute --confirm-record <record id>`,
      outputs: { plan },
    };
  },
});

export const audit = (net: Net, variant: PaymentVariant = "s1"): StageDef => ({
  id: variant === "s1" ? `audit-${net}` : `ai-audit-${net}`,
  title: `Spending reconciliation at the payer signer (${net}${variant === "ai" ? ", after the AI-driven payment" : ""})`,
  ...(variant === "ai" ? { optional: true } : {}),
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "I (R8)",
  kind: "auto",
  readOnly: true,
  retries: 3,
  requires: [paymentId(net, variant)],
  plan: "GET payer-signer /audit: ok, >= 1 matched, 0 unexplained",
  async run(ctx) {
    if (variant === "ai" && ctx.stage(paymentId(net, "ai"))?.status !== "done")
      return { status: "skipped", note: "no AI-driven payment to reconcile" };
    const a = await signerApi<{ ok?: boolean; matched?: unknown[]; unexplained?: unknown[]; outstanding?: unknown[] }>(
      ctx,
      net,
      "/audit",
    );
    if (!a)
      return {
        status: "failed",
        errorClass: "transient-network",
        message: "signer audit unavailable",
        next: "retried automatically",
        transient: true,
      };
    const summary = {
      ok: a.ok === true,
      matched: a.matched?.length ?? 0,
      unexplained: a.unexplained?.length ?? 0,
      outstanding: a.outstanding?.length ?? 0,
    };
    const file = join(ctx.p.work, `spending-audit${sfx(net)}${variant === "ai" ? "-ai" : ""}.json`);
    writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
    if (!summary.ok || summary.matched < 1 || summary.unexplained !== 0)
      return {
        status: "failed",
        errorClass: "integrity",
        message: `spending audit ${JSON.stringify(summary)}`,
        next: "STOP: no further payment; send the diagnostics to the agent",
        outputs: summary,
      };
    return { status: "done", outputs: summary, evidence: [file] };
  },
});

export const proof = (net: Net, variant: PaymentVariant = "s1"): StageDef => ({
  id: variant === "s1" ? `proof-${net}` : `ai-proof-${net}`,
  title: `Export and verify the portable proof (${net}${variant === "ai" ? ", AI-driven payment" : ""}); full assurance required`,
  ...(variant === "ai" ? { optional: true } : {}),
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "I (R9)" : "M8",
  kind: "auto",
  readOnly: true,
  retries: 3,
  requires: [variant === "s1" ? `audit-${net}` : `ai-audit-${net}`],
  plan: `GET /api/proof/bundles/<flow> → ${net === "testnet" ? "final-bundle.json" : "mainnet-bundle.json"}; LEDGER_NETWORK=${ledgerNetwork(net)} pnpm proof:verify --principal-signer <principal> --owner-approver <owner>`,
  async run(ctx) {
    if (variant === "ai" && ctx.stage(paymentId(net, "ai"))?.status !== "done")
      return { status: "skipped", note: "no AI-driven payment to verify" };
    const flowId = String(ctx.stage(paymentId(net, variant))?.outputs.flowId ?? "");
    const r = await ctx.host.http(new URL(`/api/proof/bundles/${flowId}`, coordinatorUrl(ctx, net)).toString());
    if (r?.status !== 200 || typeof r.body !== "object")
      return {
        status: "failed",
        errorClass: "transient-network",
        message: `proof bundle unavailable (HTTP ${r?.status ?? "none"})`,
        next: "retried automatically",
        transient: true,
      };
    let file = variant === "s1" ? ctx.p.bundle(net) : join(ctx.p.work, `ai-procure-bundle-${net}.json`);
    const text = `${JSON.stringify(r.body, null, 2)}\n`;
    // Never overwrite a different bundle: a second copy gets the flow id in its name.
    if (existsSync(file) && sha256File(file) !== (await import("./util")).sha256(text))
      file = file.replace(/\.json$/, `-${flowId.slice(0, 8)}.json`);
    mkdirSync(ctx.p.work, { recursive: true });
    if (!existsSync(file)) writeFileSync(file, text, { mode: 0o600 });
    const v = await ctx.pnpm(
      ["proof:verify", "--file", file, "--principal-signer", FIXED.principal, "--owner-approver", ownerAddress(ctx)],
      { env: { LEDGER_NETWORK: ledgerNetwork(net) } },
    );
    const report = firstJson(v.out) as { assurance?: string; checks?: { id: string; ok: boolean }[] } | null;
    const checks = report?.checks ?? [];
    const outputs = {
      file,
      sha256: sha256File(file),
      version: `v${String((r.body as { v?: number }).v ?? "?")}`,
      assurance: report?.assurance ?? null,
      checksPassed: checks.filter((c) => c.ok).length,
      checksTotal: checks.length,
      failedChecks: checks.filter((c) => !c.ok).map((c) => c.id),
      exit: v.code,
    };
    const verifyFile = join(ctx.p.work, `proof-verify${sfx(net)}${variant === "ai" ? "-ai" : ""}.json`);
    writeFileSync(verifyFile, `${JSON.stringify({ ...outputs, report }, null, 2)}\n`, { mode: 0o600 });
    if (v.code === 0 && outputs.assurance === "full") return { status: "done", outputs, evidence: [file, verifyFile] };
    const unavailable = /receipt-unavailable|unavailable/i.test(v.out) && v.code !== 0;
    if (v.code === 2)
      return {
        status: "failed",
        errorClass: "partial-assurance",
        message: `proof verifies only partially (${outputs.checksPassed}/${outputs.checksTotal})`,
        next: "not ingested as verified; send the diagnostics to the agent",
        outputs,
        transient: unavailable,
      };
    return {
      status: "failed",
      errorClass: unavailable ? "transient-network" : "integrity",
      message: `proof:verify exit ${v.code} (${outputs.failedChecks.join(", ")})`,
      next: "keep everything; send the diagnostics to the agent",
      outputs,
      transient: unavailable,
      logTail: tail(v.out),
    };
  },
});

const REFUSAL = { S2: "DENYLIST_BENEFICIARY", S3: "PAYEE_MISMATCH" } as const;

/**
 * Plain-language terms of the two refusal scenarios, matching what flow.ts does. S2: the coordinator's terms check reads
 * the regulator's HSK deny list and refuses the Shadow vendor; the payer-side (originating) institution HANGANG-KR
 * anchors the refusal as its own decision after re-deriving it. S3: HANGANG-KR anchors PAYEE_MISMATCH only if its own
 * evidence (the vendor-signed order) shows it; otherwise the coordinator records an unanchored cancellation.
 */
const REFUSAL_TERMS = {
  S2: {
    title: "payer-side deny-list refusal (S2)",
    record: "the payer-side institution HANGANG-KR anchors the refusal record",
    walletRole: "payer-side institution (HANGANG-KR) signs the refusal record",
    amount: "no payment; HSK gas for one refusal record",
  },
  S3: {
    title: "manipulated-payment rejection (S3)",
    record:
      "HANGANG-KR anchors a refusal record only if its own evidence shows the mismatch; otherwise an unanchored coordinator cancellation",
    walletRole: "coordinator cancellation record (HANGANG-KR anchors only if it confirms the reason)",
    amount: "no payment; at most HSK gas for one refusal record (none for an unanchored cancellation)",
  },
} as const;

export const refusal = (net: Net, scenario: "S2" | "S3"): StageDef => ({
  id: `${scenario.toLowerCase()}-${net}`,
  title: `Live ${REFUSAL_TERMS[scenario].title} on ${net}, no payment`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "J" : "M7",
  kind: "approval",
  requires: [
    net === "testnet"
      ? scenario === "S2"
        ? "proof-testnet"
        : "s2-testnet"
      : scenario === "S2"
        ? "proof-mainnet"
        : "s2-mainnet",
  ],
  plan: `coordinator:approve --start ${scenario}; expect REFUSED (${REFUSAL[scenario]}) before any signature or HSP preparation`,
  async propose(ctx): Promise<Operation | Outcome> {
    await servicesReady(ctx, net);
    const usdc = await payerUsdc(ctx, net);
    if (!usdc)
      return {
        status: "failed",
        errorClass: "service-startup",
        message: "payer signer unavailable",
        next: "resume",
        transient: true,
      };
    return {
      stage: `${scenario.toLowerCase()}-${net}`,
      operation: `Run scenario ${scenario}: it must be REFUSED (${REFUSAL[scenario]}); ${REFUSAL_TERMS[scenario].record}`,
      network: net === "testnet" ? "HSK testnet" : "HSK mainnet",
      chainId: ledgerChain(net),
      walletRole: REFUSAL_TERMS[scenario].walletRole,
      wallet: null,
      target: "ComplianceLedger (refusal record only)",
      amount: REFUSAL_TERMS[scenario].amount,
      maxFeeHsk:
        net === "mainnet" ? ((ctx.stage("mainnet-budget")?.outputs.refusalCapHsk as string | undefined) ?? null) : null,
      details: [
        "If any payment approval prompt appears, type 'decline' (the controller will report it as unexpected)",
        "Verified afterwards: no wallet signature, no HSP payment, no payer balance movement",
      ],
      scope: `this ${scenario} flow only`,
      expected: `REFUSED (${REFUSAL[scenario]})`,
      bindings: { payer: usdc.payer, signerIssuedSignatures: String(usdc.issued) },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx, op) {
    const before = await payerUsdc(ctx, net);
    if (before) ctx.remember({ issuedBefore: before.issued, usdcBefore: before.raw?.toString() ?? null });
    const { flow } = await driveFlow(ctx, net, scenario);
    if (!flow) return { status: "awaiting-owner", message: `${scenario} flow not started`, next: "resume" };
    const after = await payerUsdc(ctx, net);
    const provenance = await api<Record<string, unknown>>(ctx, net, `/api/flows/${flow.id}/provenance`);
    const detail = await api<Flow>(ctx, net, `/api/flows/${flow.id}`);
    const outputs = {
      flowId: flow.id,
      state: flow.state,
      reason: flow.reason ?? null,
      provenance: provenance
        ? {
            kind: (provenance as { kind?: string }).kind ?? null,
            verified: (provenance as { verified?: boolean }).verified ?? null,
          }
        : null,
      noSignature: before && after ? after.issued === Number(ctx.out.issuedBefore) : null,
      noHspCalls: (detail?.hspCalls?.length ?? 0) === 0,
      noBalanceMovement:
        after?.raw !== null && after?.raw !== undefined ? after.raw.toString() === ctx.out.usdcBefore : null,
      boundIssued: op?.bindings.signerIssuedSignatures,
    };
    const txs = flowTxs(detail ?? flow);
    if (
      flow.state === "REFUSED" &&
      flow.reason === REFUSAL[scenario] &&
      outputs.noSignature !== false &&
      outputs.noHspCalls &&
      outputs.noBalanceMovement !== false
    )
      return { status: "done", outputs, txs };
    return {
      status: "failed",
      errorClass: "unexpected-outcome",
      message: `${scenario} ended ${flow.state} (${flow.reason ?? ""}); expected REFUSED (${REFUSAL[scenario]})`,
      next: "STOP: no retry; send the diagnostics to the agent",
      outputs,
    };
  },
  async reconcile(ctx): Promise<ReconcileResult> {
    const f = ctx.out.flowId
      ? await api<Flow>(ctx, net, `/api/flows/${ctx.out.flowId}`)
      : await newestFlow(ctx, net, scenario, String(ctx.out.startedAt ?? "").slice(0, 10));
    if (!f) return { status: "pending", note: "no flow was created" };
    ctx.remember({ flowId: f.id });
    if (!TERMINAL.includes(f.state))
      return { status: "pending", note: `flow ${f.id} is ${f.state}; approve again to follow the same flow` };
    return f.state === "REFUSED" && f.reason === REFUSAL[scenario]
      ? {
          status: "done",
          outputs: { flowId: f.id, state: f.state, reason: f.reason, reconciled: true },
          txs: flowTxs(f),
        }
      : {
          status: "failed",
          errorClass: "unexpected-outcome",
          message: `${scenario} ended ${f.state} (${f.reason ?? ""})`,
          next: "send the diagnostics to the agent",
        };
  },
});

export const ledgerCheck = (net: Net): StageDef => ({
  id: `ledger-${net}`,
  title: `Ledger records on ${net} (read-only)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "J" : "M7",
  kind: "auto",
  readOnly: true,
  retries: 2,
  requires: [`s3-${net}`],
  plan: `pnpm ledger:check --network ${ledgerNetwork(net)}`,
  async run(ctx) {
    const r = await ctx.pnpm(["ledger:check", "--network", ledgerNetwork(net)]);
    const file = join(ctx.p.work, `ledger-check${sfx(net)}.txt`);
    writeFileSync(file, r.out, { mode: 0o600 });
    if (r.code !== 0)
      return {
        status: "failed",
        errorClass: "transient-network",
        message: `ledger:check exit ${r.code}`,
        next: "retried",
        transient: true,
        logTail: tail(r.out),
      };
    return {
      status: "done",
      outputs: {
        refusedRecords: (r.out.match(/Refused/g) ?? []).length,
        settledRecords: (r.out.match(/Settled/g) ?? []).length,
      },
      evidence: [file],
    };
  },
});

export const stop = (net: Net): StageDef => ({
  id: `stop-${net}`,
  title: `Stop the ${net} services and archive their databases`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "J (after)" : "M8 (after)",
  kind: "auto",
  requires: [`measure-after-${net}`],
  plan: "check no approval or open flow; tmux kill-session -t tp; ops:backup of every role database into ~/tp-archive-1130",
  async run(ctx) {
    const reason = await stopServices(ctx, net);
    if (reason) return { status: "awaiting-owner", message: reason, next: "finish or decline it, then resume" };
    const dir = ctx.p.profiles(net);
    const dest = join(ctx.p.archive1130, net);
    mkdirSync(dest, { recursive: true, mode: 0o700 });
    const archived: string[] = [];
    for (const role of existsSync(dir) ? readdirSync(dir) : []) {
      const rd = join(dir, role);
      let entries: string[] = [];
      try {
        entries = readdirSync(rd).filter((n) => n.endsWith(".db"));
      } catch {
        continue;
      }
      for (const name of entries) {
        const out = join(dest, `${role}-${name}`);
        if (!existsSync(out)) {
          const b = await ctx.pnpm(["ops:backup", "backup", "--db", join(rd, name), "--out", out]);
          if (b.code !== 0)
            return {
              status: "failed",
              errorClass: "backup-failed",
              message: `backup of ${role}/${name} failed`,
              next: "the databases are untouched; tell the agent",
              logTail: tail(b.out),
            };
        }
        for (const s of ["-wal", "-shm"])
          if (existsSync(join(rd, name + s)) && !existsSync(`${out}.raw${s}`))
            copyFileSync(join(rd, name + s), `${out}.raw${s}`);
        archived.push(`${role}/${name}`);
      }
    }
    return { status: "done", outputs: { archived } };
  },
});

/** Removes what people commonly paste around a key: quotes, `LLM_API_KEY=`, `Bearer `, `x-goog-api-key:`. */
export function normalizeKey(raw: string): string {
  let k = raw.trim();
  for (let i = 0; i < 4; i++) {
    const before = k;
    k = k
      .replace(/^(?:export\s+)?LLM_API_KEY\s*=\s*/i, "")
      .replace(/^(?:authorization\s*:\s*)?bearer\s+/i, "")
      .replace(/^x-goog-api-key\s*:\s*/i, "")
      .trim();
    if (k.length > 1 && ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))))
      k = k.slice(1, -1).trim();
    if (k === before) break;
  }
  return k;
}

/**
 * Why a key is not acceptable, or null. Reports lengths and character classes only, never characters of the key.
 * Google issues keys starting "AIza" and, newer, "AQ." (which contains a dot); the provider call is the real check,
 * this only keeps whitespace, quotes, control characters and file-injection characters out of the profile.
 */
export function keyProblem(k: string): string | null {
  if (k.length < 20 || k.length > 200) return `length ${k.length} (20 to 200 expected)`;
  if (/\s/.test(k)) return "it contains whitespace";
  if (!/^[\x21-\x7e]+$/.test(k)) return "it contains non-ASCII or control characters";
  if (/["'`\\$#=]/.test(k.replace(/=+$/, ""))) return "it contains a quote, backslash, $, # or = inside";
  if (!/^[A-Za-z0-9._~+/=-]+$/.test(k)) return "it contains characters outside letters, digits and - _ . ~ + / =";
  if (k.length % 2 === 0 && k.slice(0, k.length / 2) === k.slice(k.length / 2)) return "it looks pasted twice";
  return null;
}

/**
 * Optional: provisions the advisory model into the EXISTING testnet coordinator profile, for deployments whose profiles
 * were generated before the AI path existed. It asks once for the key (hidden input), proves it with one bounded model
 * call (ai:probe), and only then rewrites the LLM_* lines of the coordinator profile, and only while no payment or chain write is in flight
 * or uncertain and the services are stopped (they read the profile at startup). No other role changes.
 */
export const llmProvision = (net: Net): StageDef => ({
  id: `llm-${net}`,
  title: `Optional: model for the AI-driven payment in the ${net} coordinator profile (key typed once, hidden)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "I-AI (pre)",
  kind: "auto",
  optional: true,
  requires: [`config-check-${net}`],
  plan: "ask for the Gemini free-tier key (hidden) if ~/tp-source-1130/llm.env is absent; pnpm ai:probe; set LLM_* in the coordinator profile only; ops:check coordinator",
  async run(ctx) {
    if (coordinatorHasModel(ctx, net)) return { status: "done", outputs: { provisioned: "at profile generation" } };
    // Only the advisory model settings change; a completed payment is unaffected, an in-flight one must finish first.
    const busy = Object.values(ctx.state.stages).find(
      (r) => r.id !== `llm-${net}` && (r.status === "running" || r.status === "uncertain"),
    );
    if (busy)
      return {
        status: "skipped",
        note: `stage ${busy.id} is ${busy.status}; the coordinator profile is left unchanged`,
      };
    const file = LLM_FILE(ctx);
    const probeKey = async () => {
      const llmEnv = parseEnv(readFileSync(file, "utf8"));
      if (llmEnv.LLM_API_KEY) ctx.host.addSecret(llmEnv.LLM_API_KEY);
      const probe = await ctx.pnpm(["ai:probe", "--secrets", file], { timeoutMs: 120_000 });
      const r = firstJson(probe.out) as {
        modelDriven?: boolean;
        responseModel?: string | null;
        responseId?: string | null;
        note?: string;
        httpStatus?: number | null;
        providerError?: { code: number | null; status: string | null; reasons: string[]; message: string | null };
        diagnosis?: Record<
          string,
          { http: number | null; error?: { status?: string | null; reasons?: string[]; message?: string | null } }
        >;
      } | null;
      return { ok: probe.code === 0 && r?.modelDriven === true, r, code: probe.code };
    };
    let outcome: Awaited<ReturnType<typeof probeKey>> | null = null;
    if (existsSync(file)) {
      // A key file from an earlier run: use it once; if the provider refuses it, fall through to asking.
      outcome = await probeKey();
      if (!outcome.ok) rmSync(file, { force: true });
    }
    for (let attempt = 1; !outcome?.ok && attempt <= 3; attempt++) {
      const typed = await ctx.host.promptSecret(
        `Gemini API key for the OPTIONAL AI-driven payment (free tier; input hidden; Enter to skip)${attempt > 1 ? ` [try ${attempt} of 3]` : ""}: `,
      );
      if (typed === null || typed.trim() === "")
        return {
          status: "skipped",
          note: "no model key given; the AI-driven payment stages will be skipped and mainnet stays S1",
        };
      const clean = normalizeKey(typed);
      ctx.host.addSecret(clean);
      const why = keyProblem(clean);
      if (why) {
        // Lengths and rules only, never characters of the input.
        ctx.host.print(`  received ${typed.trim().length} characters: not accepted (${why}). Nothing was written.`);
        continue;
      }
      mkdirSync(join(ctx.p.home, "tp-source-1130"), { recursive: true, mode: 0o700 });
      atomicWrite(file, `LLM_PROVIDER=gemini\nLLM_MODEL=gemini-3.5-flash-lite\nLLM_API_KEY=${clean}\n`, 0o600);
      ctx.host.print(`  received ${clean.length} characters; checking with one genuine Gemini call...`);
      outcome = await probeKey();
      if (!outcome.ok) {
        rmSync(file, { force: true }); // a key the provider did not accept is never kept
        const pe = outcome.r?.providerError;
        ctx.host.print(
          `  Gemini did not accept it: HTTP ${outcome.r?.httpStatus ?? "?"}${pe ? ` ${pe.status ?? ""} ${pe.reasons.join(",")} "${pe.message ?? ""}"` : ` (${outcome.r?.note ?? `probe exit ${outcome.code}`})`}`,
        );
        for (const [name, d] of Object.entries(outcome.r?.diagnosis ?? {}))
          ctx.host.print(
            `    ${name}: HTTP ${d.http ?? "no answer"}${d.error ? ` ${d.error.status ?? ""} ${(d.error.reasons ?? []).join(",")} "${d.error.message ?? ""}"` : " ok"}`,
          );
      }
    }
    if (!outcome?.ok)
      return {
        status: "failed",
        errorClass: "config",
        message: `no usable Gemini key after 3 tries (${outcome?.r?.note ?? "format or provider refused it"}${outcome?.r?.httpStatus ? `, HTTP ${outcome.r.httpStatus}` : ""}); the coordinator profile is unchanged`,
        next: `the AI-driven stages are skipped and mainnet stays S1; to try again later: pnpm ops:deploy retry llm-${net}`,
        outputs: { probe: outcome?.r ?? null },
      };
    const result = outcome.r as NonNullable<typeof outcome.r>;
    const llm = parseEnv(readFileSync(file, "utf8"));
    // The services read the profile at startup. Idle services (no open flow, no pending approval or signature) are
    // stopped here and restarted by the next stage with capacity and readiness measured again.
    let restarted = false;
    if (ctx.host.processes(SERVICE_PATTERN).length) {
      const reason = await stopServices(ctx, net);
      if (reason)
        return {
          status: "awaiting-owner",
          message: `the key works, but the running services cannot be stopped to load it: ${reason}`,
          next: "finish or decline what is open; the key is kept; resume to apply it",
        };
      restarted = true;
    }
    const profile = coordinatorProfile(ctx, net);
    const allowed = ["LLM_PROVIDER", "LLM_MODEL", "LLM_API_KEY", "LLM_BASE_URL"];
    const kept = readFileSync(profile, "utf8")
      .split("\n")
      .filter((l) => l && !/^LLM_(PROVIDER|MODEL|API_KEY|BASE_URL)=/.test(l));
    const added = allowed.filter((k) => llm[k]).map((k) => `${k}=${llm[k]}`);
    atomicWrite(profile, `${[...kept, ...added].join("\n")}\n`, 0o600);
    const check = await ctx.pnpm([
      "ops:check",
      "--role",
      "coordinator",
      "--secrets",
      profile,
      "--descriptor",
      ctx.p.world(net),
    ]);
    if (check.code !== 0)
      return {
        status: "failed",
        errorClass: "config",
        message: "the coordinator profile no longer validates after adding the model",
        next: "tell the agent; do not start the services by hand",
        logTail: tail(check.out),
      };
    if (restarted)
      for (const id of [`services-${net}`, `measure-idle-${net}`, `readiness-${net}`]) {
        const r = ctx.state.stages[id];
        if (r && r.status !== "pending") {
          r.status = "pending";
          r.attempts = 0;
        }
      }
    return {
      status: "done",
      outputs: {
        restartedServices: restarted,
        provider: llm.LLM_PROVIDER,
        model: llm.LLM_MODEL,
        probeModel: result.responseModel ?? null,
        probeResponseId: result.responseId ?? null,
      },
    };
  },
});
