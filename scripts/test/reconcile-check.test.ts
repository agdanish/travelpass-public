import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Store } from "@travelpass/node";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The read-only reconciliation that gates replacing a running controller (deploy/oci/reconcile-check.mjs), run as a
 * real process against mock signer and coordinator servers.
 */
const script = resolve(import.meta.dirname, "..", "..", "deploy", "oci", "reconcile-check.mjs");
const servers: Server[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const CURRENT = "01a232c5-fe62-7e0b-af57-bc2e99a5d17a"; // 2026-12-01 18:02:46 UTC (UUIDv7)
const HIST = "01a22230-1a7e-7dcb-a8ed-cce08170ed71"; // 2026-11-28 12:45:07 UTC (the recorded live rehearsal)
const UNKNOWN_OLD = "01a2187d-0000-7000-8000-000000000001"; // 2026-11-26, not in the repository record
const uuidMs = (id: string) => Number.parseInt(id.replace(/-/g, "").slice(0, 12), 16);
const T0 = uuidMs(CURRENT); // the S1 stage started right after the current flow's id time
const histTxs = [
  { kind: "attest", chainId: 133, hash: "0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b" },
  { kind: "settlement", chainId: 11155111, hash: "0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563" },
  { kind: "settle", chainId: 133, hash: "0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde" },
];

type Flow = {
  id: string;
  state: string;
  reason?: string;
  txs?: { kind: string; chainId: number; hash?: string }[];
  detail?: string;
  detailAtMs?: number;
  consentExpiresMs?: number;
};
type World = {
  issued?: number;
  refusals?: string[];
  /** audit outstanding authorizations: validBefore relative to NOW (ms), used on chain, releasable (chain-proven expired) */
  outstanding?: { vbMs: number; used?: boolean; releasable?: boolean }[];
  baseline?: number;
  /** validBefore of each listed request, in ms relative to NOW (negative: already past). */
  pending?: number[];
  audit?: { ok?: boolean; matched?: unknown[]; unexplained?: unknown[] } | "down";
  /** chain time relative to this machine's clock, ms. */
  chainOffsetMs?: number;
  flows?: Flow[];
  noStageStart?: boolean;
  down?: boolean;
  coordDown?: boolean;
  /** coordinator down, but its database (DATA_DIR unset: <release>/data) holds these flow rows */
  dbFlows?: boolean;
};

const serve = async (handler: (url: string) => { status: number; body: unknown } | undefined) => {
  const s = createServer((req, res) => {
    const r = handler(req.url ?? "");
    res.statusCode = r?.status ?? 404;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(r?.body ?? {}));
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

async function run(w: World) {
  const now = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "tp-recon-"));
  dirs.push(dir);
  const state = join(dir, "state.json");
  writeFileSync(
    state,
    JSON.stringify({
      runId: "82733b68-aaaa",
      releaseSha: "a".repeat(40),
      stages: {
        "s1-testnet": {
          status: "awaiting-approval",
          attempts: 1,
          outputs: {
            issuedAtStart: w.baseline ?? 0,
            flowId: CURRENT,
            ...(w.noStageStart ? {} : { startedAt: new Date(T0 + 20_000).toISOString() }),
          },
        },
      },
    }),
  );
  const signer = w.down
    ? "http://127.0.0.1:45999"
    : await serve((url) => {
        if (url === "/health")
          return {
            status: 200,
            body: { service: "payer-signer", issuedSignatures: w.issued ?? 0, refusals: w.refusals ?? [] },
          };
        if (url === "/pending")
          return {
            status: 200,
            body: (w.pending ?? []).map((offsetMs, i) => ({
              recordId: `0x${"ab".repeat(31)}${i}`,
              signingDigest: `0x${"cd".repeat(32)}`,
              nonce: `0x${"ef".repeat(32)}`,
              value: "500101",
              validBefore: String(Math.floor((now + offsetMs) / 1000)),
            })),
          };
        if (url === "/audit") {
          if (w.audit === "down") return { status: 503, body: { error: "settlement RPC unavailable" } };
          const a = w.audit ?? {};
          return {
            status: 200,
            body: {
              ok: a.ok ?? true,
              chainId: 11155111,
              matched: a.matched ?? [],
              unexplained: a.unexplained ?? [],
              outstanding: (w.outstanding ?? []).map((o, i) => ({
                nonce: `0x${"ab".repeat(31)}0${i}`,
                to: `0x${"11".repeat(20)}`,
                valueRaw: "500101",
                validBefore: String(Math.floor((now + o.vbMs) / 1000)),
                signingDigest: `0x${"cd".repeat(32)}`,
                usedOnChain: o.used ?? false,
                releasable: o.releasable ?? o.vbMs < 0,
              })),
              chainTime: new Date(now + (w.chainOffsetMs ?? 0)).toISOString(),
            },
          };
        }
        return undefined;
      });
  const coordinator =
    w.down || w.coordDown
      ? "http://127.0.0.1:45999"
      : await serve((url) => {
          if (url === "/api/flows")
            return {
              status: 200,
              body: (w.flows ?? []).map((f) => ({
                id: f.id,
                scenario: "S1",
                state: f.state,
                reason: f.reason ?? null,
                createdAt: new Date(uuidMs(f.id) + 400).toISOString(),
              })),
            };
          const f = (w.flows ?? []).find((x) => url === `/api/flows/${x.id}`);
          if (!f) return undefined;
          return {
            status: 200,
            body: {
              id: f.id,
              state: f.state,
              events: f.detail ? [{ detail: f.detail, at: new Date(f.detailAtMs ?? now).toISOString() }] : [],
              data: {
                txs: f.txs ?? [],
                authorization: {
                  consents: f.consentExpiresMs ? [{ expiresAt: String(Math.floor(f.consentExpiresMs / 1000)) }] : [],
                },
              },
            },
          };
        });
  const extraEnv: Record<string, string> = {};
  if (w.dbFlows) {
    const home = join(dir, "home");
    mkdirSync(join(home, "tp-profiles-1130", "coordinator"), { recursive: true });
    writeFileSync(join(home, "tp-profiles-1130", "coordinator", ".env.local"), "HSP_MODE=mcp\n");
    mkdirSync(join(home, "travelpass-release", "data"), { recursive: true });
    const store = new Store(join(home, "travelpass-release", "data", "coordinator-133.db"));
    for (const f of w.flows ?? []) {
      store.upsertFlow({
        id: f.id,
        scenario: "S1",
        state: f.state,
        reason: f.reason ?? null,
        createdAt: new Date(uuidMs(f.id) + 400).toISOString(),
        data: { txs: f.txs ?? [], authorization: { consents: [] } } as never,
      });
    }
    store.db.close();
    extraEnv.TP_PROFILES = join(home, "tp-profiles-1130");
    extraEnv.TP_RELEASE = join(home, "travelpass-release");
  }
  return await new Promise<{ code: number | null; out: string }>((done) => {
    // Sepolia public RPC points at a closed port so the optional block-time lookup is "unavailable" and offline-safe.
    const child = spawn("node", [script, "--state", state], {
      env: {
        ...process.env,
        TP_SIGNER: signer,
        TP_COORD: coordinator,
        TP_SEPOLIA_RPC: "http://127.0.0.1:45999",
        ...extraEnv,
      },
    });
    let out = "";
    child.stdout.on("data", (b) => {
      out += b;
    });
    child.stderr.on("data", (b) => {
      out += b;
    });
    child.on("close", (code) => done({ code, out }));
  });
}

const consentDetail =
  "payer signer refused (CONSENT_INVALID): HANGANG-KR consent does not authorize this exact current payment";
const voided: Flow = {
  id: CURRENT,
  state: "VOIDED",
  reason: "TRAVEL_RULE_INVALID",
  txs: [{ kind: "void", chainId: 133 }],
  detail: consentDetail,
  consentExpiresMs: T0 + 10 * 60_000,
  detailAtMs: T0 + 11 * 60_000,
};
const hist: Flow = { id: HIST, state: "DONE", txs: histTxs };

describe("reconciliation before replacing a running controller", () => {
  it("SAFE (the VM's real situation): expired request, nothing signed, clean audit, a voided current flow and the recorded 28 Nov flow", async () => {
    const r = await run({
      pending: [-120_000],
      chainOffsetMs: 5_000,
      refusals: ["UNAVAILABLE", "UNAVAILABLE", "APPROVAL_TIMEOUT"],
      flows: [hist, voided],
    });
    expect(r.out).toContain("VERDICT: SAFE");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/signer refusals recorded\s+\{"UNAVAILABLE":2,"APPROVAL_TIMEOUT":1\}/);
    expect(r.out).toMatch(/EXPIRED \(\d+ s ago by chain time\)/);
    expect(r.out).toContain("flow (historical)");
    expect(r.out).toContain("all 3 recorded hashes match exactly");
    expect(r.out).toContain("(S1 of the controller)");
    expect(r.out).toMatch(/AFTER every consent expired/);
  });
  it("UNSAFE while a request is live by chain time even if this machine's clock says expired", async () => {
    const r = await run({ pending: [-1_000], chainOffsetMs: -60_000, flows: [voided] });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/still live/);
  });
  it("UNSAFE: a request is live by both clocks, and the output says how long remains", async () => {
    const r = await run({ pending: [300_000], flows: [voided] });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/LIVE \(\d+ s left\)/);
  });
  it("prints facts only: no signing digest or nonce", async () => {
    const r = await run({ pending: [-120_000], chainOffsetMs: 5_000, flows: [voided] });
    expect(r.out).not.toContain("cdcdcd");
    expect(r.out).not.toContain("efefef");
  });
  it("UNSAFE: a signature was issued since the stage started", async () => {
    const r = await run({ issued: 1, baseline: 0, pending: [-120_000], chainOffsetMs: 5_000, flows: [voided] });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/signatures were issued/); // none of them proven unused by the audit
  });
  it("SAFE: a signature was issued but the chain proves its authorization expired unused (no debit, not used, past validBefore)", async () => {
    const r = await run({
      issued: 1,
      baseline: 0,
      pending: [],
      chainOffsetMs: 5_000,
      outstanding: [{ vbMs: -120_000 }],
      flows: [voided],
    });
    expect(r.out).toMatch(/EXPIRED UNUSED/);
    expect(r.out).toMatch(/ALL proven expired unused/);
    expect(r.code).toBe(0);
  });
  it("UNSAFE: the issued authorization is still usable by chain time (even if this machine's clock says expired)", async () => {
    const r = await run({
      issued: 1,
      baseline: 0,
      pending: [],
      chainOffsetMs: -300_000,
      outstanding: [{ vbMs: -10_000, releasable: false }],
      flows: [voided],
    });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/STILL USABLE/);
    expect(r.out).toMatch(/still usable until chain time/);
  });
  it("UNSAFE: the issued authorization was used on chain (the payment settled: record it, never replace it)", async () => {
    const r = await run({
      issued: 1,
      baseline: 0,
      pending: [],
      chainOffsetMs: 5_000,
      outstanding: [{ vbMs: -120_000, used: true, releasable: false }],
      flows: [voided],
    });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/WAS USED on chain/);
  });
  it("coordinator down: the flows are still reconciled from its database (DATA_DIR unset resolves to <release>/data)", async () => {
    const open: Flow = { id: CURRENT, state: "AWAITING_SUBMIT_APPROVAL", txs: [] };
    const r = await run({ coordDown: true, dbFlows: true, pending: [], chainOffsetMs: 5_000, flows: [hist, open] });
    expect(r.out).toMatch(/coordinator database\s+.*travelpass-release\/data\/coordinator-133\.db/);
    expect(r.out).toMatch(/read directly from the coordinator database/);
    expect(r.out).toMatch(/flow \(current\).*AWAITING_SUBMIT_APPROVAL/);
    // Nothing was ever issued and the coordinator is not running: the open flow can neither submit nor pay.
    expect(r.out).toMatch(/open flow\s+AWAITING_SUBMIT_APPROVAL: the coordinator is not running/);
    expect(r.code).toBe(0);
    // The same open flow with a signature the chain proves dead: tolerated; the restarted coordinator finishes it.
    const dead = await run({
      coordDown: true,
      dbFlows: true,
      issued: 1,
      baseline: 0,
      pending: [],
      chainOffsetMs: 5_000,
      outstanding: [{ vbMs: -120_000 }],
      flows: [hist, open],
    });
    expect(dead.out).toMatch(/ALL proven expired unused/);
    expect(dead.code).toBe(0);
    // ...but never while the authorization is still usable by chain time.
    const live = await run({
      coordDown: true,
      dbFlows: true,
      issued: 1,
      baseline: 0,
      pending: [],
      chainOffsetMs: -300_000,
      outstanding: [{ vbMs: -10_000, releasable: false }],
      flows: [hist, open],
    });
    expect(live.code).toBe(3);
    expect(live.out).toMatch(/STILL USABLE/);
    const done = await run({
      coordDown: true,
      dbFlows: true,
      pending: [],
      chainOffsetMs: 5_000,
      flows: [hist, voided],
    });
    expect(done.out).toMatch(/flow \(current\).*VOIDED/);
  });
  it("coordinator down but signer answering: prints why and stays UNSAFE (flows cannot be reconciled)", async () => {
    const r = await run({ coordDown: true, pending: [], chainOffsetMs: 5_000 });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/does not answer on/);
    expect(r.out).toMatch(/coordinator flow list unavailable/);
  });
  it("UNSAFE: the chain audit shows a debit, or is unavailable (never assumed clean)", async () => {
    expect((await run({ audit: { matched: [{}] }, flows: [voided] })).out).toMatch(/on-chain debit/);
    const down = await run({ audit: "down", flows: [voided] });
    expect(down.code).toBe(3);
    expect(down.out).toMatch(/audit unavailable/);
  }, 120_000);
  it("UNSAFE: the current attempt has an open flow, or a settlement transaction", async () => {
    expect(
      (await run({ pending: [], chainOffsetMs: 5_000, flows: [{ id: CURRENT, state: "AWAITING_SIGN_APPROVAL" }] })).out,
    ).toMatch(/still open/);
    const paid = await run({
      pending: [],
      chainOffsetMs: 5_000,
      flows: [{ ...voided, txs: [{ kind: "settlement", chainId: 11155111 }] }],
    });
    expect(paid.code).toBe(3);
    expect(paid.out).toMatch(/settlement transaction/);
  });
  it("UNSAFE: an older flow with a settlement that is NOT in the historical record", async () => {
    const r = await run({
      pending: [],
      chainOffsetMs: 5_000,
      flows: [
        {
          id: UNKNOWN_OLD,
          state: "DONE",
          txs: [{ kind: "settlement", chainId: 11155111, hash: `0x${"11".repeat(32)}` }],
        },
        voided,
      ],
    });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/not in the historical record/);
  });
  it("UNSAFE: the historical flow id is right but a recorded hash differs", async () => {
    const r = await run({
      pending: [],
      chainOffsetMs: 5_000,
      flows: [
        {
          id: HIST,
          state: "DONE",
          txs: histTxs.map((t) => (t.kind === "settlement" ? { ...t, hash: `0x${"22".repeat(32)}` } : t)),
        },
        voided,
      ],
    });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/MISMATCH \(settlement\)/);
  });
  it("without a recorded stage start every flow counts as current, so the old settled flow is UNSAFE", async () => {
    const r = await run({ pending: [], chainOffsetMs: 5_000, noStageStart: true, flows: [hist, voided] });
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/settlement transaction/);
  });
  it("a CONSENT_INVALID before the consents expired is reported as NOT an expiry (no replacement logic may rely on it)", async () => {
    const r = await run({ pending: [], chainOffsetMs: 5_000, flows: [{ ...voided, detailAtMs: T0 + 60_000 }] });
    expect(r.out).toMatch(/BEFORE the consents expired: NOT an expiry/);
  });
  it("SAFE when no service answers at all (nothing can be signed)", async () => {
    const r = await run({ down: true });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/not running/);
  });
});
