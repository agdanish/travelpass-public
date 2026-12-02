import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { freemem, homedir, totalmem } from "node:os";
import { join } from "node:path";
import { assertSettlementChain, LedgerClient, publicClientFor, settlementClientSet } from "@travelpass/chain";
import {
  fromRoot,
  HSK_MAINNET_ID,
  HSK_TESTNET_ID,
  readDeployment,
  SEPOLIA_ID,
  settlementRpcUrls,
} from "@travelpass/config";
import { verifySettlement } from "@travelpass/hsp";
import type { Address } from "viem";
import { arg } from "./lib";

/**
 * Read-only OCI release preflight: `pnpm oci:preflight [--out report.json]`.
 * Reads no secret, signs nothing, sends no transaction. Consolidates the routine diagnostics an operator would
 * otherwise run by hand: toolchain and memory, checkout identity, public RPC reachability and chain identity,
 * the historical S1 settlement receipt (public parameters), and the testnet ledger capability.
 */
type Row = { check: string; status: "PASS" | "WARN" | "FAIL"; detail: string };
const rows: Row[] = [];
const add = (check: string, status: Row["status"], detail: string) => rows.push({ check, status, detail });
const sh = (cmd: string, args: string[]) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

async function main() {
  // Toolchain and memory.
  const node = process.versions.node;
  add("node >= 22.12", Number(node.split(".")[0]) >= 22 ? "PASS" : "FAIL", node);
  const pnpm = sh("pnpm", ["--version"]);
  add("pnpm 10.28.x", pnpm?.startsWith("10.28") ? "PASS" : pnpm ? "WARN" : "FAIL", pnpm ?? "not found");
  // Foundry is needed only for release:reproduce, contracts:test and the M0 budget (local anvil). Deploy, seed, the
  // services and the verifier use committed artifacts. Like anvilBin(), look in ~/.foundry/bin when PATH lacks it.
  const foundryDir = join(homedir(), ".foundry", "bin");
  const tool = (name: "forge" | "anvil") => {
    const onPath = sh(name, ["--version"]);
    if (onPath) return { version: onPath, onPath: true };
    const local = join(foundryDir, name);
    const version = existsSync(local) ? sh(local, ["--version"]) : null;
    return version ? { version, onPath: false } : null;
  };
  const forge = tool("forge");
  const anvil = process.env.ANVIL_BIN
    ? { version: sh(process.env.ANVIL_BIN, ["--version"]), onPath: true }
    : tool("anvil");
  const pathHint = `export PATH="$HOME/.foundry/bin:$PATH"`;
  const scope = "only for release:reproduce, contracts:test and M0; not for steps A-D or the E services";
  add(
    "Foundry 1.5.1 (forge)",
    forge?.version.includes("1.5.1") && forge.onPath ? "PASS" : "WARN",
    forge
      ? `${forge.version.split("\n")[0]}${forge.onPath ? "" : ` in ~/.foundry/bin, not on PATH (${pathHint})`}`
      : `not found; needed ${scope}`,
  );
  add(
    "anvil",
    anvil?.version ? "PASS" : "WARN",
    anvil?.version
      ? `${anvil.version.split("\n")[0]}${anvil.onPath ? "" : " (found in ~/.foundry/bin; the scripts use it there)"}`
      : `not found; needed ${scope}`,
  );
  const solc = join(homedir(), ".svm", "0.8.36", "solc-0.8.36");
  add(
    "solc 0.8.36 cached (offline forge)",
    existsSync(solc) ? "PASS" : "WARN",
    existsSync(solc) ? solc : "not cached; forge downloads it once when it first compiles",
  );
  const totalMiB = Math.round(totalmem() / 2 ** 20);
  const swapLine = existsSync("/proc/meminfo")
    ? readFileSync("/proc/meminfo", "utf8").match(/SwapTotal:\s+(\d+)/)
    : null;
  const swapMiB = swapLine ? Math.round(Number(swapLine[1]) / 1024) : 0;
  add(
    "memory (RAM + swap >= 3 GiB)",
    totalMiB + swapMiB >= 3_000 ? "PASS" : "WARN",
    `RAM ${totalMiB} MiB (free ${Math.round(freemem() / 2 ** 20)}), swap ${swapMiB} MiB`,
  );
  const heap = /--max-old-space-size=(\d+)/.exec(process.env.NODE_OPTIONS ?? "")?.[1];
  add(
    "NODE_OPTIONS heap limit on small VMs",
    totalMiB >= 4_000 || (heap && Number(heap) >= 1_536) ? "PASS" : "WARN",
    heap ? `--max-old-space-size=${heap}` : "unset (export NODE_OPTIONS=--max-old-space-size=2048 on < 4 GiB RAM)",
  );
  add(
    "RAYON_NUM_THREADS for forge on small VMs",
    totalMiB >= 4_000 || process.env.RAYON_NUM_THREADS === "1" ? "PASS" : "WARN",
    process.env.RAYON_NUM_THREADS ?? "unset (export RAYON_NUM_THREADS=1 on < 4 GiB RAM)",
  );

  // Checkout identity (never the preserved historical repository).
  const root = fromRoot();
  const head = sh("git", ["-C", root, "rev-parse", "HEAD"]);
  const branch = sh("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"]);
  const dirty = sh("git", ["-C", root, "status", "--porcelain"]);
  add("checkout", head ? "PASS" : "FAIL", `${root} · ${branch} · ${head ?? "no git"}`);
  add(
    "working tree clean",
    dirty === "" ? "PASS" : "WARN",
    dirty ? `${dirty.split("\n").length} changed path(s)` : "clean",
  );
  add(
    "not the preserved historical checkout",
    head?.startsWith("23a086f") ? "FAIL" : "PASS",
    head?.startsWith("23a086f") ? "this is the 23a086f checkout; use the separate release checkout" : "ok",
  );
  add(
    "node_modules installed",
    existsSync(join(root, "node_modules", ".pnpm")) ? "PASS" : "FAIL",
    "pnpm install --frozen-lockfile",
  );
  // Owner profile for steps D-F: existence, permissions and git-ignore only; the content is never read.
  const profile = join(root, ".env.local");
  if (existsSync(profile)) {
    const loose = process.platform !== "win32" && (statSync(profile).mode & 0o077) !== 0;
    const ignored = sh("git", ["-C", root, "check-ignore", "-q", ".env.local"]) !== null;
    add(
      "owner profile .env.local (steps D-F only)",
      loose || !ignored ? "FAIL" : "PASS",
      `${loose ? "mode is not 600 (chmod 600 .env.local)" : "mode 600"}; ${ignored ? "git-ignored" : "NOT git-ignored"}`,
    );
  } else add("owner profile .env.local (steps D-F only)", "PASS", "absent: fine for read-only steps A-C");

  // Public RPCs: chain identity.
  for (const [label, chainId] of [
    ["HSK testnet", HSK_TESTNET_ID],
    ["HSK mainnet", HSK_MAINNET_ID],
  ] as const) {
    try {
      const id = await publicClientFor(chainId).getChainId();
      add(`${label} RPC`, id === chainId ? "PASS" : "FAIL", `chain ${id}`);
    } catch {
      add(`${label} RPC`, "FAIL", "unreachable");
    }
  }
  const set = settlementClientSet(
    SEPOLIA_ID,
    settlementRpcUrls(SEPOLIA_ID, process.env.SETTLEMENT_RPC_URL, process.env.SETTLEMENT_RPC_FALLBACK_URLS),
  );
  try {
    const identity = await assertSettlementChain(set, SEPOLIA_ID);
    add(
      "Sepolia settlement RPCs (primary + fallbacks)",
      identity.unreachable.length ? "WARN" : "PASS",
      `${set.sources.length} configured; unreachable: ${identity.unreachable.join(", ") || "none"}`,
    );
  } catch (error) {
    add("Sepolia settlement RPCs (primary + fallbacks)", "FAIL", (error as Error).message);
  }

  // Historical S1 settlement receipt from its PUBLIC parameters (no bundle needed).
  try {
    const s1 = await verifySettlement({
      pub: set.pub,
      sources: set.sources,
      expectedChainId: SEPOLIA_ID,
      token: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
      payer: "0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5",
      payTo: "0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7",
      value: 500051n,
      nonce: "0xf20560a5ac72723ab99921103166d2b22fdc6ed17970b3794550cfa506027a92",
      txHash: "0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c",
    });
    add(
      "historical S1 settlement receipt (public data)",
      s1.ok ? "PASS" : "FAIL",
      `${s1.evidence}${s1.receiptSource ? ` via ${s1.receiptSource} (${s1.receiptBinding})` : ""}: ${s1.detail}`,
    );
  } catch (error) {
    add("historical S1 settlement receipt (public data)", "FAIL", `unavailable: ${(error as Error).name}`);
  }

  // Testnet ledger capability (the current node refuses a pre-T53 ledger).
  const d133 = readDeployment(HSK_TESTNET_ID);
  if (d133) {
    const caps = await new LedgerClient(publicClientFor(HSK_TESTNET_ID), d133.ledger as Address)
      .capabilities()
      .catch(() => null);
    add(
      "testnet ledger supports countersigned settlement",
      caps?.countersignedSettlement ? "PASS" : "WARN",
      caps?.countersignedSettlement
        ? d133.ledger
        : `${d133.ledger} predates T53: fresh owner-approved deployment required before the rehearsal`,
    );
  }

  const worst = rows.some((r) => r.status === "FAIL")
    ? "FAIL"
    : rows.some((r) => r.status === "WARN")
      ? "WARN"
      : "PASS";
  for (const r of rows) console.log(`${r.status.padEnd(4)}  ${r.check}: ${r.detail}`);
  console.log(`\nRESULT: ${worst} (read-only; no secret read, nothing signed or sent)`);
  const out = arg("out");
  if (out)
    (await import("node:fs")).writeFileSync(
      out,
      `${JSON.stringify({ at: new Date().toISOString(), result: worst, rows }, null, 2)}\n`,
    );
  process.exitCode = worst === "FAIL" ? 1 : 0;
}
void main();
