import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The owner approval prompt must not outlive the quote: a prompt that is still waiting when validBefore passes ends by
 * itself, signs nothing and sends nothing (1 Dec: a prompt sat open for 8 minutes after its quote expired).
 */
const root = resolve(import.meta.dirname, "..", "..");
const servers: Server[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function run(validBeforeInMs: number, stdin?: string) {
  const posts: string[] = [];
  const validBefore = String(Math.floor((Date.now() + validBeforeInMs) / 1000));
  const server = createServer((req, res) => {
    if (req.url === "/pending") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify([
          {
            recordId: `0x${"ab".repeat(32)}`,
            signingDigest: `0x${"cd".repeat(32)}`,
            preparationHash: `0x${"ef".repeat(32)}`,
            payer: `0x${"11".repeat(20)}`,
            to: `0x${"22".repeat(20)}`,
            value: "500151",
            chainId: 11155111,
            token: `0x${"33".repeat(20)}`,
            originatorInstitution: "HANGANG-KR",
            beneficiaryInstitution: "HARBOUR-HK",
            validBefore,
          },
        ]),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/approvals") {
      posts.push(req.url);
      res.end("{}");
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  servers.push(server);
  const dir = mkdtempSync(join(tmpdir(), "tp-sa-"));
  dirs.push(dir);
  mkdirSync(join(dir, "owner"));
  const env = join(dir, "owner", ".env.local");
  writeFileSync(env, `OWNER_APPROVER_KEY=0x${"5e".repeat(32)}\n`);
  chmodSync(env, 0o600);
  const child = spawn(
    "node",
    [
      "--import",
      "tsx",
      "scripts/signer-approve.ts",
      "--secrets",
      env,
      "--signer",
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    ],
    { cwd: root },
  );
  let out = "";
  child.stdout.on("data", (b) => {
    out += b;
  });
  child.stderr.on("data", (b) => {
    out += b;
  });
  if (stdin !== undefined) setTimeout(() => child.stdin.write(stdin), 1500);
  const started = Date.now();
  const code = await new Promise<number | null>((done) => {
    const kill = setTimeout(() => child.kill("SIGKILL"), 40_000);
    child.on("close", (c) => {
      clearTimeout(kill);
      done(c);
    });
  });
  return { code, out, posts, tookMs: Date.now() - started };
}

describe("owner approval prompt and quote expiry", () => {
  it("a prompt left unanswered past validBefore ends by itself: nothing signed, nothing sent", async () => {
    const r = await run(6_000); // stdin stays open and silent
    expect(r.out).toMatch(/EXPIRED at .* while waiting: nothing was signed and nothing was sent/);
    expect(r.posts).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.tookMs).toBeLessThan(30_000);
  }, 60_000);
  it("an answer before expiry still signs and sends exactly one approval", async () => {
    const r = await run(60_000, "yes\n");
    expect(r.out).toMatch(/Payer signer rejected|Approval accepted/);
    expect(r.posts).toEqual(["/approvals"]);
  }, 60_000);
  it("a request that is already expired is skipped without a prompt", async () => {
    const r = await run(-5_000);
    expect(r.out).toMatch(/Skipped a signing request .* quote expired/);
    expect(r.posts).toEqual([]);
  }, 60_000);
});
