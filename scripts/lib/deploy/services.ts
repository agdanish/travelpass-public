import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx, Net } from "./context";

/**
 * The five live roles, launched exactly as DEPLOYMENT_COMMAND_CENTRE step F does: `node --import tsx` in windows of
 * the tmux session `tp`, each with its own credential file, logging to <profiles>/<role>.log. The coordinator starts
 * last because it pins every service's identity at startup. The controller only reads /health; it never calls an
 * authenticated endpoint here.
 */
export const SERVICE_PATTERN = /(institution-serve|signer-serve|vendor-serve|coordinator-serve)\.ts/;
export const SESSION = "tp";

export type Role = { name: string; component: string; args: (s: string, w: string) => string[] };
export const ROLES: Role[] = [
  {
    name: "hangang",
    component: "HANGANG-KR",
    args: (s, w) => [
      "scripts/institution-serve.ts",
      "--institution",
      "HANGANG-KR",
      "--descriptor",
      w,
      "--secrets",
      `${s}/HANGANG-KR/.env.local`,
      "--store",
      `${s}/HANGANG-KR/institution.db`,
    ],
  },
  {
    name: "harbour",
    component: "HARBOUR-HK",
    args: (s, w) => [
      "scripts/institution-serve.ts",
      "--institution",
      "HARBOUR-HK",
      "--descriptor",
      w,
      "--secrets",
      `${s}/HARBOUR-HK/.env.local`,
      "--store",
      `${s}/HARBOUR-HK/institution.db`,
    ],
  },
  {
    name: "signer",
    component: "payer-signer",
    args: (s) => [
      "scripts/signer-serve.ts",
      "--secrets",
      `${s}/PAYER-SIGNER/.env.local`,
      "--store",
      `${s}/PAYER-SIGNER/signer.db`,
      "--port",
      "4103",
    ],
  },
  {
    name: "vendor",
    component: "vendor-signer",
    args: (s) => [
      "scripts/vendor-serve.ts",
      "--secrets",
      `${s}/VENDOR-SIGNER/.env.local`,
      "--store",
      `${s}/VENDOR-SIGNER/vendor.db`,
      "--port",
      "4104",
    ],
  },
  {
    name: "coordinator",
    component: "coordinator",
    args: (s, w) => [
      "scripts/coordinator-serve.ts",
      "--allowlisted-host",
      "--descriptor",
      w,
      "--secrets",
      `${s}/coordinator/.env.local`,
    ],
  },
];

export type Endpoints = Record<string, string>;
export function endpoints(world: string): Endpoints {
  const d = JSON.parse(readFileSync(world, "utf8")) as {
    coordinatorUrl: string;
    institutions: Record<string, { endpoint: string }>;
    payerSigner?: { endpoint: string };
    vendorSigner?: { endpoint: string };
  };
  return {
    coordinator: d.coordinatorUrl,
    "HANGANG-KR": new URL(d.institutions["HANGANG-KR"]?.endpoint ?? "http://127.0.0.1:4101").origin,
    "HARBOUR-HK": new URL(d.institutions["HARBOUR-HK"]?.endpoint ?? "http://127.0.0.1:4102").origin,
    "payer-signer": d.payerSigner?.endpoint ?? "http://127.0.0.1:4103/",
    "vendor-signer": d.vendorSigner?.endpoint ?? "http://127.0.0.1:4104/",
  };
}

/** The same readiness rules as scripts/ops-health.ts, read directly (no extra Node process on the 952 MiB VM). */
export async function health(ctx: Ctx, world: string) {
  const ep = endpoints(world);
  const rows: Record<string, { ok: boolean; facts: Record<string, unknown> }> = {};
  for (const role of ROLES) {
    const r = await ctx.host.http(new URL("/health", ep[role.component]).toString());
    const b = (r?.body ?? {}) as Record<string, unknown>;
    let ok = r?.status === 200;
    if (role.component === "coordinator") ok &&= b.ok === true && (b.hsp as { ok?: boolean })?.ok !== false;
    else if (role.component === "payer-signer") ok &&= b.service === "payer-signer" && typeof b.payer === "string";
    else if (role.component === "vendor-signer") ok &&= b.service === "vendor-signer";
    else ok &&= b.institution === role.component;
    rows[role.component] = {
      ok,
      facts: r
        ? {
            status: r.status,
            ...(b.mode ? { mode: b.mode, hspMode: b.hspMode, approvalMode: b.approvalMode } : {}),
            ...(b.payer ? { payer: b.payer, issuedSignatures: b.issuedSignatures } : {}),
            ...(b.signer ? { signer: b.signer } : {}),
          }
        : { status: "unreachable" },
    };
  }
  return { ok: Object.values(rows).every((r) => r.ok), rows, endpoints: ep };
}

const q = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

function windowCommand(ctx: Ctx, net: Net, role: Role) {
  const s = ctx.p.profiles(net);
  const w = ctx.p.world(net);
  const env = [
    `NODE_OPTIONS=--max-old-space-size=2048`,
    `RAYON_NUM_THREADS=1`,
    `PATH=${q(`${ctx.p.home}/.foundry/bin:${process.env.PATH ?? "/usr/bin:/bin"}`)}`,
    ...(net === "mainnet" ? ["CONFIRM_MAINNET=yes"] : []),
  ].join(" ");
  const node = ["node", "--import", "tsx", ...role.args(s, w)].map(q).join(" ");
  return `cd ${q(ctx.p.release)} && exec env -u CONFIRM_MAINNET -u APPROVER_TOKEN ${env} ${node} 2>&1 | tee -a ${q(join(s, `${role.name}.log`))}`;
}

/**
 * Exact tmux target for the services session. A bare `-t tp` falls back to PREFIX matching when no session is named
 * exactly `tp`, and then names the controller's own session `tp-deploy`: services were started inside it and stopping
 * "tp" ended the controller (VM 1–2 Dec). `=tp` matches only the session named exactly `tp`.
 */
export const EXACT = `=${SESSION}`;

async function hasSession(ctx: Ctx) {
  return (await ctx.sh("tmux", ["has-session", "-t", EXACT])).code === 0;
}

export async function startRole(ctx: Ctx, net: Net, role: Role) {
  const cmd = windowCommand(ctx, net, role);
  if (await hasSession(ctx)) {
    await ctx.sh("tmux", ["kill-window", "-t", `${EXACT}:${role.name}`]);
    return ctx.sh("tmux", ["new-window", "-d", "-t", `${EXACT}:`, "-n", role.name, cmd]);
  }
  return ctx.sh("tmux", ["new-session", "-d", "-s", SESSION, "-n", role.name, cmd]);
}

/** Starts every role that is not healthy, in order, coordinator last (and restarted whenever another role was). */
export async function ensureServices(ctx: Ctx, net: Net, timeoutMs = 240_000) {
  const world = ctx.p.world(net);
  let h = await health(ctx, world);
  if (h.ok) return { ok: true as const, restarted: [] as string[], health: h };
  const restarted: string[] = [];
  for (const role of ROLES.filter((r) => r.component !== "coordinator")) {
    if (h.rows[role.component]?.ok) continue;
    ctx.log(`starting ${role.name}`);
    await startRole(ctx, net, role);
    restarted.push(role.name);
  }
  const deadline = ctx.host.now().getTime() + timeoutMs;
  const waitFor = async (names: string[]) => {
    while (ctx.host.now().getTime() < deadline) {
      h = await health(ctx, world);
      if (names.every((n) => h.rows[n]?.ok)) return true;
      await ctx.host.sleep(10_000);
    }
    return false;
  };
  const backends = ["HANGANG-KR", "HARBOUR-HK", "payer-signer", "vendor-signer"];
  if (!(await waitFor(backends))) return { ok: false as const, restarted, health: h };
  if (restarted.length || !h.rows.coordinator?.ok) {
    ctx.log("starting coordinator (pins the identities of the other roles)");
    await startRole(ctx, net, ROLES[4] as Role);
    restarted.push("coordinator");
  }
  const ok = await waitFor([...backends, "coordinator"]);
  return { ok, restarted, health: h };
}

/** Sanitized log tails of every role, for diagnostics (the host redacts configured secrets). */
export function roleLogTails(ctx: Ctx, net: Net, lines = 15) {
  const out: Record<string, string> = {};
  for (const r of ROLES) {
    const f = join(ctx.p.profiles(net), `${r.name}.log`);
    if (existsSync(f)) out[r.name] = readFileSync(f, "utf8").split("\n").slice(-lines).join("\n");
  }
  return out;
}

export function oomSuspected(tails: Record<string, string>) {
  return Object.values(tails).some((t) => /\bKilled\b|out of memory|exit(?: code)?[ =]137|heap out of memory/i.test(t));
}

/** Stops the services after checking nothing is mid-payment; returns a reason when stopping is unsafe. */
export async function stopServices(ctx: Ctx, net: Net | null): Promise<string | null> {
  const running = ctx.host.processes(SERVICE_PATTERN);
  if (!running.length) return null;
  const coordinator = net ? endpoints(ctx.p.world(net)).coordinator : "http://127.0.0.1:4000/";
  // Only LIVE work blocks a stop: a pending approval of a flow that already ended, or a signing request whose quote has
  // expired (the signer keeps those listed forever), cannot be signed or paid any more.
  const flows = await ctx.host.http(new URL("/api/flows", coordinator).toString());
  const live = new Set(
    Array.isArray(flows?.body)
      ? (flows.body as { id: string; state: string }[])
          .filter((f) => !["DONE", "REFUSED", "VOIDED", "FAILED"].includes(f.state))
          .map((f) => f.id)
      : [],
  );
  const pending = await ctx.host.http(new URL("/api/approvals?status=pending", coordinator).toString());
  const livePending = Array.isArray(pending?.body)
    ? (pending.body as { flowId?: string }[]).filter((a) => !a.flowId || live.has(a.flowId))
    : [];
  if (livePending.length)
    return `${livePending.length} coordinator approval(s) are pending; finish or decline them with coordinator:approve first`;
  if (live.size) return `flow ${[...live][0]} is still open; it must reach a terminal state first`;
  const signerUrl = net ? endpoints(ctx.p.world(net))["payer-signer"] : "http://127.0.0.1:4103/";
  const signerPending = await ctx.host.http(new URL("/pending", signerUrl).toString());
  const liveSigning = Array.isArray(signerPending?.body)
    ? (signerPending.body as { validBefore?: string }[]).filter(
        (p) => Number(p.validBefore) * 1000 > ctx.host.now().getTime(),
      )
    : [];
  if (liveSigning.length) return "the payer signer has a signing request waiting for owner approval";
  await ctx.sh("tmux", ["kill-session", "-t", EXACT]);
  for (let i = 0; i < 6 && ctx.host.processes(SERVICE_PATTERN).length; i++) await ctx.host.sleep(5_000);
  for (const proc of ctx.host.processes(SERVICE_PATTERN)) ctx.host.kill(proc.pid, "SIGTERM");
  for (let i = 0; i < 6 && ctx.host.processes(SERVICE_PATTERN).length; i++) await ctx.host.sleep(5_000);
  return ctx.host.processes(SERVICE_PATTERN).length ? "service processes did not exit; stop them manually" : null;
}
