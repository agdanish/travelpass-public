/**
 * Browser demo engine (Pages build, VITE_DEMO=1). It answers the same API the node serves, by replaying runs captured
 * from the real sandbox node (scripts/demo-capture.mjs → scripts/demo-fixture.mjs → fixture.json): local anvil chain,
 * mock HSP, sandbox development keys. Every run pauses at the same human approvals as the node, and the visitor's
 * Approve or Decline picks the branch the node itself produced for that decision. Nothing here reaches a chain, a
 * wallet, HSP or a model; the world reports mode "sandbox", and the shell shows a permanent simulation banner.
 */
import type { Approval, FlowEvent, LedgerRecord } from "../api";
import fixture from "./fixture.json";

type Template = {
  scenario: string;
  final: { state: string; reason: string | null; data: Record<string, unknown> };
  events: (FlowEvent & { t: number })[];
  hspCalls: { tool: string; at: string; ms: number; t: number }[];
  approvals: (Approval & { pauseBefore: number | null; decision?: string })[];
  bundle: unknown;
  record: (LedgerRecord & Record<string, unknown>) | null;
  regulatorOpen: Record<string, unknown> | null;
};
type TemplateName = keyof typeof fixture.templates;
const TEMPLATES = fixture.templates as unknown as Record<TemplateName, Template>;

export type DemoResponse = { status: number; json: unknown };
type Listener = (e: FlowEvent) => void;

const TERMINAL = new Set(["DONE", "REFUSED", "FAILED", "VOIDED", "CANCELLED"]);
/** Real gaps between events, bounded so a run reads at human speed (the node's anvil gaps reach 3 s). */
const pace = (gap: number) => Math.min(900, Math.max(140, gap));

const hex = (bytes: number) => {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};
/** A UUIDv7-shaped id (time-ordered, like the node's). */
function flowId(): string {
  const t = Date.now().toString(16).padStart(12, "0");
  const r = hex(10);
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-7${r.slice(0, 3)}-${((Number.parseInt(r[3] ?? "0", 16) & 3) | 8).toString(16)}${r.slice(4, 7)}-${r.slice(7, 19)}`;
}

/**
 * The captured runs name their chain "HSK Chain": the sandbox node runs the HSK contracts on a local anvil chain. Replayed
 * on a public page, "Pre-cleared on HSK Chain" or "verified by TravelPass on-chain" would read as a live chain record, so
 * the replay names it the sandbox chain. The signed proof bundle is never rewritten (its bytes are verified).
 */
const SIMULATED_CHAIN: [string, string][] = [
  ["verified by TravelPass on-chain", "verified by TravelPass on the sandbox chain"],
  ["on HSK Chain", "on the sandbox chain (simulated HSK)"],
  ["HSK 체인", "샌드박스 체인(모의 HSK)"],
];
const relabel = (v: unknown): unknown =>
  typeof v === "string"
    ? SIMULATED_CHAIN.reduce((s, [from, to]) => s.split(from).join(to), v)
    : Array.isArray(v)
      ? v.map(relabel)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "bundle" ? x : relabel(x)]))
        : v;

function instantiate(name: TemplateName, ids: Record<string, string>): Template {
  let json = JSON.stringify(TEMPLATES[name]);
  for (const [k, v] of Object.entries(ids)) json = json.split(k).join(v);
  return relabel(JSON.parse(json)) as Template;
}

class Run {
  readonly createdAt = new Date().toISOString();
  updatedAt = this.createdAt;
  emitted: FlowEvent[] = [];
  approvals: Approval[] = [];
  idx = 0;
  state = "CREATED";
  reason: string | null = null;
  pending: Approval | null = null;
  record: LedgerRecord | null = null;
  /** Fixed at launch: a decline branch is S1-shaped, but the run keeps its own scenario (PROCURE stays PROCURE). */
  readonly scenario: string;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly engine: Engine,
    readonly id: string,
    readonly ids: Record<string, string>,
    public tpl: Template,
    readonly onEnd?: () => void,
  ) {
    this.scenario = tpl.scenario;
  }

  get terminal() {
    return TERMINAL.has(this.state);
  }

  start(instant = false) {
    if (instant) {
      // Seed history: the whole run at once, every approval approved (the captured branch).
      for (const a of this.tpl.approvals) this.approvals.push(this.decided(a, "approved"));
      while (this.idx < this.tpl.events.length) this.emit(false);
      this.finish();
      return;
    }
    this.next();
  }

  private next() {
    if (this.idx >= this.tpl.events.length) return this.finish();
    const k = this.tpl.approvals.findIndex((a) => a.pauseBefore === this.idx);
    const a = this.tpl.approvals[k];
    if (a && !this.approvals.some((x) => x.id === a.id)) {
      const now = Date.now();
      this.pending = {
        ...strip(a),
        status: "pending",
        createdAt: new Date(now).toISOString(),
        shown: { ...a.shown, quoteExpiresAt: new Date(now + 5 * 60_000).toISOString() },
      };
      this.approvals.push(this.pending);
      this.engine.changed();
      return;
    }
    this.emit(true);
    const gap = (this.tpl.events[this.idx]?.t ?? 0) - (this.tpl.events[this.idx - 1]?.t ?? 0);
    this.timer = setTimeout(() => this.next(), pace(gap));
  }

  private emit(live: boolean) {
    const e = this.tpl.events[this.idx++] as FlowEvent & { t?: number };
    const { t: _t, ...ev } = e;
    const at = new Date().toISOString();
    const out = { ...ev, at } as FlowEvent;
    this.emitted.push(out);
    this.state = out.state;
    this.updatedAt = at;
    if (live) this.engine.broadcast(out);
  }

  private decided(a: Approval & { decision?: string; pauseBefore?: number | null }, status: string): Approval {
    return { ...strip(a), status, decidedAt: new Date().toISOString(), decidedBy: "you (browser demo)" };
  }

  decide(id: string, action: "approve" | "decline"): boolean {
    if (!this.pending || this.pending.id !== id) return false;
    const k = this.tpl.approvals.findIndex((a) => a.id === id);
    const status = action === "approve" ? "approved" : "declined";
    const i = this.approvals.findIndex((a) => a.id === id);
    this.approvals[i] = {
      ...this.approvals[i],
      status,
      decidedAt: new Date().toISOString(),
      decidedBy: "you (browser demo)",
    } as Approval;
    this.pending = null;
    if (action === "decline") {
      // The node's own branch for a decline at this gate (captured separately), continuing from the same point.
      const branch: TemplateName = k === 0 ? "S1-declined" : "S1-declined-presubmit";
      this.tpl = instantiate(branch, this.ids);
    }
    this.engine.changed();
    this.next();
    return true;
  }

  private finish() {
    if (this.timer) clearTimeout(this.timer);
    this.state = this.tpl.final.state;
    this.reason = this.tpl.final.reason;
    if (this.tpl.record) this.record = { ...this.tpl.record, createdAt: this.updatedAt } as LedgerRecord;
    this.engine.changed();
    this.onEnd?.();
  }

  row() {
    return {
      id: this.id,
      scenario: this.scenario,
      state: this.state,
      reason: this.terminal ? this.reason : null,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      data: this.terminal
        ? this.tpl.final.data
        : pick(this.tpl.final.data, ["scenario", "goal", "vendors", "recordId"]),
    };
  }

  detail() {
    const reached = this.tpl.events[Math.max(0, this.idx - 1)]?.t ?? 0;
    return {
      ...this.row(),
      events: this.emitted,
      approvals: this.approvals,
      hspCalls: this.tpl.hspCalls
        .filter((c) => c.t <= reached)
        .map(({ tool, ms }) => ({ tool, at: this.createdAt, ms })),
    };
  }
}

const strip = <T extends Record<string, unknown>>(a: T) => {
  const { pauseBefore: _p, decision: _d, ...rest } = a as T & { pauseBefore?: unknown; decision?: unknown };
  return rest as unknown as Approval;
};
const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

class Engine {
  runs: Run[] = [];
  frozen = false;
  regulatorLog: Record<string, unknown>[] = [];
  private listeners = new Set<Listener>();
  private recorded: Promise<unknown> | null = null;

  constructor() {
    // A short, honest history so the audit and receipt pages are not empty on first visit (the same replays, instantly).
    for (const name of ["S3", "S2", "S1"] as TemplateName[]) this.launch(name, true);
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  broadcast(e: FlowEvent) {
    for (const l of this.listeners) l(e);
  }
  changed() {
    /* pollers (useJson) pick up changes on their next tick */
  }

  launch(name: TemplateName, instant = false, onEnd?: () => void): Run {
    const id = flowId();
    const ids: Record<string, string> = { "{{FLOW}}": id, "{{RECORD}}": `0x${hex(32)}` };
    TEMPLATES[name].approvals.forEach((_, k) => {
      ids[`{{APPROVAL_${k}}}`] = flowId();
    });
    // Decline branches reuse the same placeholders, so their approval ids line up with this run's.
    const run = new Run(this, id, ids, instantiate(name, ids), onEnd);
    this.runs.unshift(run);
    run.start(instant);
    return run;
  }

  world() {
    return this.frozen ? fixture.worldFrozen : fixture.world;
  }

  async handle(method: string, rawPath: string, body: unknown): Promise<DemoResponse> {
    const url = new URL(rawPath, "http://demo.invalid");
    const p = url.pathname;
    const ok = (json: unknown, status = 200) => ({ status, json });
    const no = (status: number, error: string) => ({ status, json: { error } });
    const b = (body ?? {}) as Record<string, unknown>;

    if (method === "GET") {
      if (p === "/health") return ok({ ...fixture.health, demo: true });
      if (p === "/api/world") return ok(this.world());
      if (p === "/api/flows") return ok(this.runs.map((r) => r.row()));
      if (p.startsWith("/api/flows/")) {
        const r = this.runs.find((x) => x.id === decodeURIComponent(p.slice(11)));
        return r ? ok(r.detail()) : no(404, "flow not found in this browser session");
      }
      if (p === "/api/approvals") {
        const all = this.runs.flatMap((r) => r.approvals);
        const status = url.searchParams.get("status");
        return ok(status ? all.filter((a) => a.status === status) : all);
      }
      if (p === "/api/records") return ok(this.runs.filter((r) => r.terminal && r.record).map((r) => r.record));
      if (p === "/api/proof") {
        // The proof page shows the committed recorded snapshot of genuine HSP QA payments, never the simulated runs.
        this.recorded ??= fetch("./proof.json").then((r) => r.json());
        return ok(await this.recorded);
      }
      if (p.startsWith("/api/proof/bundles/")) {
        const r = this.runs.find((x) => x.id === decodeURIComponent(p.slice(19)));
        return r?.terminal && r.state === "DONE" && r.tpl.bundle
          ? ok(r.tpl.bundle)
          : no(404, "no bundle for this flow");
      }
      if (p === "/api/regulator/log") return ok(this.regulatorLog);
      const agent = /^\/a2a\/agents\/([^/]+)\/\.well-known\/agent-card\.json$/.exec(p);
      if (agent) return ok((fixture.agentCards as Record<string, unknown>)[agent[1] ?? ""] ?? null);
      const inst = /^\/a2a\/institutions\/([^/]+)\/\.well-known\/agent-card\.json$/.exec(p);
      if (inst) return ok((fixture.institutionCards as Record<string, unknown>)[inst[1] ?? ""] ?? null);
      return no(404, "not available in the browser demo");
    }

    if (method === "POST") {
      if (p === "/api/flows" || p === "/api/flows/objective") {
        const scenario = p.endsWith("objective") ? "PROCURE" : String(b.scenario ?? "");
        if (scenario === "S1" || scenario === "S2" || scenario === "S3" || scenario === "PROCURE") {
          const name: TemplateName = scenario === "S1" && this.frozen ? "S1-receiving-veto" : scenario;
          return ok({ flowId: this.launch(name).id }, 201);
        }
        if (scenario === "VETO") {
          // The receiving institution freezes its own agent, then the cross-border payment to it is attempted.
          this.frozen = true;
          return ok(
            { flowId: this.launch("S1-receiving-veto", false, () => setTimeout(() => (this.frozen = false), 4000)).id },
            201,
          );
        }
        return no(400, `scenario ${scenario || "(none)"} is not part of the browser demo`);
      }
      const decision = /^\/api\/approvals\/([^/]+)\/(approve|decline)$/.exec(p);
      if (decision) {
        const [, id = "", action] = decision;
        const run = this.runs.find((r) => r.pending?.id === id);
        if (!run) return no(409, "this approval is no longer pending");
        run.decide(id, action as "approve" | "decline");
        return ok({ ok: true });
      }
      const status = /^\/api\/institutions\/([^/]+)\/agents\/([^/]+)\/status$/.exec(p);
      if (status) {
        this.frozen = b.status === "Frozen";
        const base = this.frozen ? fixture.freeze : fixture.unfreeze;
        return ok({ ...base, txHash: `0x${hex(32)}`, blockTime: new Date().toISOString() });
      }
      if (p === "/api/regulator/open") {
        const run = this.runs.find((r) => r.record?.recordId === b.recordId);
        if (!run?.tpl.regulatorOpen) return no(404, "the regulator view of this record was not captured for the demo");
        const view = run.tpl.regulatorOpen as Record<string, unknown>;
        this.regulatorLog.unshift({
          recordId: b.recordId,
          at: new Date().toISOString(),
          who: "Demo Supervisory Authority (fictional)",
          allChecksPass: view.allChecksPass,
          status: view.status,
          outcome: view.status === "Refused" ? "no-private-record" : "opened",
        });
        return ok(view);
      }
      return no(404, "not available in the browser demo");
    }
    return no(405, "method not allowed");
  }
}

let engine: Engine | null = null;
export const demoEngine = () => {
  engine ??= new Engine();
  return engine;
};
