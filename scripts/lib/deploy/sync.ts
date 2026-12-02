import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import type { Paths } from "./context";
import type { Host } from "./host";
import { findSecretShapes } from "./sanitize";
import { atomicWrite } from "./state";

/**
 * Feedback channel to the agent through the private repository, using the Git credential the VM already has for it.
 *
 *   status:   the controller pushes sanitized reports to branch ops/oci-status (a separate history; nothing else).
 *   requests: the controller reads branch ops/oci-requests (requests.json) and accepts ONLY: diagnose, retry of a
 *             read-only stage, and upgrade to a commit, which is shown to the owner as an approval request and is
 *             never applied without the typed code. There is no command channel: no request can name a command.
 *
 * Every file is scanned for configured secret values and credential shapes before the commit; one finding aborts the
 * push. Raw proof bundles, profiles, databases and logs with environment content are never included.
 */
export const STATUS_BRANCH = "ops/oci-status";
export const REQUEST_BRANCH = "ops/oci-requests";

const RequestSchema = z.object({
  id: z.string().regex(/^[\w.-]{4,64}$/),
  action: z.enum(["diagnose", "retry", "upgrade"]),
  stage: z
    .string()
    .regex(/^[\w-]{1,40}$/)
    .optional(),
  sha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
  note: z.string().max(300).optional(),
});
export type RemoteRequest = z.infer<typeof RequestSchema>;

const SYNC_FILES = (p: Paths) => [
  { from: join(p.reportDir, "status.json"), to: "status.json" },
  { from: join(p.reportDir, "STATUS.md"), to: "STATUS.md" },
  ...dirFiles(join(p.reportDir, "diagnostics"), "diagnostics"),
  ...dirFiles(join(p.reportDir, "evidence"), "evidence"),
  ...[
    "oci-preflight-1130.json",
    "measure-idle.json",
    "measure-s1.json",
    "measure-after.json",
    "measure-s1-177.json",
    "measure-after-177.json",
    "spending-audit.json",
    "spending-audit-mainnet.json",
    "proof-verify.json",
    "proof-verify-mainnet.json",
    "ledger-check.txt",
    "ledger-check-mainnet.txt",
    "mainnet-budget-1130.json",
    "ai-procure-testnet.json",
    "ai-procure-mainnet.json",
    "spending-audit-ai.json",
    "proof-verify-ai.json",
  ].map((f) => ({ from: join(p.work, f), to: `work/${f}` })),
  { from: p.deployment177, to: "deployments/177.json" },
];

function dirFiles(dir: string, prefix: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && statSync(join(dir, f)).isFile())
    .map((f) => ({ from: join(dir, f), to: `${prefix}/${f}` }));
}

async function remoteUrl(host: Host, p: Paths) {
  const r = await host.run("git", ["-C", p.original, "remote", "get-url", "origin"], { timeoutMs: 10_000 });
  const url = r.out.trim();
  return r.code === 0 && url ? url : null;
}

export type SyncResult = { ok: boolean; detail: string };

export async function syncStatus(
  host: Host,
  p: Paths,
  secrets: readonly string[],
  message: string,
): Promise<SyncResult> {
  const url = await remoteUrl(host, p);
  if (!url) return { ok: false, detail: "no origin URL in ~/travelpass" };
  const dir = join(p.stateDir, "sync");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const git = (...a: string[]) => host.run("git", ["-C", dir, ...a], { timeoutMs: 90_000 });
  if (!existsSync(join(dir, ".git"))) await git("init", "-q");
  const fetched = await git("fetch", "-q", url, `+refs/heads/${STATUS_BRANCH}:refs/remotes/status`);
  if (fetched.code === 0) await git("reset", "-q", "--mixed", "refs/remotes/status");
  for (const f of readdirSync(dir)) if (f !== ".git") rmSync(join(dir, f), { recursive: true, force: true });
  const findings: string[] = [];
  for (const f of SYNC_FILES(p)) {
    if (!existsSync(f.from)) continue;
    const text = readFileSync(f.from, "utf8");
    const bad = findSecretShapes(text, secrets);
    if (bad.length) {
      findings.push(`${f.to}: ${bad.join(", ")}`);
      continue;
    }
    mkdirSync(join(dir, f.to, ".."), { recursive: true });
    copyFileSync(f.from, join(dir, f.to));
  }
  if (findings.length)
    return {
      ok: false,
      detail: `sync refused, ${findings.length} file(s) look secret-bearing: ${findings.map((x) => x.split(":")[0]).join(", ")}`,
    };
  atomicWrite(
    join(dir, "README.md"),
    "Sanitized status of the TravelPass OCI deployment controller (written by the VM). Never edit by hand.\n",
    0o644,
  );
  await git("add", "-A");
  const commit = await git(
    "-c",
    "user.name=TravelPass OCI controller",
    "-c",
    "user.email=ops@invalid",
    "commit",
    "-q",
    "-m",
    message.slice(0, 120),
  );
  if (commit.code !== 0 && !/nothing to commit/.test(commit.out)) return { ok: false, detail: "commit failed" };
  const push = await git("push", "-q", url, `HEAD:refs/heads/${STATUS_BRANCH}`);
  return push.code === 0
    ? { ok: true, detail: `pushed ${STATUS_BRANCH}` }
    : { ok: false, detail: "push refused (credential or network); the local report stays in ~/tp-deploy/report" };
}

export async function pollRequests(host: Host, p: Paths): Promise<RemoteRequest[]> {
  const url = await remoteUrl(host, p);
  if (!url) return [];
  const dir = join(p.stateDir, "sync");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(join(dir, ".git"))) await host.run("git", ["-C", dir, "init", "-q"], { timeoutMs: 10_000 });
  const f = await host.run(
    "git",
    ["-C", dir, "fetch", "-q", url, `+refs/heads/${REQUEST_BRANCH}:refs/remotes/requests`],
    { timeoutMs: 60_000 },
  );
  if (f.code !== 0) return [];
  const show = await host.run("git", ["-C", dir, "show", "refs/remotes/requests:requests.json"], { timeoutMs: 10_000 });
  if (show.code !== 0) return [];
  return parseRequests(show.out, processedRequests(p));
}

export function parseRequests(text: string, processed: readonly string[]): RemoteRequest[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { requests?: unknown[] })?.requests)
      ? (raw as { requests: unknown[] }).requests
      : [];
  return list.flatMap((r) => {
    const parsed = RequestSchema.safeParse(r);
    return parsed.success && !processed.includes(parsed.data.id) ? [parsed.data] : [];
  });
}

const processedFile = (p: Paths) => join(p.stateDir, "requests-processed.json");
export function processedRequests(p: Paths): string[] {
  try {
    return JSON.parse(readFileSync(processedFile(p), "utf8")) as string[];
  } catch {
    return [];
  }
}
export function markProcessed(p: Paths, id: string) {
  atomicWrite(processedFile(p), JSON.stringify([...processedRequests(p), id]));
}

export const _name = basename;
