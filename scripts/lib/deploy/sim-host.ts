import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { FIXED, type Paths } from "./context";
import type { ChainReader, Host, HttpResult, Proc, Resources, RunOptions, RunResult } from "./host";
import { redact } from "./sanitize";

/**
 * A simulated OCI VM for testing the controller: every command, HTTP call, chain read and typed answer is emulated
 * in memory and in a temporary home directory. Nothing real is executed, no network is touched, nothing is signed.
 * Faults can be injected to exercise every failure and recovery path.
 */
export type Fault =
  | "dirty"
  | "release-mismatch"
  | "missing-bundle"
  | "missing-credential"
  | "backup-fail"
  | "install-transient-once"
  | "preflight-transient-always"
  | "services-oom"
  | "memory-low"
  | "rpc-disagreement"
  | "proof-partial"
  | "audit-unexplained"
  | "s2-wrong-reason"
  | "deploy-crash-after-send"
  | "deploy-fail-nothing-sent"
  | "fund-partial-once"
  | "payer-unfunded"
  | "evidence-refused"
  | "publish-auth"
  | "model-fallback"
  | "measure-thrash-once"
  | "owner-wait-expires"
  | "owner-wait-expires-after-signature"
  | "owner-declines"
  | "consent-expired"
  | "signer-unavailable"
  | "authorization-expired-unused"
  | "authorization-live-unused"
  | "consent-mismatch"
  | "signer-lag"
  | "owner-no-sign";

// Assembled at run time so no credential-shaped literal sits in the (publicly exported) source.
const FAKE_GIT_TOKEN = ["gh", "p_", "abcdefghijklmnopqrstuvwxyz0123"].join("");
const SHA = "1".repeat(40);
const hex = (n: number, len = 64) => `0x${n.toString(16).padStart(len, "0")}`;
const OWNER_KEY = `0x${"ab".repeat(32)}`;
const SIM_SECRET = `0x${"5e".repeat(32)}`;

export class SimHost implements Host {
  readonly simulated = true;
  readonly releaseSha = SHA;
  commands: string[] = [];
  printed: string[] = [];
  answers: (string | null)[] = [];
  faults = new Set<Fault>();
  private clock = Date.parse("2026-11-30T12:00:00Z");
  private up = new Set<string>();
  /** Test hook: a role dies (for example the coordinator killed for memory). */
  killRole(name: string) {
    this.up.delete(name);
  }
  private flows: {
    id: string;
    scenario: string;
    state: string;
    reason: string | null;
    createdAt: string;
    stage: number;
    txs: { kind: string; hash: string; chainId: number }[];
    net: number;
    key?: string;
    detail?: string;
    voidAt?: string;
    consentExpires?: number;
  }[] = [];
  private issued = 0;
  /** validBefore (unix s) of the authorization issued by a flow that then ended (fault authorization-live-unused). */
  private liveAuthUntilS = 0;
  private counter = 1;
  private onceUsed = new Set<string>();
  private secrets: readonly string[] = [];
  balances = new Map<string, bigint>();
  nonces = new Map<string, number>();
  codes = new Map<string, string>();
  usdc = 2_000_000n;
  memAvailableMiB = 400;
  p!: Paths;

  constructor(
    readonly home: string,
    private readonly opts: { autoApprove?: boolean } = {},
  ) {
    this.balances.set(FIXED.deployer.toLowerCase(), 18_410_000_000_000_000_000n);
  }

  /** Creates the VM layout: original checkout with its profile, release checkout, historical bundles, old profiles. */
  seed(p: Paths) {
    this.p = p;
    for (const d of [
      p.original,
      p.release,
      p.work,
      join(p.oldProfiles, "PAYER-SIGNER"),
      join(p.release, "deployments"),
    ])
      mkdirSync(d, { recursive: true });
    if (!this.faults.has("missing-credential")) {
      writeFileSync(
        p.originalEnv,
        `LEDGER_NETWORK=hsk-testnet\nHSP_MODE=mock\nAPPROVAL_MODE=interactive\nSETTLEMENT_CHAIN_ID=11155111\nHSP_MERCHANT_NAME="TravelPass Team"\nDEPLOYER_PK=${SIM_SECRET}\nLEDGER_RPC_URL=https://rpc.example/key123\n`,
        { mode: 0o600 },
      );
      chmodSync(p.originalEnv, 0o600);
    }
    writeFileSync(join(p.release, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
    if (!this.faults.has("missing-bundle")) writeFileSync(p.s1Historical, '{"v":3}\n');
    writeFileSync(p.r7Historical, '{"v":4}\n');
    writeFileSync(join(p.oldProfiles, "PAYER-SIGNER", "signer.db"), "sqlite");
    writeFileSync(join(p.oldProfiles, "PAYER-SIGNER", "signer.db-wal"), "wal");
  }

  setSecrets(secrets: readonly string[]) {
    this.secrets = secrets;
  }
  redact(text: string) {
    return redact(text, this.secrets);
  }
  print(line: string) {
    this.printed.push(this.redact(line));
  }
  secretAnswers: (string | null)[] = [];
  /** Lists one expired signing request at the signer, as the real signer does after a quote expired. */
  staleSigning = false;
  async promptSecret(): Promise<string | null> {
    return this.secretAnswers.length ? (this.secretAnswers.shift() ?? null) : null;
  }
  addSecret(value: string) {
    const v = value.trim().replace(/^0x/i, "").toLowerCase();
    if (v.length >= 12) this.secrets = [...this.secrets, v];
  }
  async prompt(): Promise<string | null> {
    if (this.answers.length) return this.answers.shift() ?? null;
    if (!this.opts.autoApprove) return null;
    const code = [...this.printed]
      .reverse()
      .join("\n")
      .match(/APPROVAL CODE\s+([0-9A-F]{4}-[0-9A-F]{4})/)?.[1];
    return code ?? null;
  }
  async waitLine() {
    return null;
  }
  async sleep(ms: number) {
    this.clock += ms;
  }
  now() {
    return new Date(this.clock);
  }
  advance(ms: number) {
    this.clock += ms;
  }
  kill() {
    this.up.clear();
  }
  resources(): Resources {
    return {
      memTotalMiB: 952,
      memAvailableMiB: this.faults.has("memory-low") ? 50 : this.memAvailableMiB,
      swapTotalMiB: 3072,
      swapFreeMiB: this.faults.has("memory-low") ? 100 : 2800,
      diskFreeMiB: 20_000,
    };
  }
  processes(pattern: RegExp): Proc[] {
    return [...this.up]
      .map((name, i) => ({
        pid: 1000 + i,
        cmd: `node --import tsx scripts/${name === "hangang" || name === "harbour" ? "institution" : name === "signer" ? "signer" : name === "vendor" ? "vendor" : "coordinator"}-serve.ts`,
        rssMiB: 150,
      }))
      .filter((x) => pattern.test(x.cmd));
  }

  chain: ChainReader = {
    balanceWei: async (_c, a) => this.balances.get(a.toLowerCase()) ?? 0n,
    nonce: async (_c, a) => this.nonces.get(a.toLowerCase()) ?? 0,
    code: async (_c, a) => this.codes.get(a.toLowerCase()) ?? "0x",
    erc20Balance: async () => (this.faults.has("payer-unfunded") ? 10n : this.usdc),
  };

  private once(f: Fault) {
    if (!this.faults.has(f) || this.onceUsed.has(f)) return false;
    this.onceUsed.add(f);
    return true;
  }

  async run(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
    const r = await this.exec(cmd, args, o);
    return { ...r, out: this.redact(r.out) };
  }

  private async exec(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
    const line = [cmd, ...args].join(" ");
    this.commands.push(line);
    const ok = (out = ""): RunResult => ({ code: 0, out, timedOut: false });
    const exit = (code: number, out = ""): RunResult => ({ code, out, timedOut: false });
    const a = (name: string) => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? "") : "");
    const pn = cmd === "pnpm" ? args.filter((x) => x !== "-s") : [];
    const script = pn[0] === "exec" ? pn[1] : pn[0];
    if (cmd === "uname") return ok("x86_64\n");
    if (cmd === "node") return ok("v22.23.5\n");
    if (cmd === "pnpm" && args[0] === "--version") return ok("10.28.0\n");
    if (cmd.endsWith("forge")) return ok("forge Version: 1.5.1-stable\n");
    if (cmd === "sudo" || cmd === "shred") return ok();
    if (cmd === "bash" && args[0] === "scripts/ops-measure.sh") {
      const thrash = a("--label") === "idle" && this.once("measure-thrash-once");
      writeFileSync(
        a("--out"),
        JSON.stringify({
          label: a("--label"),
          rolesRunning: this.up.size,
          memAvailableMiB: this.memAvailableMiB,
          verdict: thrash ? "FAIL" : "PASS",
          reasons: thrash ? "sustained swap-in 1982 KiB/s > 50 (thrashing)" : "",
        }),
      );
      return ok(thrash ? "RESULT: FAIL" : "RESULT: PASS");
    }
    if (cmd === "tmux") return this.tmux(args);
    if (cmd === "git") return this.git(args, o);
    if (cmd !== "pnpm") return exit(127, `sim: unknown command ${cmd}`);
    switch (script) {
      case "install":
        if (this.once("install-transient-once")) return exit(1, "ERR_PNPM_FETCH ECONNRESET registry");
        mkdirSync(join(o.cwd ?? this.p.release, "node_modules"), { recursive: true });
        writeFileSync(join(o.cwd ?? this.p.release, "node_modules", ".modules.yaml"), "x");
        return ok("Done");
      case "oci:preflight":
        if (this.faults.has("preflight-transient-always")) return exit(1, "RESULT: FAIL fetch failed ETIMEDOUT");
        writeFileSync(a("--out"), JSON.stringify({ result: "PASS" }));
        return ok("RESULT: PASS");
      case "ops:backup":
        if (pn[1] === "backup") {
          if (this.faults.has("backup-fail")) return exit(1, '{"ok":false,"error":"integrity"}');
          copyFileSync(a("--db"), a("--out"));
          return ok('{"ok":true}');
        }
        return ok('{"ok":true,"mode":"verify"}');
      case "proof:verify":
        return this.verify(a("--file"), Boolean(o.env?.LEDGER_NETWORK));
      case "signer:approver-key":
        writeFileSync(a("--out"), `OWNER_APPROVER_KEY=${OWNER_KEY}\n`, { mode: 0o600 });
        return ok('{"address":"0x5A2e35C8b9F5D7D2B1e7a4cF0b1E8a7a0F2b3c4d"}');
      case "isolated:descriptor": {
        const src = parseEnv(readFileSync(a("--secrets"), "utf8"));
        const chainId = src.LEDGER_NETWORK === "hsk-mainnet" ? 177 : 133;
        const d =
          chainId === 177
            ? JSON.parse(readFileSync(join(this.p.release, "deployments", "177.json"), "utf8"))
            : {
                registry: "0xf74Ba092e3a5bA6b4De0aAC4Ec89d7EE7C3B1Df5",
                ledger: "0xD37f5c71cF8C2b8Ee2B4A3fC8bDf1f3E6B8eA069",
              };
        writeFileSync(
          a("--out"),
          JSON.stringify({
            coordinatorUrl: "http://127.0.0.1:4000/",
            institutions: {
              "HANGANG-KR": { endpoint: "http://127.0.0.1:4101/a2a" },
              "HARBOUR-HK": { endpoint: "http://127.0.0.1:4102/a2a" },
            },
            payerSigner: { endpoint: "http://127.0.0.1:4103/" },
            vendorSigner: { endpoint: "http://127.0.0.1:4104/" },
            deployment: { chainId, registry: d.registry, ledger: d.ledger },
          }),
        );
        return ok();
      }
      case "institution:profiles": {
        for (const d of ["coordinator", "HANGANG-KR", "HARBOUR-HK", "PAYER-SIGNER", "VENDOR-SIGNER"]) {
          mkdirSync(join(a("--out"), d), { recursive: true, mode: 0o700 });
          writeFileSync(
            join(a("--out"), d, ".env.local"),
            d === "coordinator"
              ? `APPROVER_TOKEN=${"t".repeat(32)}\n${args.includes("--llm") ? `LLM_PROVIDER=gemini\nLLM_MODEL=gemini-3.5-flash-lite\nLLM_API_KEY=${SIM.LLM_KEY}\n` : "LLM_PROVIDER=none\n"}`
              : `ROLE_PK=${SIM_SECRET}\n`,
            { mode: 0o600 },
          );
        }
        return ok("Isolated profiles created.");
      }
      case "ai:probe": {
        const env = parseEnv(readFileSync(a("--secrets"), "utf8"));
        const good = env.LLM_API_KEY === SIM.LLM_KEY && !this.faults.has("model-fallback");
        return {
          code: good ? 0 : 2,
          out: JSON.stringify({
            modelDriven: good,
            source: good ? "llm" : "deterministic",
            responseModel: good ? "gemini-3.5-flash-lite" : null,
            responseId: good ? "sim-probe-1" : null,
            note: good ? "accepted" : "provider returned HTTP 400",
          }),
          timedOut: false,
        };
      }
      case "ops:check":
      case "verify:blockscout":
        return ok();
      case "rehearsal:preflight":
        return this.rehearsal(args);
      case "coordinator:approve":
        return this.coordinatorApprove(a("--start"), args);
      case "signer:approve":
        // owner-no-sign: the owner leaves the prompt without typing yes. signer-lag: the approval is accepted but the
        // signer only signs on the coordinator's next poll (a few seconds later, after its chain calls).
        if (this.faults.has("owner-no-sign")) return ok("Not approved.");
        if (this.faults.has("signer-lag")) this.lagUntil = this.clock + 6000;
        else this.consumeApproval();
        return ok("Approval accepted by the payer signer.");
      case "ledger:check":
        return ok("record Settled\nrecord Refused\nrecord Refused\n");
      case "anchor:recover":
        return exit(0, '{"status":"dry-run","plan":{"recordId":"0x01"}}');
      case "tsx":
        if (pn[2] === "scripts/mainnet-budget.ts") return this.budget(a("--out"));
        return exit(127);
      case "deploy:check":
        return ok(
          `${JSON.stringify({ writePerformed: false, chainId: 177, deployer: FIXED.deployer, nonce: this.nonces.get(FIXED.deployer.toLowerCase()) ?? 0 }, null, 2)}\n${[
            ["deployer", FIXED.deployer],
            ["instHangang", FIXED.instHangang],
            ["instHarbour", FIXED.instHarbour],
            ["regulator", FIXED.regulator],
          ]
            .map(([role, address]) => JSON.stringify({ role, address, balanceNative: "1" }))
            .join("\n")}`,
        );
      case "deploy:mainnet":
        return this.deploy(o);
      case "fund:distribute": {
        // fund-partial-once: the first transfer lands, then fund:distribute stops (RPC error).
        const partial = this.once("fund-partial-once");
        for (const pair of a("--amounts").split(",")) {
          const [role, amount] = pair.split("=");
          const addr = { instHangang: FIXED.instHangang, instHarbour: FIXED.instHarbour, regulator: FIXED.regulator }[
            role as "instHangang"
          ];
          const wei = BigInt(Math.round(Number(amount) * 1e6)) * 10n ** 12n;
          this.balances.set(addr.toLowerCase(), wei);
          this.debit(wei);
          if (partial) return exit(1, "fund:distribute: RPC error after the first transfer");
        }
        return ok("✓ funded");
      }
      case "seed":
        return o.env?.CONFIRM_MAINNET === "yes"
          ? ok(`✓ seeded hsk-mainnet: 2 transaction(s)\n  ${hex(this.counter++)}\n  ${hex(this.counter++)}`)
          : exit(1, "Refusing to write to HSK mainnet");
      case "evidence:ingest":
        return this.faults.has("evidence-refused")
          ? exit(1, "evidence:ingest: refused, 1 violation(s)")
          : ok("evidence:ingest: would update 3 entries");
      case "release:export":
        mkdirSync(a("--out"), { recursive: true });
        return ok("RESULT: PASS (no findings, no broken links) tree digest sha256:abc");
      default:
        return exit(127, `sim: unknown pnpm script ${script}`);
    }
  }

  private debit(wei: bigint) {
    const k = FIXED.deployer.toLowerCase();
    this.balances.set(k, (this.balances.get(k) ?? 0n) - wei);
  }

  private tmux(args: string[]): RunResult {
    if (args[0] === "has-session") return { code: this.up.size ? 0 : 1, out: "", timedOut: false };
    if (args[0] === "kill-session") {
      this.up.clear();
      return { code: 0, out: "", timedOut: false };
    }
    if (args[0] === "kill-window") {
      this.up.delete(args[2]?.split(":")[1] ?? "");
      return { code: 0, out: "", timedOut: false };
    }
    const name = args[args.indexOf("-n") + 1] ?? "";
    const command = args[args.length - 1] ?? "";
    if (/CONFIRM_MAINNET=yes/.test(command) !== this.mainnetServices && this.up.size === 0)
      this.mainnetServices = /CONFIRM_MAINNET=yes/.test(command);
    if (!(this.faults.has("services-oom") && name === "coordinator")) this.up.add(name);
    else
      writeFileSync(join(this.p.profiles("testnet"), "coordinator.log"), "FATAL ERROR: Reached heap limit\nKilled\n");
    return { code: 0, out: "", timedOut: false };
  }
  private mainnetServices = false;

  private git(args: string[], o: RunOptions): RunResult {
    const ok = (out = ""): RunResult => ({ code: 0, out, timedOut: false });
    const cIdx = args.indexOf("-C");
    const dir = cIdx >= 0 ? args[cIdx + 1] : o.cwd;
    const rest = cIdx >= 0 ? args.slice(cIdx + 2) : args;
    if (rest[0] === "rev-parse")
      return ok(
        dir === this.p.original
          ? "23a086fedc4c5e69d26788d227d5f0c60e4bd00d\n"
          : `${this.faults.has("release-mismatch") && dir === this.p.release ? "2".repeat(40) : SHA}\n`,
      );
    if (rest[0] === "status")
      return ok(this.faults.has("dirty") && dir === this.p.release ? " M packages/hsp/src/client.ts\n" : "");
    if (rest[0] === "clone") {
      mkdirSync(rest[rest.length - 1] as string, { recursive: true });
      return ok();
    }
    if (rest[0] === "push" && this.faults.has("publish-auth"))
      return {
        code: 128,
        out: `fatal: Authentication failed for 'https://user:${FAKE_GIT_TOKEN}@${"github"}.com/x/y'`,
        timedOut: false,
      };
    if (rest[0] === "remote") return ok("https://github.com/agdanish/travelpass.git\n");
    return ok();
  }

  private verify(file: string, live: boolean): RunResult {
    const name = file.split("/").pop() ?? "";
    const checks = (n: number, failing = 0) =>
      Array.from({ length: n }, (_, i) => ({ id: `check-${i}`, ok: i >= failing }));
    if (name === "s1.json" || name === "r7-bundle.json")
      return { code: 2, out: JSON.stringify({ assurance: "partial", checks: checks(21) }, null, 2), timedOut: false };
    if (this.faults.has("rpc-disagreement"))
      return {
        code: 1,
        out: JSON.stringify(
          { assurance: "failed", checks: [...checks(29), { id: "settlement-receipt-corroboration", ok: false }] },
          null,
          2,
        ),
        timedOut: false,
      };
    if (this.faults.has("proof-partial"))
      return { code: 2, out: JSON.stringify({ assurance: "partial", checks: checks(30) }, null, 2), timedOut: false };
    void live;
    return { code: 0, out: JSON.stringify({ assurance: "full", checks: checks(30) }, null, 2), timedOut: false };
  }

  private rehearsal(args: string[]): RunResult {
    const mainnet = args.includes("hsk-mainnet");
    const fresh = args.includes("--fresh");
    const funded = this.balances.get(FIXED.regulator.toLowerCase()) ?? 0n;
    const ready = !mainnet || (!fresh && funded > 0n);
    const report = {
      ready,
      reasons: ready ? [] : ["INSUFFICIENT_FUNDS: regulator holds 0"],
      ledgerCountersignedSettlement: true,
      roles: [{ role: "deployer", ok: true, balanceHsk: "18.41" }],
    };
    return { code: ready ? 0 : 2, out: JSON.stringify(report, null, 2), timedOut: false };
  }

  private coordinatorApprove(start: string, args: string[] = []): RunResult {
    const net = this.mainnetServices ? 177 : 133;
    if (start) {
      const today = this.now().toISOString().slice(0, 10);
      const suffix = args.includes("--key-suffix") ? (args[args.indexOf("--key-suffix") + 1] ?? "") : "";
      const key = `${start}-${today}-${suffix}`;
      const existing = this.flows.find((f) => f.key === key && f.net === net);
      if (!existing) {
        const id = `0193${String(this.counter++).padStart(4, "0")}-0000-7000-8000-${String(this.counter).padStart(12, "0")}`;
        if (start === "PROCURE" && this.faults.has("model-fallback"))
          return {
            code: 1,
            out: "Coordinator approval failed: could not start PROCURE: model_not_used",
            timedOut: false,
          };
        const refuse = start !== "S1" && start !== "PROCURE";
        const reason =
          start === "S2"
            ? this.faults.has("s2-wrong-reason")
              ? "VELOCITY"
              : "DENYLIST_BENEFICIARY"
            : start === "S3"
              ? "PAYEE_MISMATCH"
              : null;
        // Emulates the owner not signing before the quote expires (the flow voids itself), or declining, on the FIRST flow only.
        const first = this.flows.filter((f) => f.scenario === start && f.net === net).length === 0;
        const expires = first && start === "S1" && this.faults.has("owner-wait-expires");
        const expiresSigned = first && start === "S1" && this.faults.has("owner-wait-expires-after-signature");
        const declines = first && start === "S1" && this.faults.has("owner-declines");
        const consentExpired = first && start === "S1" && this.faults.has("consent-expired");
        const consentMismatch = first && start === "S1" && this.faults.has("consent-mismatch");
        const unavailable = first && start === "S1" && this.faults.has("signer-unavailable");
        const createdMs = this.now().getTime();
        if (expiresSigned) {
          this.issued += 1; // a signature WAS issued before the flow ended
          this.liveAuthUntilS = Math.floor(createdMs / 1000) + 3600; // valid for an hour, like the real signer
        }
        const consentDead = consentExpired || consentMismatch;
        const dead = expires || expiresSigned || declines || consentDead || unavailable;
        this.flows.unshift({
          id,
          scenario: start,
          key,
          state: dead ? "VOIDED" : refuse ? "REFUSED" : "AWAITING_APPROVAL",
          reason: declines ? "USER_DECLINED" : dead ? "TRAVEL_RULE_INVALID" : reason,
          detail: declines
            ? "declined before signing"
            : unavailable
              ? "payer signer refused (UNAVAILABLE): payer signer unavailable; no signature issued"
              : consentDead
                ? "payer signer refused (CONSENT_INVALID): HANGANG-KR consent does not authorize this exact current payment"
                : dead
                  ? "payer signer refused (APPROVAL_TIMEOUT): owner approval at the payer signer was not received"
                  : undefined,
          createdAt: this.now().toISOString(),
          ...(unavailable ? { voidAt: new Date(createdMs).toISOString() } : {}),
          ...(consentDead
            ? {
                consentExpires: Math.floor(createdMs / 1000) + 600,
                voidAt: new Date(createdMs + (consentExpired ? 11 * 60_000 : 60_000)).toISOString(),
              }
            : {}),
          stage: dead || refuse ? 9 : 0,
          net,
          txs: dead || refuse ? [{ kind: dead ? "void" : "refuse", hash: hex(this.counter++), chainId: net }] : [],
        });
      }
      return { code: 0, out: "", timedOut: false };
    }
    for (const f of this.flows) {
      if (f.stage === 0) f.stage = 1;
      else if (f.stage === 2) {
        f.stage = 9;
        f.state = "DONE";
        f.txs = [
          { kind: "attest", hash: hex(this.counter++), chainId: f.net },
          { kind: "settlement", hash: hex(this.counter++), chainId: 11155111 },
          { kind: "settle", hash: hex(this.counter++), chainId: f.net },
        ];
      }
    }
    return { code: 0, out: "", timedOut: false };
  }

  private budget(out: string): RunResult {
    const lines = [
      { role: "deployer", operation: "deploy:Registry", gas: "3000000" },
      { role: "deployer", operation: "deploy:Ledger", gas: "3000000" },
      { role: "instHangang", operation: "initialization:registerInstitution", gas: "200000" },
      { role: "instHangang", operation: "mainnet-demonstration:attest", gas: "300000" },
      { role: "instHarbour", operation: "mainnet-demonstration:settle", gas: "200000" },
      { role: "instHangang", operation: "recipient-substitution-refusal:refuse", gas: "150000" },
    ].map((l) => ({
      ...l,
      source: "sim",
      additionalFees: { l1FeeWei: "1000000000000", operatorFeeWei: "0", blockNumber: "1" },
    }));
    writeFileSync(
      out,
      JSON.stringify({
        gasPriceWei: "500001000000",
        lines,
        representativeOracle: {
          complete: true,
          recommendedEstimateHsk: "6.015",
          fundingByRoleHsk: { deployer: "3.2", instHangang: "2.4", instHarbour: "0.3", regulator: "0.1" },
        },
      }),
    );
    return { code: 0, out: "{}", timedOut: false };
  }

  private deploy(o: RunOptions): RunResult {
    if (o.env?.CONFIRM_MAINNET !== "yes") return { code: 1, out: "Refusing to write to HSK mainnet", timedOut: false };
    const k = FIXED.deployer.toLowerCase();
    if (this.once("deploy-fail-nothing-sent")) return { code: 1, out: "RPC error before sending", timedOut: false };
    this.nonces.set(k, (this.nonces.get(k) ?? 0) + 2);
    this.debit(2_400_000_000_000_000_000n);
    if (this.once("deploy-crash-after-send")) return { code: null, out: "Killed", timedOut: false };
    const registry = "0x1111111111111111111111111111111111111111";
    const ledger = "0x2222222222222222222222222222222222222222";
    this.codes.set(registry, "0x60");
    this.codes.set(ledger, "0x60");
    const f = join(this.p.release, "deployments", "177.json");
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(
      f,
      JSON.stringify({
        chainId: 177,
        registry,
        ledger,
        mockUsdc: null,
        deployer: FIXED.deployer,
        regulator: FIXED.regulator,
        deployBlock: "1",
        gitCommit: "1111111",
        deployedAt: this.now().toISOString(),
        txs: { registry: hex(9001), ledger: hex(9002) },
      }),
    );
    return { code: 0, out: "✓ deployed", timedOut: false };
  }

  private lagUntil: number | null = null;
  private consumeApproval() {
    this.issued++;
    for (const f of this.flows) if (f.stage === 1) f.stage = 2;
  }
  async http(url: string): Promise<HttpResult> {
    if (this.lagUntil !== null && this.clock >= this.lagUntil) {
      this.lagUntil = null;
      this.consumeApproval();
    }
    const u = new URL(url);
    if (u.hostname === "github.com" || u.hostname.endsWith("github.io"))
      return { status: u.pathname.includes("/api/") ? 404 : 200, body: "" };
    const port = u.port;
    const role = { "4000": "coordinator", "4101": "hangang", "4102": "harbour", "4103": "signer", "4104": "vendor" }[
      port
    ];
    if (!role || !this.up.has(role)) return null;
    const path = u.pathname;
    if (path === "/health") {
      if (role === "coordinator")
        return {
          status: 200,
          body: { ok: true, mode: "live", hspMode: "mcp", approvalMode: "interactive", hsp: { ok: true } },
        };
      if (role === "signer")
        return {
          status: 200,
          body: {
            service: "payer-signer",
            payer: "0x9999999999999999999999999999999999999999",
            issuedSignatures: this.issued,
          },
        };
      if (role === "vendor") return { status: 200, body: { service: "vendor-signer", vendors: {} } };
      return {
        status: 200,
        body: {
          institution: role === "hangang" ? "HANGANG-KR" : "HARBOUR-HK",
          signer: role === "hangang" ? FIXED.instHangang : FIXED.instHarbour,
        },
      };
    }
    const net = this.mainnetServices ? 177 : 133;
    const flows = this.flows.filter((f) => f.net === net);
    if (role === "signer") {
      if (path === "/pending") {
        const nowS = Math.floor(this.now().getTime() / 1000);
        const live = flows
          .filter((f) => f.stage === 1)
          .map((f) => ({ recordId: f.id, validBefore: String(nowS + 600) }));
        // The real signer lists an expired request forever.
        const stale = this.staleSigning ? [{ recordId: "0xstale", validBefore: String(nowS - 600) }] : [];
        return { status: 200, body: [...stale, ...live] };
      }
      if (path === "/audit" && this.faults.has("authorization-live-unused")) {
        // no debit; the issued authorization is unused and becomes releasable only after its validBefore
        const nowS = Math.floor(this.now().getTime() / 1000);
        const outstanding = Array.from({ length: this.issued }, () => ({
          usedOnChain: false,
          releasable: nowS > this.liveAuthUntilS,
          validBefore: String(this.liveAuthUntilS),
        }));
        return { status: 200, body: { ok: true, matched: [], unexplained: [], outstanding } };
      }
      if (path === "/audit")
        return {
          status: 200,
          body: {
            ok: !this.faults.has("audit-unexplained"),
            // the chain shows no debit and every issued authorization expired unused
            matched: this.faults.has("authorization-expired-unused") ? [] : [{}],
            unexplained: this.faults.has("audit-unexplained") ? [{}] : [],
            outstanding: this.faults.has("authorization-expired-unused")
              ? Array.from({ length: this.issued }, () => ({ usedOnChain: false, releasable: true }))
              : [],
          },
        };
    }
    if (path === "/api/flows")
      return {
        status: 200,
        body: flows.map(({ id, scenario, state, reason, createdAt }) => ({ id, scenario, state, reason, createdAt })),
      };
    if (path === "/api/approvals")
      return {
        status: 200,
        body: flows
          .filter((f) => f.stage === 0 || f.stage === 2)
          .map((f) => ({ id: `ap-${f.id}-${f.stage}`, flowId: f.id })),
      };
    const m = /^\/api\/(flows|proof\/bundles)\/([^/]+)(\/provenance)?$/.exec(path);
    const flow = m ? flows.find((f) => f.id === m[2]) : undefined;
    if (!flow) return { status: 404, body: { error: "not found" } };
    if (m?.[3])
      return {
        status: 200,
        body: { kind: flow.scenario === "S2" ? "regulator-intervention" : "coordinator-cancellation", verified: true },
      };
    if (m?.[1] === "proof/bundles")
      return {
        status: 200,
        body: {
          v: 4,
          attestation: { recordId: hex(7777) },
          settlement: flow.txs.find((t) => t.kind === "settlement")
            ? { chainId: 11155111, txHash: flow.txs.find((t) => t.kind === "settlement")?.hash }
            : undefined,
          preparation: { tokenTotalRaw: "500000", eip712: { domain: { verifyingContract: FIXED.sepoliaUsdc } } },
        },
      };
    return {
      status: 200,
      body: {
        id: flow.id,
        scenario: flow.scenario,
        state: flow.state,
        reason: flow.reason,
        createdAt: flow.createdAt,
        events: flow.detail ? [{ detail: flow.detail, at: flow.voidAt ?? flow.createdAt }] : [],
        data: {
          txs: flow.txs,
          hsp: flow.state === "DONE" ? { status: "payment-safe" } : {},
          ...(flow.scenario === "PROCURE"
            ? {
                selected: { vendor: "kowloon", sku: "ev-battery-q4-2026", usd: "0.50" },
                autonomy: {
                  objective: {
                    text: "objective",
                    source: "llm",
                    fallbackUsed: false,
                    provider: "gemini",
                    requestedModel: "gemini-3.5-flash-lite",
                    responseModel: "gemini-3.5-flash-lite",
                    responseId: "sim-response-1",
                    rawSha256: "ab".repeat(32),
                    structured: { priority: "quality" },
                    weights: { price: 20, quality: 80 },
                    validation: { ok: true, checks: ["strict schema"] },
                  },
                  decision: { offerId: "kowloon:ev-battery-q4-2026" },
                  defaultWeightsPick: "kowloon:ev-battery-q4-2026",
                  evaluation: { candidates: [] },
                },
              }
            : {}),
          authorization: {
            consents: [
              { institutionId: "0x01", expiresAt: String(flow.consentExpires ?? 4_102_444_800) },
              { institutionId: "0x02", expiresAt: String(flow.consentExpires ?? 4_102_444_800) },
            ],
          },
        },
        hspCalls: flow.scenario === "S1" ? [{ tool: "x" }] : [],
      },
    };
  }
}

export const SIM = { SHA, OWNER_KEY, SIM_SECRET, LLM_KEY: "AIzaSimulatedKeyNeverReal0123456789abcdef" };
export const _unused = existsSync;
