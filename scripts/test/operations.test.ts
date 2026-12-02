import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseEnv } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { TOPOLOGY_LINKS, TOPOLOGY_ROLES, tunnelConfigs } from "../lib/local-topology";
import { startTunnels, TunnelConfigSchema } from "../lib/loopback-tunnel";
import {
  rotateCoordinatorTokens,
  rotateInstitutionCommandToken,
  rotateInstitutionOperatorToken,
  stageInstitutionSigningKey,
} from "../lib/rotate";
import { backupStore, restoreStore, verifyBackup } from "../lib/sqlite-backup";

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "tp-ops-"));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function echoServer() {
  const server: Server = createServer((s) => s.on("data", (d) => s.write(`echo:${d}`)));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => new Promise((r) => server.close(r)));
  return (server.address() as { port: number }).port;
}
const roundTrip = (port: number, text: string) =>
  new Promise<string>((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    let got = "";
    s.on("data", (d) => {
      got += d;
      s.end();
    });
    s.on("error", () => resolve(`error:${got}`));
    s.on("close", () => resolve(got));
    s.write(text);
    setTimeout(() => s.destroy(), 2000);
  });

describe("loopback tunnel (PSK-authenticated link)", () => {
  it("carries traffic between loopback endpoints only for the link's own key", async () => {
    const target = await echoServer();
    const psk = randomBytes(32).toString("hex");
    const provider = await startTunnels({
      v: 1,
      role: "hangang",
      serve: [
        { name: "hangang", listenHost: "127.0.0.1", listenPort: 0, targetPort: target, peers: { coordinator: psk } },
      ],
    });
    closers.push(provider.close);
    const tlsPort = provider.ports.hangang as number;
    const good = await startTunnels({
      v: 1,
      role: "coordinator",
      connect: [{ name: "hangang", listenPort: 0, host: "127.0.0.1", port: tlsPort, psk }],
    });
    closers.push(good.close);
    expect(await roundTrip(good.ports.hangang as number, "ping")).toBe("echo:ping");
    // A role that is not party to the link (wrong key, or the right key under another identity) is refused.
    const events: string[] = [];
    const wrongKey = await startTunnels(
      {
        v: 1,
        role: "coordinator",
        connect: [
          { name: "hangang", listenPort: 0, host: "127.0.0.1", port: tlsPort, psk: randomBytes(32).toString("hex") },
        ],
      },
      (e) => events.push(e.event),
    );
    closers.push(wrongKey.close);
    expect(await roundTrip(wrongKey.ports.hangang as number, "ping")).not.toContain("echo");
    const wrongIdentity = await startTunnels({
      v: 1,
      role: "harbour",
      connect: [{ name: "hangang", listenPort: 0, host: "127.0.0.1", port: tlsPort, psk }],
    });
    closers.push(wrongIdentity.close);
    expect(await roundTrip(wrongIdentity.ports.hangang as number, "ping")).not.toContain("echo");
    expect(events).toContain("upstream-unavailable");
  });

  it("topology configs give each link its own key and only the needed links", () => {
    const configs = tunnelConfigs();
    for (const role of TOPOLOGY_ROLES) expect(TunnelConfigSchema.safeParse(configs[role]).success).toBe(true);
    const keys = TOPOLOGY_ROLES.flatMap((r) => configs[r].connect.map((c) => c.psk));
    expect(new Set(keys).size).toBe(TOPOLOGY_LINKS.length);
    // Institutions never connect to the payer signer, and the owner device never reaches an institution.
    expect(configs.hangang.connect.map((c) => c.name)).toEqual(["harbour"]);
    expect(configs.harbour.connect.map((c) => c.name)).toEqual(["hangang"]);
    expect(configs.owner.connect.map((c) => c.name).sort()).toEqual(["coordinator", "signer"]);
    expect(Object.keys(configs.signer.serve[0]?.peers ?? {}).sort()).toEqual(["coordinator", "owner"]);
    expect(configs.signer.connect).toEqual([]);
  });

  it("rejects reused link keys and duplicate listeners", () => {
    const psk = randomBytes(32).toString("hex");
    const r = TunnelConfigSchema.safeParse({
      v: 1,
      role: "coordinator",
      connect: [
        { name: "hangang", listenPort: 1, host: "h", port: 2, psk },
        { name: "harbour", listenPort: 1, host: "h", port: 3, psk },
      ],
    });
    expect(r.success).toBe(false);
  });
});

describe("store backup and restore", () => {
  it("backs up a live WAL store consistently and restores it verified", () => {
    const d = tmp();
    const db = join(d, "signer.db");
    const live = new DatabaseSync(db);
    live.exec("PRAGMA journal_mode = WAL; CREATE TABLE issued (k TEXT PRIMARY KEY, v TEXT)");
    for (let i = 0; i < 50; i++) live.prepare("INSERT INTO issued VALUES (?, ?)").run(`k${i}`, `v${i}`);
    const manifest = backupStore(db, join(d, "b.db"));
    expect(manifest.tables).toEqual({ issued: 50 });
    expect(statSync(join(d, "b.db")).mode & 0o777).toBe(0o600);
    expect(() => backupStore(db, join(d, "b.db"))).toThrow(/refusing to overwrite/);
    live.prepare("INSERT INTO issued VALUES ('late', 'x')").run();
    live.close();
    expect(verifyBackup(join(d, "b.db")).sha256).toBe(manifest.sha256);
    // Restore refuses to clobber a store unless explicitly replaced; replacing moves the old one aside.
    expect(() => restoreStore(join(d, "b.db"), db)).toThrow(/--replace/);
    const restored = restoreStore(join(d, "b.db"), db, { replace: true });
    expect(restored.tables).toEqual({ issued: 50 });
    expect(restored.movedAside && existsSync(restored.movedAside)).toBe(true);
    const fresh = restoreStore(join(d, "b.db"), join(d, "new.db"));
    expect(fresh.movedAside).toBeNull();
  });

  it("detects a corrupted or altered backup", () => {
    const d = tmp();
    const db = join(d, "x.db");
    const live = new DatabaseSync(db);
    live.exec("CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1)");
    live.close();
    backupStore(db, join(d, "b.db"));
    const bytes = readFileSync(join(d, "b.db"));
    bytes[bytes.length - 10] ^= 0xff;
    writeFileSync(join(d, "b.db"), bytes);
    expect(() => verifyBackup(join(d, "b.db"))).toThrow(/manifest/);
    expect(() => restoreStore(join(d, "b.db"), join(d, "y.db"))).toThrow();
    expect(existsSync(join(d, "y.db"))).toBe(false);
  });
});

describe("credential rotation", () => {
  const profile = (dir: string, data: Record<string, string>) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const f = join(dir, ".env.local");
    writeFileSync(
      f,
      Object.entries(data)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}\n`)
        .join(""),
      { mode: 0o600 },
    );
    return f;
  };
  it("rotates coordinator and paired institution tokens atomically, keeping other entries", () => {
    const d = tmp();
    const t = "a".repeat(32);
    const coord = profile(join(d, "c"), {
      APPROVER_TOKEN: t,
      ADMIN_TOKEN: `${t}b`,
      HANGANG_COORDINATOR_TOKEN: `${t}h`,
      OTHER: "keep",
    });
    const owner = profile(join(d, "o"), { APPROVER_TOKEN: t });
    const worker = profile(join(d, "w"), { COORDINATOR_TOKEN: `${t}h`, SIGNING_KEY: `0x${"11".repeat(32)}` });
    const result = rotateCoordinatorTokens({
      coordinator: coord,
      names: ["APPROVER_TOKEN", "ADMIN_TOKEN"],
      ownerApproverFile: owner,
    });
    expect(JSON.stringify(result)).not.toContain(t);
    const c1 = parseEnv(readFileSync(coord, "utf8"));
    expect(c1.APPROVER_TOKEN).not.toBe(t);
    expect(c1.ADMIN_TOKEN).not.toBe(`${t}b`);
    expect(c1.OTHER).toBe("keep");
    expect(parseEnv(readFileSync(owner, "utf8")).APPROVER_TOKEN).toBe(c1.APPROVER_TOKEN);
    expect(statSync(coord).mode & 0o777).toBe(0o600);
    rotateInstitutionCommandToken({ institution: "HANGANG-KR", coordinator: coord, worker });
    const c2 = parseEnv(readFileSync(coord, "utf8"));
    const w2 = parseEnv(readFileSync(worker, "utf8"));
    expect(c2.HANGANG_COORDINATOR_TOKEN).toBe(w2.COORDINATOR_TOKEN);
    expect(w2.COORDINATOR_TOKEN).not.toBe(`${t}h`);
    expect(w2.SIGNING_KEY).toBe(`0x${"11".repeat(32)}`);
    // Unpaired credentials are refused rather than silently diverging further.
    writeFileSync(worker, `COORDINATOR_TOKEN="${"z".repeat(32)}"\n`, { mode: 0o600 });
    expect(() => rotateInstitutionCommandToken({ institution: "HANGANG-KR", coordinator: coord, worker })).toThrow(
      /paired/,
    );
  });
  it("adds the institution operator credential to an older profile, then rotates it, in that profile only", () => {
    const d = tmp();
    const worker = profile(join(d, "w"), { SIGNING_KEY: `0x${"33".repeat(32)}`, COORDINATOR_TOKEN: "c".repeat(32) });
    const added = rotateInstitutionOperatorToken({ worker });
    expect(added).toMatchObject({ added: true, restart: ["institution"] });
    const w1 = parseEnv(readFileSync(worker, "utf8"));
    expect(w1.OPERATOR_TOKEN?.length).toBeGreaterThanOrEqual(32);
    expect(w1.OPERATOR_TOKEN).not.toBe(w1.COORDINATOR_TOKEN);
    expect(w1.COORDINATOR_TOKEN).toBe("c".repeat(32));
    expect(JSON.stringify(added)).not.toContain(w1.OPERATOR_TOKEN);
    expect(rotateInstitutionOperatorToken({ worker }).added).toBe(false);
    expect(parseEnv(readFileSync(worker, "utf8")).OPERATOR_TOKEN).not.toBe(w1.OPERATOR_TOKEN);
    expect(statSync(worker).mode & 0o777).toBe(0o600);
    const coordinator = profile(join(d, "c"), { HANGANG_COORDINATOR_TOKEN: "c".repeat(32) });
    expect(() => rotateInstitutionOperatorToken({ worker: coordinator })).toThrow(/not an institution/);
  });
  it("stages an institution signing key without touching the live profile", () => {
    const d = tmp();
    const worker = profile(join(d, "w"), { SIGNING_KEY: `0x${"22".repeat(32)}`, COORDINATOR_TOKEN: "c".repeat(32) });
    const before = readFileSync(worker, "utf8");
    const staged = stageInstitutionSigningKey({ worker });
    expect(readFileSync(worker, "utf8")).toBe(before);
    expect(staged.newSigner).not.toBe(staged.previousSigner);
    const next = parseEnv(readFileSync(staged.staged, "utf8"));
    expect(next.COORDINATOR_TOKEN).toBe("c".repeat(32));
    expect(statSync(staged.staged).mode & 0o777).toBe(0o600);
    expect(() => stageInstitutionSigningKey({ worker })).toThrow(/already exists/);
  });
});
