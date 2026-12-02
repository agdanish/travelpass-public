import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { StringDecoder } from "node:string_decoder";
import { redact } from "./sanitize";

/**
 * Everything the controller does to the machine goes through a Host, so the whole stage sequence can run against a
 * simulated machine in tests (`sim-host.ts`) and against the OCI VM in production (`RealHost`).
 */
export type RunOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  /** Hands the terminal to the child (approval tools that read typed answers). Output is not captured. */
  interactive?: boolean;
  /** Log file name under the controller's log directory (sanitized output). */
  log?: string;
};
export type RunResult = { code: number | null; out: string; timedOut: boolean };
export type HttpResult = { status: number; body: unknown } | null;
export type Resources = {
  memTotalMiB: number;
  memAvailableMiB: number;
  swapTotalMiB: number;
  swapFreeMiB: number;
  diskFreeMiB: number;
};
export type Proc = { pid: number; cmd: string; rssMiB: number };

export interface ChainReader {
  balanceWei(chainId: number, address: string): Promise<bigint>;
  nonce(chainId: number, address: string): Promise<number>;
  code(chainId: number, address: string): Promise<string>;
  erc20Balance(chainId: number, token: string, holder: string): Promise<bigint>;
}

export interface Host {
  readonly home: string;
  readonly simulated: boolean;
  run(cmd: string, args: string[], o?: RunOptions): Promise<RunResult>;
  http(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<HttpResult>;
  chain: ChainReader;
  resources(): Resources;
  processes(pattern: RegExp): Proc[];
  kill(pid: number, signal?: NodeJS.Signals): void;
  /** Reads one typed line from the owner; null when there is no interactive terminal. */
  prompt(question: string): Promise<string | null>;
  /** Reads one line without echoing it (a credential typed by the owner); null without a terminal. */
  promptSecret(question: string): Promise<string | null>;
  /** Adds a secret value to the redaction set at runtime (for example a key the owner just typed). */
  addSecret(value: string): void;
  print(line: string): void;
  sleep(ms: number): Promise<void>;
  now(): Date;
  setSecrets(secrets: readonly string[]): void;
  /** Applies the sanitizer with the configured secret values. */
  redact(text: string): string;
}

/** Child environment: low-memory settings, Foundry on PATH, and never an inherited mainnet confirmation or token. */
export function childEnv(home: string, extra: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of Object.keys(env))
    if (/^(CONFIRM_MAINNET|APPROVER_TOKEN|.*_PK|.*PRIVATE_KEY|LLM_API_KEY|OWNER_APPROVER_KEY)$/.test(k)) delete env[k];
  env.NODE_OPTIONS = "--max-old-space-size=2048";
  env.RAYON_NUM_THREADS = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  env.PATH = `${join(home, ".foundry", "bin")}:${process.env.PATH ?? ""}`;
  return { ...env, ...extra };
}

export class RealHost implements Host {
  readonly simulated = false;
  private secrets: readonly string[] = [];
  /** Process groups of running non-interactive children, stopped on safe interruption (no orphans). */
  private readonly children = new Set<number>();

  stopChildren() {
    for (const pid of this.children) {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        // already exited
      }
    }
    this.children.clear();
  }
  constructor(
    readonly home: string = homedir(),
    private readonly logDir: string = join(home, "tp-deploy", "logs"),
    readonly chain: ChainReader = viemChainReader(),
  ) {}

  setSecrets(secrets: readonly string[]) {
    this.secrets = secrets;
  }

  redact(text: string) {
    return redact(text, this.secrets);
  }

  run(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
    const env = childEnv(this.home, o.env);
    return new Promise((resolve) => {
      const child = spawn(cmd, args, {
        cwd: o.cwd,
        env: env as NodeJS.ProcessEnv,
        stdio: o.interactive ? "inherit" : ["ignore", "pipe", "pipe"],
        detached: !o.interactive,
      });
      if (!o.interactive && child.pid) this.children.add(child.pid);
      let out = "";
      const take = (b: Buffer) => {
        out += b.toString("utf8");
        if (out.length > 4_000_000) out = out.slice(-2_000_000);
      };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      let timedOut = false;
      const timer = o.timeoutMs
        ? setTimeout(() => {
            timedOut = true;
            try {
              if (child.pid) process.kill(o.interactive ? child.pid : -child.pid, "SIGTERM");
            } catch {
              // already exited
            }
            setTimeout(() => {
              try {
                if (child.pid) process.kill(o.interactive ? child.pid : -child.pid, "SIGKILL");
              } catch {
                // already exited
              }
            }, 10_000).unref();
          }, o.timeoutMs)
        : null;
      const finish = (code: number | null) => {
        if (timer) clearTimeout(timer);
        if (child.pid) this.children.delete(child.pid);
        const clean = redact(out, this.secrets);
        if (o.log) {
          mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
          writeFileSync(join(this.logDir, o.log), clean, { mode: 0o600 });
        }
        resolve({ code, out: clean, timedOut });
      };
      child.on("error", () => finish(127));
      child.on("close", (code) => finish(code));
    });
  }

  async http(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000), redirect: "error" });
      const text = await r.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // not JSON
      }
      return { status: r.status, body };
    } catch {
      return null;
    }
  }

  resources(): Resources {
    const mem = readFileSync("/proc/meminfo", "utf8");
    const kib = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(mem)?.[1] ?? 0);
    const fs = statfsSync(this.home);
    return {
      memTotalMiB: Math.round(kib("MemTotal") / 1024),
      memAvailableMiB: Math.round(kib("MemAvailable") / 1024),
      swapTotalMiB: Math.round(kib("SwapTotal") / 1024),
      swapFreeMiB: Math.round(kib("SwapFree") / 1024),
      diskFreeMiB: Math.round((fs.bavail * fs.bsize) / 2 ** 20),
    };
  }

  /**
   * Service processes whose command line matches `pattern`. A tmux server or client keeps the command line that started
   * it (e.g. `tmux new-session ... scripts/institution-serve.ts`), so tmux processes are never reported, and neither are
   * this controller's own ancestors (its wrapper, tmux pane or shell): stopping services must never stop the controller.
   */
  processes(pattern: RegExp): Proc[] {
    const out: Proc[] = [];
    let entries: string[] = [];
    try {
      entries = readdirSync("/proc");
    } catch {
      return out;
    }
    const ancestors = ancestorPids();
    for (const e of entries) {
      if (!/^\d+$/.test(e) || ancestors.has(Number(e))) continue;
      try {
        const argv = readFileSync(`/proc/${e}/cmdline`, "utf8").split("\0").filter(Boolean);
        const cmd = argv.join(" ").trim();
        if (!cmd || !pattern.test(cmd)) continue;
        const comm = readFileSync(`/proc/${e}/comm`, "utf8").trim();
        if (isTmux(comm, argv[0] ?? "")) continue;
        const rss = Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${e}/status`, "utf8"))?.[1] ?? 0);
        out.push({ pid: Number(e), cmd: redact(cmd, this.secrets).slice(0, 200), rssMiB: Math.round(rss / 1024) });
      } catch {
        // process exited
      }
    }
    return out;
  }

  kill(pid: number, signal: NodeJS.Signals = "SIGTERM") {
    // Defence in depth: never signal a tmux process or one of this controller's ancestors.
    if (ancestorPids().has(pid)) return;
    try {
      const comm = readFileSync(`/proc/${pid}/comm`, "utf8").trim();
      const argv0 = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0] ?? "";
      if (isTmux(comm, argv0)) return;
    } catch {
      return; // already exited
    }
    try {
      process.kill(pid, signal);
    } catch {
      // already exited
    }
  }

  /** One typed line within `ms`, or null on timeout or without a terminal. */
  async waitLine(ms: number, question = ""): Promise<string | null> {
    if (!process.stdin.isTTY) {
      await this.sleep(ms);
      return null;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(question, { signal: AbortSignal.timeout(ms) });
    } catch {
      return null;
    } finally {
      rl.close();
    }
  }

  /**
   * Reads one line without echoing it. Raw-terminal reader (not readline: its output hook is not honoured on current
   * Node, and it erases a prompt written before it starts). Prints the prompt and `*` per typed character.
   *
   * Pasting is handled by an incremental parser whose state survives across data chunks: a browser terminal (xterm.js)
   * or tmux may deliver the bracketed-paste markers ESC[200~ ... ESC[201~, other CSI/SS3 sequences, CR/LF and a UTF-8
   * character split over several reads. Terminal sequences are never part of the input. A newline inside a paste is not
   * Enter; when a paste ends after one, the line is submitted. After Enter, input is drained briefly so a trailing LF
   * (CRLF pastes) cannot answer the next prompt. Gives up after `timeoutMs` (null); Ctrl-C skips; null without a terminal.
   * Only the length is ever reported by callers; the value is never logged.
   */
  async promptSecret(question: string, timeoutMs = 10 * 60_000): Promise<string | null> {
    const stdin = process.stdin;
    if (!stdin.isTTY || typeof stdin.setRawMode !== "function") return null;
    process.stdout.write(question);
    return new Promise<string | null>((resolve) => {
      const decoder = new StringDecoder("utf8");
      const MAX = 1000;
      let buf = "";
      let mode: "text" | "esc" | "csi" | "ss3" = "text";
      let csi = "";
      let pasting = false;
      let pasteNewline = false;
      let closing = false;
      const wasRaw = stdin.isRaw;
      let escTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (v: string | null) => {
        clearTimeout(timer);
        clearTimeout(escTimer);
        stdin.off("data", onData);
        try {
          stdin.setRawMode(wasRaw);
        } catch {
          // terminal gone
        }
        stdin.pause();
        process.stdout.write("\n");
        resolve(v);
      };
      const submit = (v: string | null) => {
        if (closing) return;
        closing = true;
        // Swallow whatever else the terminal sends for a moment (the LF of CRLF, the rest of a paste).
        setTimeout(() => finish(v), 150);
      };
      const feed = (text: string) => {
        for (const ch of text) {
          if (closing) return;
          if (mode === "esc") {
            mode = ch === "[" ? "csi" : ch === "O" ? "ss3" : "text";
            csi = "";
            continue;
          }
          if (mode === "ss3") {
            mode = "text";
            continue;
          }
          if (mode === "csi") {
            csi += ch;
            const c = ch.charCodeAt(0);
            if (c >= 0x40 && c <= 0x7e) {
              mode = "text";
              if (csi === "200~") pasting = true;
              else if (csi === "201~") {
                pasting = false;
                if (pasteNewline && buf) return submit(buf.trim());
              }
              csi = "";
            } else if (csi.length > 24) {
              mode = "text";
              csi = "";
            }
            continue;
          }
          if (ch === "\u001b") {
            mode = "esc";
            clearTimeout(escTimer);
            escTimer = setTimeout(() => {
              if (mode !== "text") mode = "text";
            }, 1500);
            continue;
          }
          if (ch === "\r" || ch === "\n") {
            if (pasting) {
              if (buf) pasteNewline = true;
              continue;
            }
            return submit(buf.trim());
          }
          if (ch === "\u0003") return submit(null);
          if (ch === "\u007f" || ch === "\b") {
            if (buf.length) {
              buf = buf.slice(0, -1);
              process.stdout.write("\b \b");
            }
            continue;
          }
          if (ch >= " " && buf.length < MAX) {
            buf += ch;
            process.stdout.write("*");
          }
        }
      };
      const onData = (chunk: Buffer) => feed(decoder.write(chunk));
      const timer = setTimeout(() => {
        process.stdout.write("\n(no input; skipping this optional step)");
        finish(null);
      }, timeoutMs);
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
    });
  }

  addSecret(value: string) {
    const v = value.trim().replace(/^0x/i, "").toLowerCase();
    if (v.length >= 12) this.secrets = [...this.secrets, v];
  }

  async prompt(question: string) {
    if (!process.stdin.isTTY) return null;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  }

  print(line: string) {
    console.log(redact(line, this.secrets));
  }

  sleep(ms: number) {
    return new Promise<void>((r) => setTimeout(r, ms));
  }

  now() {
    return new Date();
  }
}

/** Read-only chain access through the repository's pinned RPCs (viem public clients; no wallet is ever created). */
export function viemChainReader(): ChainReader {
  const clients = new Map<number, Promise<import("viem").PublicClient>>();
  const client = (chainId: number) => {
    let c = clients.get(chainId);
    if (!c) {
      c = (async () => {
        const { publicClientFor } = await import("@travelpass/chain");
        const { chainInfo } = await import("@travelpass/config");
        return publicClientFor(chainId, chainInfo(chainId).rpcUrl) as import("viem").PublicClient;
      })();
      clients.set(chainId, c);
    }
    return c;
  };
  return {
    balanceWei: async (chainId, address) =>
      (await client(chainId)).getBalance({ address: address as `0x${string}`, blockTag: "pending" }),
    nonce: async (chainId, address) =>
      (await client(chainId)).getTransactionCount({ address: address as `0x${string}`, blockTag: "pending" }),
    code: async (chainId, address) =>
      ((await client(chainId)).getCode({ address: address as `0x${string}` }) as Promise<string | undefined>).then(
        (c) => c ?? "0x",
      ),
    erc20Balance: async (chainId, token, holder) =>
      (await client(chainId)).readContract({
        address: token as `0x${string}`,
        abi: [
          {
            type: "function",
            name: "balanceOf",
            stateMutability: "view",
            inputs: [{ name: "a", type: "address" }],
            outputs: [{ type: "uint256" }],
          },
        ],
        functionName: "balanceOf",
        args: [holder as `0x${string}`],
      }) as Promise<bigint>,
  };
}

/** tmux server or client, whatever command line started it. */
export function isTmux(comm: string, argv0: string) {
  return /^tmux/.test(comm) || /(^|\/)tmux$/.test(argv0);
}

/** This process and every ancestor up to init (wrapper, shell, tmux pane process). */
export function ancestorPids(): Set<number> {
  const out = new Set<number>();
  let pid = process.pid;
  for (let i = 0; i < 64 && pid > 1 && !out.has(pid); i++) {
    out.add(pid);
    try {
      pid = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0);
    } catch {
      break;
    }
  }
  return out;
}
