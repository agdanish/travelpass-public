import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { cpus, loadavg, platform, release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { getHeapStatistics } from "node:v8";
import { parseEnvVars, repoRoot, sandboxKeySet } from "@travelpass/config";
import { type FlowEvent, verifyProofBundle } from "@travelpass/core";
import {
  ensureAnvilDeployment,
  type FlowData,
  type Runtime,
  type Services,
  type SignRequest,
  Store,
  startNode,
} from "@travelpass/node";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { recoverAnchor } from "../../services/node/src/anchor-recovery";
import { exportProofBundle } from "../../services/node/src/proof-bundle";
import { verifyProofOnchain } from "../../services/node/src/proof-verifier";
import { signTransportRequest } from "../../services/node/src/signer-transport";
import { startAnvil } from "./anvil";
import { costModel, stageMs, summarize, unionMs } from "./bench-stats";
import { startIsolatedSandbox } from "./isolated-sandbox";

/**
 * LOCAL performance and economics benchmark: anvil + mock HSP only. No live HSP, no public chain, no real keys.
 * Every number in the report is measured in this run; nothing is copied from earlier runs except the recorded
 * mainnet gas price / L1 fee used by the cost model, which is cited by file.
 */
export type BenchConfig = {
  /** Sequential in-process intents (engine capacity, structuring window reset between flows as the test suites do). */
  sequential: number;
  /** Concurrency levels for in-process batches (window reset before each batch). */
  concurrency: number[];
  /** Sequential intents in the isolated topology (no reset: the 3rd sub-limit payment in 120 s must be refused). */
  isolatedSequential: number;
  /** Concurrent intents to one payee in a fresh isolated topology (structuring control under concurrency). */
  isolatedConcurrent: number;
  /** Duplicate direct /sign requests fired per signing request in the signer-concurrency probe. */
  signerDuplicates: number;
  proofIterations: number;
  recoveryIterations: number;
  /** Run the low-memory child (NODE_OPTIONS heap cap) as well. */
  lowMemory: boolean;
  lowMemoryHeapMb: number;
  /** Skip the isolated topology phases (fast test configuration). */
  skipIsolated?: boolean;
  /** Skip the in-process phases. */
  skipInProcess?: boolean;
  /** Extra Node flags for isolated child processes. */
  childNodeArgs?: string[];
};

export const DEFAULT_CONFIG: BenchConfig = {
  sequential: 8,
  concurrency: [4, 10],
  isolatedSequential: 3,
  isolatedConcurrent: 3,
  signerDuplicates: 4,
  proofIterations: 20,
  recoveryIterations: 3,
  lowMemory: true,
  lowMemoryHeapMb: 384,
};

const VENDORS = [
  { vendor: "kowloon", sku: "ev-battery-q4-2026", purpose: "dataset", maxUsd: "0.60" },
  { vendor: "busan", sku: "busan-congestion-slice", purpose: "data-feed", maxUsd: "0.50" },
] as const;
const KOWLOON = VENDORS[0];
const now = () => performance.now();

async function freePort() {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}

// ------------------------------------------------------------------ process resources (Linux /proc)

let clkTck = 100;
try {
  clkTck = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim()) || 100;
} catch {
  /* default */
}
type ProcSample = { pid: number; label: string; rssMiB: number; peakRssMiB: number; cpuS: number };
function readProc(pid: number): ProcSample | null {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const kb = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(status)?.[1] ?? 0);
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
    const label = /esbuild/.test(cmd)
      ? "esbuild (tsx transpiler service)"
      : /anvil/.test(cmd)
        ? "anvil"
        : /institution-serve/.test(cmd)
          ? `institution ${/--institution (\S+)/.exec(cmd)?.[1] ?? "?"}`
          : /signer-serve/.test(cmd)
            ? "payer-signer"
            : cmd.slice(0, 60);
    return {
      pid,
      label,
      rssMiB: round1(kb("VmRSS") / 1024),
      peakRssMiB: round1(kb("VmHWM") / 1024),
      cpuS: round2((Number(f[11]) + Number(f[12])) / clkTck),
    };
  } catch {
    return null;
  }
}
function childProcesses(): ProcSample[] {
  if (platform() !== "linux") return [];
  const out: ProcSample[] = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (ppid !== process.pid) continue;
      const s = readProc(Number(d));
      if (s) out.push(s);
    } catch {
      /* exited */
    }
  }
  return out;
}
const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Samples the coordinator (this process) RSS and the children's /proc counters for one phase. */
function resourceMeter() {
  const cpu0 = process.cpuUsage();
  const t0 = now();
  let peak = process.memoryUsage().rss;
  const childPeak = new Map<number, ProcSample>();
  const tick = () => {
    peak = Math.max(peak, process.memoryUsage().rss);
    for (const c of childProcesses()) childPeak.set(c.pid, c);
  };
  const timer = setInterval(tick, 250);
  timer.unref();
  return {
    stop() {
      tick();
      clearInterval(timer);
      const cpu = process.cpuUsage(cpu0);
      const wallS = (now() - t0) / 1000;
      const children = [...childPeak.values()];
      const coordinatorPeak = round1(peak / 2 ** 20);
      return {
        wallS: round2(wallS),
        coordinator: {
          note: "coordinator runs inside the benchmark process; includes harness overhead",
          peakRssMiB: coordinatorPeak,
          cpuUserS: round2(cpu.user / 1e6),
          cpuSystemS: round2(cpu.system / 1e6),
          cpuUtilPctOfOneCore: round1(((cpu.user + cpu.system) / 1e6 / wallS) * 100),
        },
        children: children.map((c) => ({
          label: c.label,
          peakRssMiB: c.peakRssMiB,
          lastRssMiB: c.rssMiB,
          cpuTotalS: c.cpuS,
        })),
        sumPeakRssMiB: round1(coordinatorPeak + children.reduce((a, c) => a + c.peakRssMiB, 0)),
      };
    },
  };
}

// ------------------------------------------------------------------ instrumentation

type Interval = { cat: "institution" | "anchoring" | "signer" | "hsp"; op: string; t0: number; t1: number };
/** Wraps coordinator-side client methods to time them per flow (measurement only; behaviour unchanged). */
function instrument(rt: Runtime, services: Services) {
  const byFlow = new Map<string, Interval[]>();
  const wrap = (obj: object, method: string, cat: Interval["cat"]) => {
    const o = obj as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const orig = o[method];
    if (typeof orig !== "function") return;
    o[method] = async (...args: unknown[]) => {
      const flowId = rt.flowCtx.getStore()?.flowId ?? "unattributed";
      const t0 = now();
      try {
        return await orig.apply(obj, args);
      } finally {
        const list = byFlow.get(flowId) ?? [];
        list.push({ cat, op: method, t0, t1: now() });
        byFlow.set(flowId, list);
      }
    };
  };
  for (const node of Object.values(services.nodes)) {
    for (const m of ["clear", "consentPayment", "countersignSettlement", "anchorRefusal", "voidRecord"])
      wrap(node, m, "institution");
    wrap(node, "settle", "anchoring");
  }
  wrap(services.payerSigner, "sign", "signer");
  for (const m of ["getOrder", "preparePayment", "estimateFee", "finalizePayment", "submitPayment", "queryPayment"])
    wrap(rt.hsp, m, "hsp");
  return byFlow;
}

// ------------------------------------------------------------------ flows

type World = { rt: Runtime; services: Services; baseUrl: string };
let intentSeq = 0;
async function postIntent(w: World, v: (typeof VENDORS)[number]) {
  const n = ++intentSeq;
  const t0 = now();
  const r = await fetch(`${w.baseUrl}/api/v1/payment-intents`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": `bench-${process.pid}-${n}` },
    body: JSON.stringify({ ...v, reference: `BENCH-${n}` }),
  });
  if (r.status !== 201) throw new Error(`intent rejected ${r.status}: ${await r.text()}`);
  const { intentId } = (await r.json()) as { intentId: string };
  return { id: intentId, t0, acceptMs: now() - t0 };
}
async function finish(w: World, h: { id: string; t0: number; acceptMs: number }) {
  await w.services.runner.done(h.id);
  const f = w.rt.store.getFlow(h.id);
  return {
    id: h.id,
    state: f?.state ?? "MISSING",
    reason: f?.reason ?? null,
    acceptMs: h.acceptMs,
    totalMs: now() - h.t0,
    vendor: (f?.data as FlowData | undefined)?.intent?.vendor ?? null,
  };
}
type FlowResult = Awaited<ReturnType<typeof finish>>;

const STAGES: [string, string | ((e: FlowEvent) => boolean), string | ((e: FlowEvent) => boolean)][] = [
  ["discovery+selection", "CREATED", "OFFER_SELECTED"],
  ["terms (vendor HSP order + registry checks)", "OFFER_SELECTED", "TERMS_VERIFIED"],
  ["clearance total (TR exchange + screening + co-signed attest)", "TERMS_VERIFIED", "PRECLEARED"],
  ["clearance: Travel Rule exchange", "TR_REQUESTED", "TR_RESPONDED"],
  ["clearance: originator screening", "TR_RESPONDED", "SCREENED"],
  ["clearance: co-signed attest on HSK", "SCREENED", "PRECLEARED"],
  ["HSP prepare + verify-before-sign", "PRECLEARED", "PAYMENT_PREPARED"],
  ["fee check + institutional exact-payment consent", "PAYMENT_PREPARED", "AWAITING_SIGN_APPROVAL"],
  [
    "pre-sign approval (auto mode)",
    "AWAITING_SIGN_APPROVAL",
    (e) => e.proof?.kind === "approval" && e.state === "AWAITING_SIGN_APPROVAL",
  ],
  [
    "consent re-check + payer signing",
    (e) => e.proof?.kind === "approval" && e.state === "AWAITING_SIGN_APPROVAL",
    "SIGNED",
  ],
  ["finalize + pre-submit approval + submit", "SIGNED", "SUBMITTED"],
  ["settlement confirmation (mock HSP + own on-chain check)", "SUBMITTED", "PAYMENT_CONFIRMED"],
  ["settlement anchoring (countersign + settle on HSK)", "PAYMENT_CONFIRMED", "SETTLED"],
  ["delivery", "SETTLED", "DONE"],
  ["end-to-end (created to done)", "CREATED", "DONE"],
];

function stageLatency(rt: Runtime, ids: string[]) {
  const out: Record<string, ReturnType<typeof summarize>> = {};
  for (const [name, from, to] of STAGES) {
    const xs: number[] = [];
    for (const id of ids) {
      const ms = stageMs(rt.store.events(id) as (FlowEvent & { state: string })[], from as never, to as never);
      if (ms !== null) xs.push(ms);
    }
    out[name] = summarize(xs);
  }
  return out;
}

function attribution(byFlow: Map<string, Interval[]>, rt: Runtime, ids: string[]) {
  const shares: Record<string, number[]> = { institution: [], anchoring: [], signer: [], hsp: [], e2e: [] };
  const ops: Record<string, number[]> = {};
  for (const id of ids) {
    const ev = rt.store.events(id);
    const e2e = stageMs(ev as never, "CREATED", "DONE");
    const list = byFlow.get(id) ?? [];
    if (e2e === null || !list.length) continue;
    shares.e2e?.push(e2e);
    for (const cat of ["institution", "anchoring", "signer", "hsp"] as const)
      shares[cat]?.push(unionMs(list.filter((i) => i.cat === cat).map((i) => [i.t0, i.t1])));
    for (const i of list) {
      const key = `${i.cat}:${i.op}`;
      ops[key] = [...(ops[key] ?? []), i.t1 - i.t0];
    }
  }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const e2e = mean(shares.e2e ?? []);
  return {
    flows: shares.e2e?.length ?? 0,
    meanEndToEndMs: round1(e2e),
    meanMsPerFlow: Object.fromEntries(
      (["institution", "anchoring", "signer", "hsp"] as const).map((c) => [c, round1(mean(shares[c] ?? []))]),
    ),
    shareOfEndToEndPct: Object.fromEntries(
      (["institution", "anchoring", "signer", "hsp"] as const).map((c) => [
        c,
        e2e ? round1((mean(shares[c] ?? []) / e2e) * 100) : null,
      ]),
    ),
    perCallMs: Object.fromEntries(Object.entries(ops).map(([k, v]) => [k, summarize(v)])),
  };
}

const gasRows: { kind: string; gas: number; topology: string }[] = [];
async function collectGas(rt: Runtime, ids: string[], topology: string) {
  for (const id of ids) {
    const f = rt.store.getFlow(id)?.data as FlowData | undefined;
    const txs = [...(f?.txs ?? [])];
    if (f?.anchorRecovery?.settleTxHash)
      txs.push({ kind: "settle (anchor recovery)", hash: f.anchorRecovery.settleTxHash, chainId: rt.ledger.chainId });
    for (const tx of txs) {
      const r = await rt.ledger.pub.getTransactionReceipt({ hash: tx.hash });
      gasRows.push({ kind: tx.kind, gas: Number(r.gasUsed), topology });
    }
  }
}

function tally(results: FlowResult[]) {
  const byState: Record<string, number> = {};
  const reasons: Record<string, number> = {};
  for (const r of results) {
    byState[r.state] = (byState[r.state] ?? 0) + 1;
    if (r.reason) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  }
  return { attempted: results.length, settled: byState.DONE ?? 0, byState, reasons };
}

// ------------------------------------------------------------------ in-process topology

async function startInProcess() {
  const anvil = await startAnvil(await freePort());
  const root = mkdtempSync(join(tmpdir(), "tp-bench-"));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "");
  const keys = sandboxKeySet();
  const deployment = await ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl: "http://127.0.0.1:0", root });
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
  return {
    ...node,
    stop: async () => {
      await node.close();
      anvil.stop();
    },
  };
}
/** The same test-only reset the integration suites use: clears the 120 s structuring window between batches. */
const resetWindow = (rt: Runtime) => rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");

async function inProcessPhase(cfg: BenchConfig, log: (s: string) => void) {
  const meter = resourceMeter();
  const t0 = now();
  const sb = await startInProcess();
  const startupMs = now() - t0;
  const byFlow = instrument(sb.rt, sb.services);
  try {
    log(`in-process: sequential ${cfg.sequential}`);
    const seq: FlowResult[] = [];
    const seqT0 = now();
    for (let i = 0; i < cfg.sequential; i++) {
      resetWindow(sb.rt);
      seq.push(await finish(sb, await postIntent(sb, VENDORS[i % 2] as (typeof VENDORS)[number])));
    }
    const seqWallS = (now() - seqT0) / 1000;
    const batches = [];
    const allIds = seq.map((r) => r.id);
    for (const c of cfg.concurrency) {
      log(`in-process: concurrent ${c}`);
      resetWindow(sb.rt);
      const bt0 = now();
      const handles = await Promise.all(
        Array.from({ length: c }, (_, i) => postIntent(sb, VENDORS[i % 2] as (typeof VENDORS)[number])),
      );
      const res = await Promise.all(handles.map((h) => finish(sb, h)));
      const wallS = (now() - bt0) / 1000;
      allIds.push(...res.map((r) => r.id));
      batches.push({
        concurrency: c,
        ...tally(res),
        wallS: round2(wallS),
        settledPerMinute: round1((res.filter((r) => r.state === "DONE").length / wallS) * 60),
        perFlowTotalMs: summarize(res.map((r) => r.totalMs)),
        stageLatencyMs: stageLatency(
          sb.rt,
          res.filter((r) => r.state === "DONE").map((r) => r.id),
        ),
      });
    }
    // Anchor recovery: settle() fails before reaching the ledger (payment confirmed, record still Cleared).
    log(`in-process: anchor recovery x${cfg.recoveryIterations}`);
    const recovery = { dryRunMs: [] as number[], executeMs: [] as number[], outcomes: [] as string[] };
    const hangang = sb.services.nodes["HANGANG-KR"] as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    for (let i = 0; i < cfg.recoveryIterations; i++) {
      resetWindow(sb.rt);
      const real = hangang.settle as (...a: unknown[]) => Promise<unknown>;
      let failed = false;
      hangang.settle = async (...a: unknown[]) => {
        if (!failed) {
          failed = true;
          throw new Error("bench: ledger unavailable before write");
        }
        return real(...a);
      };
      try {
        const h = await postIntent(sb, KOWLOON);
        const r = await finish(sb, h);
        if (r.state !== "FAILED") throw new Error(`recovery setup expected FAILED, got ${r.state}`);
        const d0 = now();
        const dry = await recoverAnchor(sb.rt, sb.services.nodes, r.id, { fromBlock: 0n });
        recovery.dryRunMs.push(now() - d0);
        const e0 = now();
        const done = await recoverAnchor(sb.rt, sb.services.nodes, r.id, {
          execute: true,
          fromBlock: 0n,
          confirmRecordId: dry.plan?.recordId ?? "",
          confirmPlanHash: dry.planHash ?? "",
        });
        recovery.executeMs.push(now() - e0);
        const recordId = (sb.rt.store.getFlow(r.id)?.data as FlowData | undefined)?.recordId;
        if (!recordId) throw new Error("recovery flow missing");
        const rec = await sb.rt.ledger.ledger.getRecord(recordId);
        recovery.outcomes.push(`${dry.status}->${done.status} (ledger ${rec.status})`);
        allIds.push(r.id);
      } finally {
        hangang.settle = real;
      }
    }
    await collectGas(sb.rt, allIds, "in-process");
    const doneIds = allIds.filter((id) => sb.rt.store.getFlow(id)?.state === "DONE");
    return {
      topology: "in-process: coordinator, both institutions and the sandbox payer signer in one Node process + anvil",
      startupMs: Math.round(startupMs),
      sequential: {
        ...tally(seq),
        wallS: round2(seqWallS),
        settledPerMinute: round1((seq.filter((r) => r.state === "DONE").length / seqWallS) * 60),
        intentAcceptMs: summarize(seq.map((r) => r.acceptMs)),
        perFlowTotalMs: summarize(seq.map((r) => r.totalMs)),
        stageLatencyMs: stageLatency(
          sb.rt,
          seq.filter((r) => r.state === "DONE").map((r) => r.id),
        ),
      },
      concurrent: batches,
      authorizationOverhead: attribution(byFlow, sb.rt, doneIds),
      anchorRecovery: {
        method:
          "settle() made to fail once before the ledger write (as in test/integration/anchor-recovery.test.ts); recoverAnchor dry run, then execute with the dry run's record id and plan hash",
        iterations: recovery.outcomes.length,
        outcomes: recovery.outcomes,
        dryRunMs: summarize(recovery.dryRunMs),
        executeMs: summarize(recovery.executeMs),
      },
      resources: meter.stop(),
    };
  } finally {
    await sb.stop();
  }
}

// ------------------------------------------------------------------ isolated topology

type Isolated = Awaited<ReturnType<typeof startIsolatedSandbox>>;

async function isolatedSequentialPhase(cfg: BenchConfig, log: (s: string) => void) {
  const meter = resourceMeter();
  const t0 = now();
  const sb = await startIsolatedSandbox({}, {}, undefined, { nodeArgs: cfg.childNodeArgs ?? [] });
  const startupMs = now() - t0;
  const byFlow = instrument(sb.rt, sb.services);
  try {
    log(`isolated: sequential ${cfg.isolatedSequential} to one payee`);
    const res: FlowResult[] = [];
    const st0 = now();
    for (let i = 0; i < cfg.isolatedSequential; i++) res.push(await finish(sb, await postIntent(sb, KOWLOON)));
    const wallS = (now() - st0) / 1000;
    const done = res.filter((r) => r.state === "DONE").map((r) => r.id);
    const proof = done[0] ? await proofPhase(sb, done[0], cfg.proofIterations, log) : null;
    await collectGas(
      sb.rt,
      res.map((r) => r.id),
      "isolated",
    );
    return {
      topology:
        "isolated: coordinator (this process) + HANGANG-KR and HARBOUR-HK institution processes + payer-signer process + anvil; owner device simulated by the harness",
      startupMs: Math.round(startupMs),
      sequential: {
        ...tally(res),
        sequence: res.map((r) => `${r.state}${r.reason ? `:${r.reason}` : ""}`),
        wallS: round2(wallS),
        perFlowTotalMs: summarize(res.filter((r) => r.state === "DONE").map((r) => r.totalMs)),
        refusalTotalMs: summarize(res.filter((r) => r.state !== "DONE").map((r) => r.totalMs)),
        stageLatencyMs: stageLatency(sb.rt, done),
      },
      authorizationOverhead: attribution(byFlow, sb.rt, done),
      proof,
      resources: meter.stop(),
      heapLimitMiB: Math.round(getHeapStatistics().heap_size_limit / 2 ** 20),
    };
  } finally {
    await sb.stop();
  }
}

async function proofPhase(sb: Isolated, flowId: string, n: number, log: (s: string) => void) {
  log(`proof: export/verify x${n}`);
  const gen: number[] = [];
  const http: number[] = [];
  const offline: number[] = [];
  const onchain: number[] = [];
  let bytes = 0;
  let version: unknown = null;
  let offlineOk = true;
  let onchainOk = true;
  let checks = 0;
  const trust = {
    principalSigner: sb.rt.address("principalMirae"),
    ownerApprover: sb.ownerApprover.address,
    ledger: {
      chainId: sb.rt.ledger.chainId,
      registry: sb.rt.ledger.deployment.registry as Address,
      address: sb.rt.ledger.deployment.ledger as Address,
      pub: sb.rt.ledger.pub,
    },
    settlement: { chainId: sb.rt.settlement.chainId, pub: sb.rt.settlement.pub },
  };
  for (let i = 0; i < n; i++) {
    let t = now();
    const bundle = await exportProofBundle(sb.rt, sb.services.nodes, flowId);
    gen.push(now() - t);
    t = now();
    const r = await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`);
    const text = await r.text();
    http.push(now() - t);
    bytes = Buffer.byteLength(text);
    version = (bundle as { v?: unknown }).v;
    t = now();
    const off = await verifyProofBundle(JSON.parse(text));
    offline.push(now() - t);
    offlineOk &&= off.ok;
    t = now();
    const on = await verifyProofOnchain(JSON.parse(text), trust);
    onchain.push(now() - t);
    onchainOk &&= on.ok;
    checks = on.checks.length;
  }
  return {
    bundleVersion: version,
    bundleBytes: bytes,
    iterations: n,
    exportInProcessMs: summarize(gen),
    exportOverHttpMs: summarize(http),
    verifyOfflineMs: summarize(offline),
    verifyOnchainMs: summarize(onchain),
    allOfflineOk: offlineOk,
    allOnchainOk: onchainOk,
    onchainChecks: checks,
    note: "export includes the authenticated session read from the HANGANG-KR process and registry reads at the observed block; on-chain verification reads anvil",
  };
}

async function isolatedConcurrentPhase(cfg: BenchConfig, log: (s: string) => void) {
  log(`isolated: ${cfg.isolatedConcurrent} concurrent intents to one payee (structuring under concurrency)`);
  const meter = resourceMeter();
  const sb = await startIsolatedSandbox({}, {}, undefined, { nodeArgs: cfg.childNodeArgs ?? [] });
  try {
    const t0 = now();
    const handles = await Promise.all(Array.from({ length: cfg.isolatedConcurrent }, () => postIntent(sb, KOWLOON)));
    const res = await Promise.all(handles.map((h) => finish(sb, h)));
    const wallS = (now() - t0) / 1000;
    await collectGas(
      sb.rt,
      res.map((r) => r.id),
      "isolated",
    );
    const settled = res.filter((r) => r.state === "DONE").length;
    return {
      ...tally(res),
      wallS: round2(wallS),
      perFlowTotalMs: summarize(res.map((r) => r.totalMs)),
      expectedBySequentialRule: `at most 2 of ${cfg.isolatedConcurrent} (3rd sub-limit payment to one payee within 120 s is STRUCTURING)`,
      structuringHeldUnderConcurrency: settled <= 2,
      resources: meter.stop(),
    };
  } finally {
    await sb.stop();
  }
}

async function signerPhase(cfg: BenchConfig, log: (s: string) => void) {
  log("isolated: signer concurrency and budget safety");
  const dailyBudgetRaw = 600_000n; // room for exactly one ~0.50 USD payment
  const sb = await startIsolatedSandbox({}, { dailyBudgetRaw }, undefined, { nodeArgs: cfg.childNodeArgs ?? [] });
  try {
    const profile = parseEnv(readFileSync(join(sb.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), "utf8"));
    const client = privateKeyToAccount(profile.PAYER_SIGNER_CLIENT_KEY as Hex);
    const direct = async (req: unknown) => {
      const body = JSON.stringify(req);
      const headers = await signTransportRequest(client, {
        audience: profile.PAYER_SIGNER_TRANSPORT_ADDRESS as Address,
        method: "POST",
        path: "/sign",
        body,
      });
      const t0 = now();
      const r = await fetch(new URL("/sign", sb.signerEndpoint), {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });
      const j = (await r.json()) as { status: string; code?: string; signature?: Hex; signingDigest?: Hex };
      return { ms: now() - t0, http: r.status, ...j };
    };
    const captured: SignRequest[] = [];
    const responses: Awaited<ReturnType<typeof direct>>[] = [];
    const duplicates: Promise<void>[] = [];
    const signer = sb.services.payerSigner;
    const orig = signer.sign.bind(signer);
    (signer as { sign: typeof signer.sign }).sign = async (req, o) => {
      captured.push(JSON.parse(JSON.stringify(req)) as SignRequest);
      // A compromised or retrying coordinator fires duplicates of the same request concurrently.
      for (let k = 0; k < cfg.signerDuplicates; k++)
        duplicates.push(
          (async () => {
            for (let n = 0; n < 60; n++) {
              const r = await direct(req);
              responses.push(r);
              if (r.status !== "approval-required") return;
              await new Promise((res) => setTimeout(res, 100));
            }
          })(),
        );
      return orig(req, o);
    };
    const handles = await Promise.all([postIntent(sb, KOWLOON), postIntent(sb, KOWLOON)]);
    const res = await Promise.all(handles.map((h) => finish(sb, h)));
    await Promise.all(duplicates);
    await collectGas(
      sb.rt,
      res.map((r) => r.id),
      "isolated",
    );
    // Per-payment ceiling: a request above the signer's own ceiling (value and token_total_raw raised together).
    let perPayment: string | null = null;
    const base = captured[0];
    if (base) {
      const over = structuredClone(base);
      over.prepared.eip712.message.value = "2000000";
      over.prepared.tokenTotalRaw = "2000000";
      const r = await direct(over);
      perPayment = `${r.http} ${r.status}:${r.code ?? ""}`;
    }
    const issued = (await (await fetch(new URL("/issued", sb.signerEndpoint))).json()) as {
      signingDigest: Hex;
      nonce: Hex;
      valueRaw: string;
    }[];
    const health = (await (await fetch(new URL("/health", sb.signerEndpoint))).json()) as {
      issuedSignatures: number;
      spentTodayRaw: string;
      refusals: string[];
    };
    const sigsByDigest = new Map<string, Set<string>>();
    for (const r of responses)
      if (r.status === "signed" && r.signingDigest && r.signature)
        (sigsByDigest.get(r.signingDigest) ?? sigsByDigest.set(r.signingDigest, new Set()).get(r.signingDigest))?.add(
          r.signature,
        );
    const issuedSum = issued.reduce((a, i) => a + BigInt(i.valueRaw), 0n);
    const assertions = {
      issuedSumWithinDailyBudget: issuedSum <= dailyBudgetRaw,
      spentTodayWithinDailyBudget: BigInt(health.spentTodayRaw) <= dailyBudgetRaw,
      uniqueDigests: new Set(issued.map((i) => i.signingDigest)).size === issued.length,
      uniqueNonces: new Set(issued.map((i) => i.nonce)).size === issued.length,
      oneSignaturePerDigest: [...sigsByDigest.values()].every((s) => s.size === 1),
      perPaymentCeilingRefused: perPayment?.includes("BUDGET_EXCEEDED") ?? false,
      atMostOnePaymentSettled: res.filter((r) => r.state === "DONE").length <= 1,
    };
    const verifyMs = responses.map((r) => r.ms);
    return {
      config: {
        dailyBudgetRaw: dailyBudgetRaw.toString(),
        maxPerPaymentRaw: "1100000",
        concurrentFlows: 2,
        duplicateDirectRequestsPerSign: cfg.signerDuplicates,
      },
      flows: res.map((r) => `${r.state}${r.reason ? `:${r.reason}` : ""}`),
      directRequests: responses.length,
      directResponseCounts: responses.reduce<Record<string, number>>((m, r) => {
        const k = `${r.status}${r.code ? `:${r.code}` : ""}`;
        m[k] = (m[k] ?? 0) + 1;
        return m;
      }, {}),
      directSignRoundTripMs: summarize(verifyMs),
      issuedSignatures: health.issuedSignatures,
      issuedSumRaw: issuedSum.toString(),
      spentTodayRaw: health.spentTodayRaw,
      perPaymentProbe: perPayment,
      assertions,
      allAssertionsHold: Object.values(assertions).every(Boolean),
    };
  } finally {
    await sb.stop();
  }
}

// ------------------------------------------------------------------ environment, low memory, cost

function environment() {
  const git = (args: string[]) => {
    try {
      return execFileSync("git", args, { cwd: repoRoot(), encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  };
  let anvilVersion: string | null = null;
  try {
    anvilVersion =
      execFileSync(process.env.ANVIL_BIN ?? "anvil", ["--version"], { encoding: "utf8" }).split("\n")[0] ?? null;
  } catch {
    /* unknown */
  }
  let swapMiB: number | null = null;
  try {
    swapMiB = Math.round(Number(/SwapTotal:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))?.[1] ?? 0) / 1024);
  } catch {
    /* non-linux */
  }
  return {
    cpuModel: cpus()[0]?.model ?? "unknown",
    logicalCores: cpus().length,
    ramMiB: Math.round(totalmem() / 2 ** 20),
    swapMiB,
    os: `${platform()} ${release()}`,
    node: process.version,
    anvil: anvilVersion,
    commit: git(["rev-parse", "HEAD"]),
    workingTreeDirty: (git(["status", "--porcelain"]) ?? "") !== "",
    loadAverageAtStart: loadavg().map(round2),
    note: "Shared machine: other workloads may run concurrently; treat absolute latencies as indicative and compare p50/p95 spread.",
  };
}

async function lowMemoryChild(cfg: BenchConfig, log: (s: string) => void) {
  const out = join(mkdtempSync(join(tmpdir(), "tp-bench-low-")), "low.json");
  const flag = `--max-old-space-size=${cfg.lowMemoryHeapMb}`;
  log(`low-memory child: NODE_OPTIONS=${flag} (children get the same flag)`);
  const t0 = now();
  const code = await new Promise<number>((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/bench.ts", "--low-memory-child", "--out", out], {
      cwd: repoRoot(),
      env: { ...process.env, NODE_OPTIONS: flag },
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.on("exit", (c) => resolve(c ?? 1));
  });
  if (code !== 0) return { ok: false, exitCode: code, heapCapMiB: cfg.lowMemoryHeapMb };
  return {
    ok: true,
    heapCapMiB: cfg.lowMemoryHeapMb,
    wallS: round2((now() - t0) / 1000),
    ...(JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown>),
  };
}

/** Child entry for the low-memory run: one isolated topology, 2 settled payments + structuring refusal + proof. */
export async function runLowMemoryChild(out: string) {
  const cap = Number(/--max-old-space-size=(\d+)/.exec(process.env.NODE_OPTIONS ?? "")?.[1] ?? 0);
  const r = await isolatedSequentialPhase(
    {
      ...DEFAULT_CONFIG,
      isolatedSequential: 3,
      proofIterations: 3,
      childNodeArgs: cap ? [`--max-old-space-size=${cap}`] : [],
    },
    (s) => console.log(`  [low-memory] ${s}`),
  );
  writeFileSync(
    out,
    JSON.stringify({
      heapLimitMiBObservedInCoordinator: r.heapLimitMiB,
      sequence: r.sequential.sequence,
      settled: r.sequential.settled,
      perFlowTotalMs: r.sequential.perFlowTotalMs,
      proofVerifiedOnchain: r.proof?.allOnchainOk ?? null,
      resources: r.resources,
    }),
  );
}

function gasSummary() {
  const kinds = [...new Set(gasRows.map((r) => r.kind))];
  return Object.fromEntries(
    kinds.map((k) => {
      const xs = gasRows.filter((r) => r.kind === k).map((r) => r.gas);
      return [k, { samples: xs.length, min: Math.min(...xs), median: summarize(xs)?.p50, max: Math.max(...xs) }];
    }),
  );
}

export async function runBench(cfg: BenchConfig, log: (s: string) => void = console.log) {
  gasRows.length = 0;
  const started = new Date().toISOString();
  const env = environment();
  const t0 = now();
  const inProcess = cfg.skipInProcess ? null : await inProcessPhase(cfg, log);
  const isolated = cfg.skipIsolated ? null : await isolatedSequentialPhase(cfg, log);
  const isolatedConcurrent = cfg.skipIsolated ? null : await isolatedConcurrentPhase(cfg, log);
  const signer = cfg.skipIsolated ? null : await signerPhase(cfg, log);
  const lowMemory = cfg.lowMemory ? await lowMemoryChild(cfg, log) : null;
  const gas = gasSummary();
  const budgetFile = "docs/research/funding/hsk-mainnet-budget-2026-11-28-t76.json";
  // The recorded fee inputs sit in the private funding research (which also holds the owner's funding budget), so the
  // sanitized public export withholds the file: there the cost model says it is unavailable instead of inventing a price.
  const budgetPath = join(repoRoot(), budgetFile);
  const budget = existsSync(budgetPath)
    ? (JSON.parse(readFileSync(budgetPath, "utf8")) as {
        gasPriceWei: string;
        gasPriceSource: string;
        generatedAt: string;
        lines: { operation: string; gas: string; additionalFees?: { l1FeeWei: string | null } }[];
      })
    : null;
  const measured: Record<string, number> = {};
  for (const k of ["attest", "settle", "refuse", "void"]) {
    const g = (gas as Record<string, { max: number }>)[k];
    if (g) measured[k] = g.max; // worst case observed
  }
  const paths: Record<string, string[]> = {};
  if (measured.attest && measured.settle) paths["settled payment (attest + settle)"] = ["attest", "settle"];
  if (measured.refuse) paths["refusal anchored before clearance (refuse)"] = ["refuse"];
  if (measured.attest && measured.void) paths["voided after clearance (attest + void)"] = ["attest", "void"];
  return {
    schema: "travelpass/benchmarks/v1",
    measuredAt: started,
    durationS: round2((now() - t0) / 1000),
    scope:
      "LOCAL ONLY: anvil (chain 31337) + mock HSP with accelerated progression (safe after 250 ms) and auto approvals. No live HSP, no public chain write, no real key. Prototype overhead, not a production or live-network latency claim.",
    environment: env,
    config: cfg,
    inProcess,
    isolated,
    isolatedConcurrent,
    signer,
    lowMemory,
    gasFromReceipts: {
      note: "gasUsed from executed local anvil receipts of this run (max used in the cost model). 'settlement' is the token transfer on the settlement chain, paid by the HSP gateway in production, not by TravelPass.",
      byKind: gas,
    },
    costModel: budget
      ? {
          gasPriceWei: budget.gasPriceWei,
          gasPriceSource: `${budget.gasPriceSource} (recorded in ${budgetFile}, generated ${budget.generatedAt})`,
          l1FeeSource: `representative read-only HSK mainnet L1-fee oracle quotes per operation in ${budgetFile} (unsigned synthetic bytes)`,
          measuredGasUsed: measured,
          perPath: Object.keys(paths).length ? costModel(measured, budget, paths) : null,
          fiat: "not computed: cost_fiat = totalHsk x P, where P is a fiat price per HSK supplied and sourced by the reader",
        }
      : {
          unavailable: `not computed: the recorded fee inputs (${budgetFile}) are private funding research, absent from this checkout`,
          measuredGasUsed: measured,
          perPath: null,
        },
  };
}
