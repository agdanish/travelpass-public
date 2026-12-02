import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Operation } from "./approval";
import type { Host, RunOptions, RunResult } from "./host";
import type { DeployState, StageRecord, TxRef } from "./state";

/** Public facts of the deployment (also in DEPLOYMENT_COMMAND_CENTRE_2026-11-30.md). Never secrets. */
export const FIXED = {
  principal: "0x4bFf6A10E51d47F90138D3427E9a438e9b550D41",
  deployer: "0xC95C3D64F912B31f1C3c11C5fA69648F39Bf5cbf",
  instHangang: "0x820a2e19982c2811F459343d4Ee19502E3F7001b",
  instHarbour: "0x0aA17e6081Ba1A254c884381797e5227a803235d",
  regulator: "0x753262c42B791f83Db8F66c0907CD479193971a3",
  sepoliaUsdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  settlementChainId: 11155111,
  testnetChainId: 133,
  mainnetChainId: 177,
  /** SHA-256 of the historical evidence bundles (MASTER_SESSION_HANDOVER.md §E). */
  s1BundleSha256: "afa3e3e35cb0a9877a25befa601bb10f89a2973743a2703a5257ed9a5bdf91e4",
  r7BundleSha256: "932ac15dcd7ba263401e40649796bfd43fcbc52c7426104ae559efa4f17aedad",
  /** The original checkout is never modified; its HEAD is recorded and re-checked. */
  originalHead: "23a086f",
  signerMaxRaw: "1100000",
  signerDailyRaw: "5000000",
  /** Minimum payer test-USDC balance before the S1 approval is requested (S1 is about 0.50 USDC). */
  minPayerUsdcRaw: 600_000n,
} as const;

export type Net = "testnet" | "mainnet";

export function paths(home: string, release: string) {
  const p = (...s: string[]) => join(home, ...s);
  return {
    home,
    release,
    original: p("travelpass"),
    originalEnv: p("travelpass", ".env.local"),
    work: p("tp-verify-work"),
    stateDir: p("tp-deploy"),
    reportDir: p("tp-deploy", "report"),
    heldDir: p("tp-deploy", "held"),
    oldProfiles: p("tp-profiles"),
    archive: p("tp-archive-1128"),
    archive1130: p("tp-archive-1130"),
    ownerDir: p("tp-owner-1130"),
    ownerEnv: p("tp-owner-1130", ".env.local"),
    ownerAddress: p("tp-owner-1130", "address.json"),
    source: (n: Net) => p("tp-source-1130", n, ".env.local"),
    profiles: (n: Net) => (n === "testnet" ? p("tp-profiles-1130") : p("tp-profiles-177")),
    world: (n: Net) => (n === "testnet" ? p("tp-world-1130.json") : p("tp-world-177.json")),
    bundle: (n: Net) => p("tp-verify-work", n === "testnet" ? "final-bundle.json" : "mainnet-bundle.json"),
    s1Historical: p("tp-verify-work", "s1.json"),
    r7Historical: p("tp-verify-work", "r7-bundle.json"),
    releaseEnv: join(release, ".env.local"),
    deployment177: join(release, "deployments", "177.json"),
  };
}
export type Paths = ReturnType<typeof paths>;

export type ErrorClass =
  | "transient-network"
  | "memory-exhaustion"
  | "resource"
  | "config"
  | "missing-credential"
  | "missing-evidence"
  | "integrity"
  | "dirty-checkout"
  | "release-mismatch"
  | "backup-failed"
  | "service-startup"
  | "partial-assurance"
  | "rpc-disagreement"
  | "chain-uncertain"
  | "owner-declined"
  | "budget"
  | "unexpected-outcome"
  | "evidence-rejected"
  | "unknown";

export type Outcome =
  | {
      status: "done";
      outputs?: Record<string, unknown>;
      evidence?: string[];
      txs?: TxRef[];
      note?: string;
      exitCode?: number | null;
    }
  | {
      status: "failed";
      errorClass: ErrorClass;
      message: string;
      transient?: boolean;
      next: string;
      logTail?: string;
      exitCode?: number | null;
      outputs?: Record<string, unknown>;
    }
  | { status: "awaiting-owner"; message: string; next: string; outputs?: Record<string, unknown> }
  | { status: "uncertain"; message: string; next: string; outputs?: Record<string, unknown>; txs?: TxRef[] }
  | { status: "skipped"; note: string; outputs?: Record<string, unknown> };

export type ReconcileResult = Outcome | { status: "pending"; note: string };

export type Phase = "prepare" | "testnet" | "mainnet" | "evidence" | "publish" | "owner" | "cleanup";

export type StageDef = {
  id: string;
  title: string;
  phase: Phase;
  /** Step of DEPLOYMENT_COMMAND_CENTRE_2026-11-30.md this stage automates. */
  runbook: string;
  kind: "auto" | "approval" | "owner";
  /** Reads only: no chain write, no payment, no credential or profile change. Remote retry requests are limited to these. */
  readOnly?: boolean;
  /** Needs the services stopped and memory headroom (installs, builds, local anvil). */
  heavy?: boolean;
  /** A failure is recorded honestly but does not stop the sequence. */
  optional?: boolean;
  requires: string[];
  /** Bounded automatic retries for transient failures. */
  retries?: number;
  /** Plan text: what the stage runs (no secrets). */
  plan: string;
  /** Spends from the mainnet deployer: counted against the owner-approved mainnet cap. */
  spends?: "mainnet-deployer";
  propose?: (ctx: Ctx) => Promise<Operation | Outcome>;
  run: (ctx: Ctx, op?: Operation) => Promise<Outcome>;
  /** Decides, from live state, what happened to a stage that was interrupted or is uncertain. Never re-sends. */
  reconcile?: (ctx: Ctx) => Promise<ReconcileResult>;
};

export class Ctx {
  constructor(
    readonly host: Host,
    readonly p: Paths,
    readonly state: DeployState,
    readonly rec: StageRecord,
    readonly persist: () => void,
  ) {}

  get out() {
    return this.rec.outputs;
  }
  stage(id: string): StageRecord | undefined {
    return this.state.stages[id];
  }
  log(message: string) {
    this.state.events.push({ at: this.host.now().toISOString(), stage: this.rec.id, message });
    this.host.print(`[${this.rec.id}] ${message}`);
  }
  /** Saves an intermediate fact durably before the next step (write-ahead for flow ids, nonces, balances). */
  remember(outputs: Record<string, unknown>) {
    Object.assign(this.rec.outputs, outputs);
    this.persist();
  }
  pnpm(args: string[], o: RunOptions = {}): Promise<RunResult> {
    return this.host.run("pnpm", ["-s", ...args], {
      cwd: this.p.release,
      timeoutMs: 10 * 60_000,
      log: `${this.rec.id}-${this.rec.attempts}-${args[0]?.replace(/[^\w:-]/g, "")}.log`,
      ...o,
    });
  }
  sh(cmd: string, args: string[], o: RunOptions = {}) {
    return this.host.run(cmd, args, { cwd: this.p.release, timeoutMs: 5 * 60_000, ...o });
  }
  readJson<T = Record<string, unknown>>(file: string): T | null {
    try {
      return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
    } catch {
      return null;
    }
  }
}

export const tail = (s: string, n = 40) => s.split("\n").slice(-n).join("\n");
