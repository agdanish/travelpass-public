import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Durable deployment state: one JSON file written atomically (temporary file, fsync, rename, directory fsync) and an
 * exclusive lock file so two controllers can never run at once. A stale lock (its process is gone) is taken over and
 * the takeover is recorded as an event.
 */
export const STAGE_STATUSES = [
  "pending",
  "running",
  "done",
  "failed",
  "blocked",
  "awaiting-approval",
  "awaiting-owner",
  "uncertain",
  "skipped",
] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

const TxSchema = z.object({ label: z.string(), kind: z.string(), hash: z.string(), chainId: z.number() });
export type TxRef = z.infer<typeof TxSchema>;

const ApprovalRecordSchema = z.object({
  digest: z.string(),
  code: z.string(),
  status: z.enum(["requested", "approved", "rejected", "consumed", "expired"]),
  requestedAt: z.string(),
  decidedAt: z.string().optional(),
  expiresAt: z.string(),
  summary: z.record(z.string(), z.unknown()),
});
export type ApprovalRecord = z.infer<typeof ApprovalRecordSchema>;

export const StageRecordSchema = z.object({
  id: z.string(),
  runId: z.string(),
  releaseSha: z.string(),
  inputFingerprint: z.string().default(""),
  status: z.enum(STAGE_STATUSES),
  prerequisites: z.array(z.object({ id: z.string(), status: z.string() })).default([]),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  exitCode: z.number().nullable().default(null),
  attempts: z.number().default(0),
  evidence: z.array(z.object({ path: z.string(), sha256: z.string() })).default([]),
  outputs: z.record(z.string(), z.unknown()).default({}),
  approval: ApprovalRecordSchema.optional(),
  txs: z.array(TxSchema).default([]),
  recovery: z.string().optional(),
  error: z.object({ class: z.string(), message: z.string() }).optional(),
  nextSafeAction: z.string().default(""),
});
export type StageRecord = z.infer<typeof StageRecordSchema>;

export const StateSchema = z.object({
  version: z.literal(1),
  runId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  releaseSha: z.string(),
  mode: z.enum(["live", "simulate"]),
  settings: z.object({ sync: z.boolean().default(false) }).default({ sync: false }),
  stages: z.record(z.string(), StageRecordSchema).default({}),
  /** Every approval digest ever consumed: an approval can never be replayed, even after a stage is reset. */
  consumedApprovals: z.array(z.string()).default([]),
  /** Owner-approved mainnet spending cap (HSK, decimal string) and the sum of approved per-operation maxima. */
  mainnetBudget: z
    .object({ capHsk: z.string().nullable().default(null), committedHsk: z.string().default("0") })
    .default({ capHsk: null, committedHsk: "0" }),
  events: z.array(z.object({ at: z.string(), stage: z.string().optional(), message: z.string() })).default([]),
});
export type DeployState = z.infer<typeof StateSchema>;

export function newState(releaseSha: string, mode: DeployState["mode"], now = new Date()): DeployState {
  return StateSchema.parse({
    version: 1,
    runId: randomUUID(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    releaseSha,
    mode,
  });
}

export class StateStore {
  readonly file: string;
  readonly lockFile: string;
  constructor(readonly dir: string) {
    this.file = join(dir, "state.json");
    this.lockFile = join(dir, "controller.lock");
  }

  exists() {
    return existsSync(this.file);
  }

  load(): DeployState {
    return StateSchema.parse(JSON.parse(readFileSync(this.file, "utf8")));
  }

  save(state: DeployState, now = new Date()) {
    state.updatedAt = now.toISOString();
    if (state.events.length > 300) state.events = state.events.slice(-300);
    atomicWrite(this.file, `${JSON.stringify(StateSchema.parse(state), null, 2)}\n`);
  }

  /** Exclusive lock. Returns a release function. Throws LockHeld with the holder's pid when another run is alive. */
  lock(isAlive: (pid: number) => boolean = processAlive): { release: () => void; tookOverFrom: number | null } {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    let tookOverFrom: number | null = null;
    for (let i = 0; i < 2; i++) {
      try {
        const fd = openSync(this.lockFile, "wx", 0o600);
        writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
        fsyncSync(fd);
        closeSync(fd);
        const release = () => {
          try {
            const holder = JSON.parse(readFileSync(this.lockFile, "utf8")) as { pid: number };
            if (holder.pid === process.pid) rmSync(this.lockFile);
          } catch {
            // already gone
          }
        };
        return { release, tookOverFrom };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        let pid = -1;
        try {
          pid = Number((JSON.parse(readFileSync(this.lockFile, "utf8")) as { pid: number }).pid);
        } catch {
          pid = -1;
        }
        if (pid > 0 && isAlive(pid)) throw new LockHeld(pid);
        rmSync(this.lockFile, { force: true });
        tookOverFrom = pid;
      }
    }
    throw new Error("could not acquire the controller lock");
  }
}

export class LockHeld extends Error {
  constructor(readonly pid: number) {
    super(`another deployment controller is running (pid ${pid}); attach to it with: tmux attach -t tp-deploy`);
  }
}

export function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function atomicWrite(file: string, content: string, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  const fd = openSync(tmp, "w", mode);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
  try {
    const dfd = openSync(dirname(file), "r");
    fsyncSync(dfd);
    closeSync(dfd);
  } catch {
    // directory fsync is best effort on filesystems that refuse it
  }
}
