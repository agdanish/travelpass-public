import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Paths, StageDef } from "./context";
import type { Host } from "./host";
import { atomicWrite, type DeployState, type StageRecord } from "./state";

/**
 * Machine-readable status (status.json), a compact human report (STATUS.md) and per-stage diagnostic packets. Every
 * file is built from stage records only (public facts: SHAs, addresses, transaction hashes, exit codes, sanitized
 * log tails) and passes through the sanitizer again before it is written.
 */
export function statusObject(state: DeployState, stages: StageDef[]) {
  const rows = stages.map((s) => {
    const r = state.stages[s.id];
    return {
      id: s.id,
      title: s.title,
      phase: s.phase,
      runbook: s.runbook,
      kind: s.kind,
      status: r?.status ?? "pending",
      attempts: r?.attempts ?? 0,
      startedAt: r?.startedAt ?? null,
      endedAt: r?.endedAt ?? null,
      exitCode: r?.exitCode ?? null,
      releaseSha: r?.releaseSha ?? null,
      error: r?.error ?? null,
      approval: r?.approval
        ? {
            status: r.approval.status,
            code: r.approval.status === "requested" ? r.approval.code : undefined,
            expiresAt: r.approval.expiresAt,
            summary: r.approval.summary,
          }
        : null,
      txs: r?.txs ?? [],
      evidence: r?.evidence ?? [],
      outputs: publicOutputs(r),
      nextSafeAction: r?.nextSafeAction ?? "",
    };
  });
  const current = rows.find((r) => !["done", "skipped"].includes(r.status) && r.kind !== "owner") ?? null;
  return {
    schema: "travelpass.ops-deploy.status/1",
    runId: state.runId,
    releaseSha: state.releaseSha,
    mode: state.mode,
    updatedAt: state.updatedAt,
    counts: count(rows.map((r) => r.status)),
    current: current
      ? { id: current.id, status: current.status, title: current.title, next: current.nextSafeAction }
      : null,
    pendingApproval: rows.find((r) => r.status === "awaiting-approval")?.approval ?? null,
    ownerActions: rows.filter((r) => r.status === "awaiting-owner").map((r) => ({ id: r.id, next: r.nextSafeAction })),
    mainnetBudget: state.mainnetBudget,
    stages: rows,
    recentEvents: state.events.slice(-40),
  };
}

const PUBLIC_OUTPUT_KEYS = /^(logTail|health|roles|wallets|reasons|preflightReasons|recoveryPlan|plan|report)$/;
function publicOutputs(r: StageRecord | undefined) {
  if (!r) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r.outputs))
    out[k] = PUBLIC_OUTPUT_KEYS.test(k) && typeof v === "string" ? v.slice(-2000) : v;
  return out;
}

const count = (xs: string[]) => {
  const out: Record<string, number> = {};
  for (const x of xs) out[x] = (out[x] ?? 0) + 1;
  return out;
};

export function statusText(state: DeployState, stages: StageDef[]) {
  const s = statusObject(state, stages);
  const icon: Record<string, string> = {
    done: "✓",
    skipped: "–",
    failed: "✗",
    uncertain: "?",
    "awaiting-approval": "◆",
    "awaiting-owner": "◇",
    running: "…",
    blocked: "·",
    pending: " ",
  };
  const lines = [
    `TravelPass deployment controller · release ${state.releaseSha.slice(0, 12)} · run ${state.runId.slice(0, 8)} · ${state.mode}`,
    `updated ${state.updatedAt}`,
    "",
    ...s.stages.map((r) => `${icon[r.status] ?? " "} ${r.id.padEnd(22)} ${r.status.padEnd(18)} ${r.title}`),
    "",
    s.current
      ? `NOW: ${s.current.id} (${s.current.status}) - ${s.current.next || s.current.title}`
      : "NOW: every automated stage is complete",
    ...(s.pendingApproval
      ? [
          `APPROVAL WAITING: ${String(s.pendingApproval.summary.operation)} · code ${s.pendingApproval.code ?? ""} · valid until ${s.pendingApproval.expiresAt}`,
        ]
      : []),
    ...s.ownerActions.map((a) => `OWNER: ${a.id}: ${a.next}`),
  ];
  return lines.join("\n");
}

export function writeReports(host: Host, p: Paths, state: DeployState, stages: StageDef[]) {
  mkdirSync(p.reportDir, { recursive: true, mode: 0o700 });
  atomicWrite(
    join(p.reportDir, "status.json"),
    host.redact(`${JSON.stringify(statusObject(state, stages), null, 2)}\n`),
  );
  atomicWrite(join(p.reportDir, "STATUS.md"), host.redact(`\`\`\`\n${statusText(state, stages)}\n\`\`\`\n`));
}

export function writeDiagnostics(host: Host, p: Paths, state: DeployState, def: StageDef, rec: StageRecord) {
  const res = host.resources();
  const logs = join(p.stateDir, "logs");
  const recentLogs: Record<string, string> = {};
  if (existsSync(logs)) {
    const files = readdirSync(logs)
      .filter((f) => f.startsWith(def.id))
      .sort((a, b) => statSync(join(logs, b)).mtimeMs - statSync(join(logs, a)).mtimeMs)
      .slice(0, 3);
    for (const f of files) recentLogs[f] = readFileSync(join(logs, f), "utf8").split("\n").slice(-60).join("\n");
  }
  const packet = {
    schema: "travelpass.ops-deploy.diagnostics/1",
    at: host.now().toISOString(),
    errorClass: rec.error?.class ?? rec.status,
    message: rec.error?.message ?? null,
    releaseSha: state.releaseSha,
    stage: {
      id: def.id,
      title: def.title,
      runbook: def.runbook,
      kind: def.kind,
      status: rec.status,
      attempts: rec.attempts,
    },
    recovery: rec.recovery ?? null,
    pendingTransactions: rec.txs,
    outputs: publicOutputs(rec),
    services: host
      .processes(/(institution-serve|signer-serve|vendor-serve|coordinator-serve)\.ts/)
      .map((x) => ({ pid: x.pid, rssMiB: x.rssMiB, cmd: x.cmd.replace(/--secrets \S+/g, "--secrets <profile>") })),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    resources: res,
    recentLogs,
    suggestedNextAction: rec.nextSafeAction,
  };
  mkdirSync(join(p.reportDir, "diagnostics"), { recursive: true, mode: 0o700 });
  atomicWrite(join(p.reportDir, "diagnostics", `${def.id}.json`), host.redact(`${JSON.stringify(packet, null, 2)}\n`));
}
