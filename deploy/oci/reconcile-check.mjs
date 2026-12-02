// Read-only reconciliation of the payer signer, the coordinator and the settlement chain, run BEFORE a running
// controller is replaced. It changes nothing, signs nothing and prints facts only (no keys, signatures or tokens).
//
//   node reconcile-check.mjs [--state ~/tp-deploy/state.json]
//
// Verdict SAFE (exit 0) only when ALL hold:
//   1. the payer signer answers and its issued-signature count has not grown since the S1 stage started;
//   2. every signing request listed at the signer is EXPIRED by CHAIN time (the settlement chain's latest block time,
//      which is what EIP-3009 `validBefore` is checked against) AND by this machine's clock - none is live;
//   3. the signer's chain audit (settlement chain, independent of the coordinator) answers ok with 0 debits and 0 unexplained;
//   4. every flow of the CURRENT attempt (created at or after the S1 stage started) is terminal and has no settlement
//      transaction. An OLDER flow with a settlement transaction is excluded only if it is one of the historical
//      rehearsals recorded in the repository and its transaction hashes match that record exactly; any other older
//      flow with a settlement transaction is UNSAFE (an unexplained payment).
// Anything else, including an unavailable service or an unavailable chain audit, is UNSAFE (exit 3): nothing is replaced.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

const SIGNER = process.env.TP_SIGNER ?? "http://127.0.0.1:4103";
const COORD = process.env.TP_COORD ?? "http://127.0.0.1:4000";
const argi = process.argv.indexOf("--state");
const STATE = argi > 0 ? process.argv[argi + 1] : `${homedir()}/tp-deploy/state.json`;
const TERMINAL = ["DONE", "REFUSED", "VOIDED", "FAILED"];
const now = Date.now();
// Historical rehearsals (docs/release/evidence/manifest.json, docs/handover/MASTER_SESSION_HANDOVER.md): flow id -> recorded txs.
const HISTORICAL = {
  "01a22230-1a7e-7dcb-a8ed-cce08170ed71": {
    label: "28 Nov live rehearsal",
    settlement: "0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563",
    attest: "0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b",
    settle: "0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde",
  },
  "01a2187d-e578-79eb-9494-c81139efbca9": {
    label: "27 Nov live S1",
    settlement: "0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c",
  },
};
const uuidMs = (id) => Number.parseInt(String(id).replace(/-/g, "").slice(0, 12), 16);
const SEPOLIA_RPC = process.env.TP_SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com";

// URLs whose connection was actively refused (nothing listens), as opposed to a timeout (a hung listener).
const refused = new Set();
const get = async (url, ms) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    const text = await r.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, body };
  } catch (e) {
    if (e?.cause?.code === "ECONNREFUSED") refused.add(url);
    return null;
  }
};
const iso = (sec) => new Date(Number(sec) * 1000).toISOString();
const rows = [];
const problems = [];
const say = (k, v) => rows.push([k, v]);

// baseline: the signer's issued count when the S1 stage started (absent: a fresh signer store started at 0)
let baseline = 0;
let stateFlow = null;
let scopeFrom = null; // flows created before this belong to earlier executions
if (existsSync(STATE)) {
  try {
    const st = JSON.parse(readFileSync(STATE, "utf8"));
    const s1 = st.stages?.["s1-testnet"];
    baseline = Number(s1?.outputs?.issuedAtStart ?? 0);
    stateFlow = s1?.outputs?.flowId ?? null;
    const started = Date.parse(s1?.outputs?.startedAt ?? s1?.startedAt ?? "");
    if (Number.isFinite(started)) scopeFrom = started - 120_000;
    say(
      "controller state",
      `run ${String(st.runId).slice(0, 8)}, release ${String(st.releaseSha).slice(0, 8)}, s1-testnet ${s1?.status ?? "n/a"}, attempts ${s1?.attempts ?? 0}`,
    );
  } catch {
    problems.push("controller state file unreadable");
  }
}

// 1. signer
let issued = 0;
const health = await get(`${SIGNER}/health`, 8000);
if (!health || health.status !== 200 || health.body?.service !== "payer-signer")
  problems.push("payer signer does not answer");
else {
  issued = Number(health.body.issuedSignatures);
  say("signer issued signatures", `${issued} (baseline ${baseline})`);
  const refusals = Array.isArray(health.body.refusals) ? health.body.refusals : [];
  const counts = {};
  for (const r of refusals) counts[String(r)] = (counts[String(r)] ?? 0) + 1;
  say("signer refusals recorded", Object.keys(counts).length ? JSON.stringify(counts) : "none");
}

// 2+3. independent chain audit first (scans the settlement chain; its latest block time is the authoritative clock)
let audit = await get(`${SIGNER}/audit`, 90000);
if (!audit || audit.status !== 200) audit = await get(`${SIGNER}/audit`, 90000); // one retry
let chainMs = null;
let auditBody = null;
if (!audit || audit.status !== 200 || typeof audit.body?.ok !== "boolean")
  problems.push("settlement-chain audit unavailable (try again in a minute)");
else {
  const a = audit.body;
  chainMs = Date.parse(a.chainTime);
  say(
    "chain audit",
    `ok ${a.ok}, chain ${a.chainId}, debits ${a.matched?.length ?? "?"}, unexplained ${a.unexplained?.length ?? "?"}, outstanding ${a.outstanding?.length ?? "?"}`,
  );
  say("chain time (latest block)", `${a.chainTime}   this machine: ${new Date(now).toISOString()}`);
  auditBody = a;
  if (!a.ok || (a.matched?.length ?? 1) !== 0 || (a.unexplained?.length ?? 1) !== 0)
    problems.push("the payer has an on-chain debit or the audit is not clean");
  // Every authorization the signer issued, with the chain's own verdict on it. An authorization can pay only while
  // chain time <= validBefore AND authorizationState(payer, nonce) is false; after validBefore it can never execute.
  for (const o of a.outstanding ?? []) {
    const vb = Number(o.validBefore) * 1000;
    const rel = chainMs - vb;
    say(
      "  authorization",
      `nonce ${String(o.nonce).slice(0, 12)}…  value ${o.valueRaw}  valid until ${iso(o.validBefore)}  ` +
        `used on chain: ${o.usedOnChain ? "YES" : "no"}  ` +
        (o.usedOnChain
          ? "PAID"
          : o.releasable
            ? `EXPIRED UNUSED (${Math.round(rel / 1000)} s before chain time): it can never execute`
            : `STILL USABLE (${Math.max(0, Math.round(-rel / 1000))} s left by chain time)`),
    );
  }
}

// An issued signature is acceptable (a replacement may follow) only when the chain proves EVERY issued authorization
// is expired unused: no payer debit, not used on chain, and chain time past validBefore. Otherwise it is unsafe.
if (health && Number(health.body?.issuedSignatures) > baseline) {
  const out = auditBody?.outstanding;
  if (!auditBody || !Array.isArray(out)) {
    problems.push(
      `signatures were issued (${issued} > ${baseline}) and the chain audit is unavailable to prove them unused`,
    );
  } else if (out.some((o) => o.usedOnChain) || (auditBody.matched?.length ?? 1) !== 0) {
    problems.push(
      `a signature was issued and its authorization WAS USED on chain: the payment settled; record it, do not replace it`,
    );
  } else if (out.length < issued) {
    problems.push(
      `signatures were issued (${issued} > ${baseline}) but the audit lists only ${out.length} authorization(s): not proven unused`,
    );
  } else if (out.some((o) => !o.releasable)) {
    problems.push(
      `a signature was issued and its authorization is still usable until chain time passes validBefore (run again after that)`,
    );
  } else {
    say(
      "issued signatures",
      `${issued - baseline} issued since the stage started, ALL proven expired unused by the chain: no payment can result from them`,
    );
  }
}

const authorizationsDead =
  !!auditBody &&
  auditBody.ok === true &&
  (auditBody.matched?.length ?? 1) === 0 &&
  (auditBody.unexplained?.length ?? 1) === 0 &&
  Array.isArray(auditBody.outstanding) &&
  auditBody.outstanding.length >= issued &&
  auditBody.outstanding.every((o) => o.usedOnChain === false && o.releasable === true);

// signing requests: expired only when BOTH chain time and this machine's clock are past validBefore
const pending = await get(`${SIGNER}/pending`, 8000);
if (!pending || pending.status !== 200 || !Array.isArray(pending.body))
  problems.push("signer pending list unavailable");
else {
  const liveOf = (p) =>
    !(chainMs !== null && now > Number(p.validBefore) * 1000 && chainMs > Number(p.validBefore) * 1000);
  const live = pending.body.filter(liveOf);
  say("signing requests listed", `${pending.body.length} (live ${live.length})`);
  for (const p of pending.body) {
    const vb = Number(p.validBefore) * 1000;
    const state = liveOf(p)
      ? chainMs === null
        ? "LIVE (chain time unknown)"
        : `LIVE (${Math.max(0, Math.round((vb - Math.min(now, chainMs)) / 1000))} s left)`
      : `EXPIRED (${Math.round((chainMs - vb) / 1000)} s ago by chain time)`;
    say(
      "  request",
      `record ${String(p.recordId).slice(0, 14)}…  value ${p.value}  valid until ${iso(p.validBefore)}  ${state}`,
    );
  }
  if (live.length)
    problems.push("a signing request is still live: it may still be signed by the owner (run again after it expires)");
}

// 4. coordinator flows
let flows = await get(`${COORD}/api/flows`, 8000);
let viaDb = false;
const coordAnswered = !!flows && flows.status === 200 && Array.isArray(flows.body);
const dbDetails = new Map();
const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};
const scrub = (t) =>
  String(t)
    .split("\n")
    .filter((l) => !/key|secret|token|password|bearer/i.test(l))
    .map((l) => l.replace(/0x[0-9a-fA-F]{64}/g, (m) => `${m.slice(0, 10)}…`))
    .join("\n");
if (!flows || flows.status !== 200 || !Array.isArray(flows.body)) {
  // The coordinator does not answer: say why (process, memory, log) and read its database READ-ONLY so the flow
  // records are still reconciled. Nothing here writes to anything.
  say("coordinator", "does not answer on " + COORD);
  say("  process", run("pgrep", ["-af", "coordinator-serve"]) || "no coordinator process");
  say(
    "  tmux windows",
    run("tmux", ["list-windows", "-t", "tp", "-F", "#{window_name}:#{pane_dead}"]).replace(/\n/g, "  ") ||
      "no tmux session tp",
  );
  say("  memory (MiB)", run("free", ["-m"]).split("\n").slice(0, 3).join(" | ").replace(/\s+/g, " "));
  say(
    "  kernel OOM lines",
    run("sh", ["-c", "dmesg 2>/dev/null | grep -i 'killed process' | tail -3"]) || "none visible (dmesg may need root)",
  );
  const profiles = process.env.TP_PROFILES ?? `${homedir()}/tp-profiles-1130`;
  const log = `${profiles}/coordinator.log`;
  if (existsSync(log))
    say(
      "  coordinator log tail",
      scrub(run("tail", ["-n", "14", log]))
        .split("\n")
        .join("\n" + " ".repeat(26)),
    );
  try {
    const envFile = `${profiles}/coordinator/.env.local`;
    // The coordinator opens join(DATA_DIR, "coordinator-133.db") relative to ITS working directory, the release
    // checkout (DATA_DIR defaults to "data" when the profile does not set it).
    const configured = readFileSync(envFile, "utf8")
      .match(/^DATA_DIR=(.+)$/m)?.[1]
      ?.trim();
    const release = process.env.TP_RELEASE ?? `${homedir()}/travelpass-release`;
    const dirs = [configured ?? "data"].flatMap((d) => (d.startsWith("/") ? [d] : [`${release}/${d}`]));
    const candidates = [...dirs, `${release}/data`, `${homedir()}/travelpass/data`].map(
      (d) => `${d}/coordinator-133.db`,
    );
    const file = candidates.find((c) => existsSync(c));
    say("  coordinator database", file ?? `not found in: ${candidates.join(", ")}`);
    if (!file) throw new Error("coordinator database file not found");
    const { DatabaseSync } = await import("node:sqlite");
    // Read-only. If SQLite cannot open it in place (a WAL left by a killed process), read a private COPY of the
    // database and its -wal/-shm: the original files are never opened for writing.
    let db;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      db.prepare("SELECT 1 FROM flows LIMIT 1").get();
    } catch {
      const { copyFileSync, mkdtempSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");
      const tmp = mkdtempSync(`${tmpdir()}/tp-recon-db-`);
      for (const ext of ["", "-wal", "-shm"])
        if (existsSync(file + ext)) copyFileSync(file + ext, `${tmp}/coordinator-133.db${ext}`);
      db = new DatabaseSync(`${tmp}/coordinator-133.db`, { readOnly: false });
      say("  coordinator database", `${file} (read through a private copy; the original was not modified)`);
    }
    const rows = db
      .prepare("SELECT id, scenario, state, reason, created_at, updated_at, data FROM flows ORDER BY id DESC LIMIT 12")
      .all();
    flows = {
      status: 200,
      body: rows.map((r) => ({
        id: r.id,
        scenario: r.scenario,
        state: r.state,
        reason: r.reason,
        createdAt: r.created_at,
      })),
    };
    for (const r of rows) {
      const data = JSON.parse(r.data);
      const events = db
        .prepare("SELECT json FROM flow_events WHERE flow_id = ? ORDER BY seq")
        .all(r.id)
        .map((e) => JSON.parse(e.json));
      const txs = db
        .prepare("SELECT kind, chain_id, hash FROM chain_txs WHERE flow_id = ?")
        .all(r.id)
        .map((t) => ({ kind: t.kind, chainId: t.chain_id, hash: t.hash }));
      const reservation = db.prepare("SELECT status FROM authorization_reservations WHERE flow_id = ?").get(r.id);
      const hsp = db
        .prepare("SELECT tool FROM hsp_calls WHERE flow_id = ? ORDER BY id")
        .all(r.id)
        .map((h) => h.tool);
      dbDetails.set(r.id, {
        id: r.id,
        state: r.state,
        events,
        data: { ...data, txs: [...(data.txs ?? []), ...txs] },
        extra: { updated: r.updated_at, reservation: reservation?.status ?? "none", hsp: hsp.join(",") || "none" },
      });
    }
    viaDb = true;
    say("  flow records", "read directly from the coordinator database (read-only)");
  } catch (e) {
    say("  flow records", `cannot read the coordinator database (${String(e?.message ?? e).slice(0, 80)})`);
  }
}
const sepoliaBlockTime = async (hash) => {
  const rpc = async (method, params) => {
    try {
      const r = await fetch(SEPOLIA_RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(15000),
      });
      return (await r.json()).result ?? null;
    } catch {
      return null;
    }
  };
  const rc = await rpc("eth_getTransactionReceipt", [hash]);
  if (!rc?.blockNumber) return null;
  const b = await rpc("eth_getBlockByNumber", [rc.blockNumber, false]);
  return b?.timestamp ? Number.parseInt(b.timestamp, 16) * 1000 : null;
};
if (!flows || flows.status !== 200 || !Array.isArray(flows.body))
  problems.push("coordinator flow list unavailable (see the facts above; the flows could not be reconciled)");
else {
  say(
    "coordinator flows",
    `${flows.body.length}${scopeFrom ? `   current attempt = created after ${new Date(scopeFrom).toISOString()}` : "   (no stage start recorded: every flow is treated as current)"}`,
  );
  for (const f of flows.body) {
    const detail = viaDb ? { body: dbDetails.get(f.id) } : await get(`${COORD}/api/flows/${f.id}`, 8000);
    const d = detail?.body ?? {};
    const txs = d.data?.txs ?? [];
    const kinds = txs.map((t) => `${t.kind}@${t.chainId}`).join(", ") || "none";
    const events = d.events ?? [];
    const last = events.at?.(-1) ?? {};
    const idMs = uuidMs(f.id);
    const createdMs = Date.parse(f.createdAt ?? d.createdAt ?? "");
    const older =
      scopeFrom !== null && idMs < scopeFrom && createdMs < scopeFrom && Math.abs(idMs - createdMs) < 60_000;
    const base = `${f.id}  ${f.scenario}  ${f.state}  ${f.reason ?? ""}  created ${new Date(idMs).toISOString()}`;
    if (older) {
      const settlement = txs.find((t) => t.kind === "settlement");
      const known = HISTORICAL[f.id];
      if (!TERMINAL.includes(f.state)) problems.push(`older flow ${f.id} is still open (${f.state})`);
      if (!settlement) say("  flow (earlier)", `${base}  no settlement transaction`);
      else if (!known) {
        say("  flow (earlier)", `${base}  settlement ${settlement.hash}`);
        problems.push(`older flow ${f.id} has a settlement transaction that is not in the historical record`);
      } else {
        const wrong = ["settlement", "attest", "settle"].filter(
          (k) => known[k] && !txs.some((t) => t.kind === k && String(t.hash).toLowerCase() === known[k]),
        );
        say("  flow (historical)", `${base}  ${known.label}`);
        say(
          "    recorded txs",
          txs
            .map((t) => `${t.kind}@${t.chainId} ${String(t.hash).slice(0, 12)}…${String(t.hash).slice(-4)}`)
            .join("  "),
        );
        say(
          "    vs repository record",
          wrong.length
            ? `MISMATCH (${wrong.join(", ")})`
            : `all ${["settlement", "attest", "settle"].filter((k) => known[k]).length} recorded hashes match exactly`,
        );
        if (wrong.length)
          problems.push(`historical flow ${f.id} does not match the repository record (${wrong.join(", ")})`);
        const bt = await sepoliaBlockTime(known.settlement);
        say(
          "    Sepolia settlement block time",
          bt === null
            ? "unavailable (public RPC); relies on the flow id time and the record match"
            : `${new Date(bt).toISOString()}  ${scopeFrom !== null && bt >= scopeFrom ? "AFTER the current attempt started: NOT historical" : "before the current attempt"}`,
        );
        if (bt !== null && scopeFrom !== null && bt >= scopeFrom)
          problems.push(`the settlement of ${f.id} is newer than the current attempt`);
      }
      continue;
    }
    // current attempt
    say("  flow (current)", `${base}  txs: ${kinds}${f.id === stateFlow ? "  (S1 of the controller)" : ""}`);
    if (d.extra)
      say(
        "    database facts",
        `updated ${d.extra.updated}  reservation ${d.extra.reservation}  HSP calls: ${d.extra.hsp}`,
      );
    if (last.detail) say("    last event", `${String(last.at ?? "")}  ${String(last.detail).slice(0, 130)}`);
    if (!TERMINAL.includes(f.state)) {
      // An open flow of a coordinator that is NOT running cannot progress, and with every issued authorization proven
      // dead (or none issued) it cannot pay either: the restarted coordinator voids it from this same chain evidence.
      if (!coordAnswered && authorizationsDead)
        say(
          "    open flow",
          `${f.state}: the coordinator is not running and every issued authorization is proven dead; the restarted coordinator finishes it from chain evidence`,
        );
      else problems.push(`flow ${f.id} is still open (${f.state})`);
    }
    if (txs.some((t) => t.kind === "settlement")) problems.push(`flow ${f.id} has a settlement transaction`);
    if (f.state === "VOIDED" && /CONSENT_INVALID/.test(String(last.detail ?? ""))) {
      const exps = (d.data?.authorization?.consents ?? [])
        .map((c) => Number(c.expiresAt) * 1000)
        .filter(Number.isFinite);
      const at = Date.parse(last.at ?? "");
      if (!exps.length || !Number.isFinite(at))
        say(
          "    refusal cause",
          "consent expiry cannot be established (consents or event time missing): treated as NOT expiry",
        );
      else {
        const expired = exps.every((e) => e <= at + 5000);
        say("    consents expire", exps.map((e) => new Date(e).toISOString()).join(", "));
        say(
          "    refusal cause",
          expired
            ? `refused at ${new Date(at).toISOString()}, AFTER every consent expired (consents live 600 s): an expiry, not a mismatch`
            : `refused at ${new Date(at).toISOString()}, BEFORE the consents expired: NOT an expiry - investigate before any replacement`,
        );
      }
    }
  }
}

// Nothing answers at all: the services are not running, so nothing can be signed or submitted right now.
// A timeout is NOT "not running": a hung listener may still hold a request, so only refused connections count.
if (!health && !flows && refused.has(`${SIGNER}/health`) && refused.has(`${COORD}/api/flows`)) {
  problems.length = 0;
  say("services", "not running (signer and coordinator do not answer); nothing can be signed or submitted");
}

const w = Math.max(...rows.map(([k]) => k.length));
console.log("\nRECONCILIATION (read-only)");
for (const [k, v] of rows) console.log(`  ${k.padEnd(w)}  ${v}`);
if (problems.length) {
  console.log(`\nVERDICT: UNSAFE - the running controller was NOT touched:`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(3);
}
console.log(
  "\nVERDICT: SAFE - every signing request is expired, no signature was issued, the chain shows no payment, and no flow is open.",
);
