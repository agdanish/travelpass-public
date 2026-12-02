import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { parseEnv } from "node:util";
import { privateKeyToAccount } from "viem/accounts";
import { type Ctx, FIXED, type Net, type Outcome, type StageDef, tail } from "./context";
import { ensureServices, health, oomSuspected, roleLogTails, SERVICE_PATTERN, stopServices } from "./services";
import { atomicWrite } from "./state";
import { firstJson, sha256, sha256File } from "./util";

const fail = (
  errorClass: Extract<Outcome, { status: "failed" }>["errorClass"],
  message: string,
  next: string,
  extra: Partial<Extract<Outcome, { status: "failed" }>> = {},
): Outcome => ({ status: "failed", errorClass, message, next, ...extra });

const transientText =
  /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|429|502|503|504|timeout|receipt-unavailable|unavailable/i;

/** Lines of the release checkout's `git status --porcelain` that are not expected controller outputs. */
export async function dirtyLines(ctx: Ctx) {
  const r = await ctx.sh("git", ["status", "--porcelain"]);
  const allowed = [
    /^\?\? deployments\/177\.json$/,
    /^\?\? deployments\/history\/177-.*\.json$/,
    /^ M deployments\/177\.json$/,
  ];
  return r.out
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l && !allowed.some((a) => a.test(l)));
}

export const machine: StageDef = {
  id: "machine",
  title: "Inspect the machine (architecture, memory, swap, disk, toolchain, directories)",
  phase: "prepare",
  runbook: "C",
  kind: "auto",
  readOnly: true,
  requires: [],
  plan: "read /proc/meminfo, statfs, node/pnpm/forge versions, the expected directories",
  async run(ctx) {
    const r = ctx.host.resources();
    const arch = (await ctx.sh("uname", ["-m"])).out.trim();
    const node = (await ctx.sh("node", ["-v"])).out.trim();
    const pnpm = (await ctx.sh("pnpm", ["--version"])).out.trim();
    const forge = (await ctx.sh(join(ctx.p.home, ".foundry", "bin", "forge"), ["--version"])).out.split("\n")[0] ?? "";
    const dirs = Object.fromEntries(
      ["travelpass", "travelpass-release", "tp-profiles", "tp-verify-work"].map((d) => [
        d,
        existsSync(join(ctx.p.home, d)),
      ]),
    );
    const outputs = { arch, node, pnpm, forge: forge || "not found", ...r, dirs };
    const problems: string[] = [];
    if (arch !== "x86_64") problems.push(`architecture ${arch} (x86_64 expected)`);
    if (Number(node.replace(/^v/, "").split(".")[0]) < 22) problems.push(`node ${node} (>= 22 required)`);
    if (!dirs.travelpass) problems.push("~/travelpass (original checkout) missing");
    if (r.diskFreeMiB < 1500) problems.push(`only ${r.diskFreeMiB} MiB disk free (1500 required)`);
    if (problems.length) return fail("resource", problems.join("; "), "fix the named item on the VM, then resume");
    if (r.swapTotalMiB < 2500) {
      // Re-enabling the configured swap is safe and reversible; it is the documented recovery (step C).
      ctx.log(`swap is ${r.swapTotalMiB} MiB; trying 'sudo -n swapon -a'`);
      await ctx.sh("sudo", ["-n", "swapon", "-a"]);
      const again = ctx.host.resources();
      if (again.swapTotalMiB < 2500)
        return fail(
          "resource",
          `swap ${again.swapTotalMiB} MiB (2500 required for the five services)`,
          "re-enable the 28 Nov swap file: sudo swapon /swapfile (or the file listed in /etc/fstab), then resume",
        );
      outputs.swapTotalMiB = again.swapTotalMiB;
    }
    return { status: "done", outputs };
  },
};

export const release: StageDef = {
  id: "release",
  title: "Verify the release checkout is the pinned, clean commit and the original checkout is untouched",
  phase: "prepare",
  runbook: "B",
  kind: "auto",
  readOnly: true,
  requires: ["machine"],
  plan: "git rev-parse HEAD; git status --porcelain (release and ~/travelpass); credential source present (mode 600)",
  async run(ctx) {
    const head = (await ctx.sh("git", ["rev-parse", "HEAD"])).out.trim();
    if (head !== ctx.state.releaseSha)
      return fail(
        "release-mismatch",
        `release checkout is at ${head.slice(0, 12)}, the controller was pinned to ${ctx.state.releaseSha.slice(0, 12)}`,
        "re-run the bootstrap with the SHA from the agent's message; never reset by hand",
      );
    const dirty = await dirtyLines(ctx);
    if (dirty.length)
      return fail(
        "dirty-checkout",
        `release checkout has ${dirty.length} unexpected change(s): ${dirty.slice(0, 5).join(", ")}`,
        "do not reset; the bootstrap uses a fresh clone in ~/travelpass-release-next when the old checkout is dirty",
      );
    const originalHead = (await ctx.sh("git", ["-C", ctx.p.original, "rev-parse", "HEAD"])).out.trim();
    const originalStatus = sha256((await ctx.sh("git", ["-C", ctx.p.original, "status", "--porcelain"])).out);
    const first = ctx.stage("release")?.outputs.originalStatusHash;
    if (!originalHead.startsWith(FIXED.originalHead))
      ctx.log(`note: ~/travelpass is at ${originalHead.slice(0, 7)}, the handover recorded ${FIXED.originalHead}`);
    if (typeof first === "string" && first !== originalStatus)
      ctx.log(
        "note: the original checkout's working tree changed since the first run (the controller never writes it)",
      );
    if (!existsSync(ctx.p.originalEnv))
      return fail(
        "missing-credential",
        "~/travelpass/.env.local (credential source) is missing",
        "restore it from your own backup; the controller never recreates keys",
      );
    if (statSync(ctx.p.originalEnv).mode & 0o077)
      return fail(
        "config",
        "~/travelpass/.env.local is readable by other users",
        "run: chmod 600 ~/travelpass/.env.local, then resume",
      );
    // A copy of the original profile in the release checkout would be loaded by every script there during the testnet
    // phase. If it is byte-identical to the original it is moved (never deleted) to the held directory and restored for
    // the mainnet scripts. A different file is left alone and reported.
    let releaseEnv = "absent";
    if (existsSync(ctx.p.releaseEnv)) {
      if (sha256File(ctx.p.releaseEnv) === sha256File(ctx.p.originalEnv)) {
        mkdirSync(ctx.p.heldDir, { recursive: true, mode: 0o700 });
        renameSync(ctx.p.releaseEnv, join(ctx.p.heldDir, "release.env.local"));
        releaseEnv = "identical copy moved to ~/tp-deploy/held (restored for mainnet K)";
      } else if (ctx.stage("mainnet-env")?.status !== "done")
        return fail(
          "config",
          "~/travelpass-release/.env.local exists and differs from ~/travelpass/.env.local",
          "move it aside yourself (mv ~/travelpass-release/.env.local ~/tp-deploy/held/) after checking it, then resume",
        );
      else releaseEnv = "mainnet copy present (expected after K)";
    }
    return {
      status: "done",
      outputs: {
        head,
        originalHead: originalHead.slice(0, 12),
        originalStatusHash: first ?? originalStatus,
        releaseEnv,
      },
    };
  },
};

export const quiesce: StageDef = {
  id: "quiesce",
  title: "Quiesce the 28 Nov services (only when no payment or approval is pending)",
  phase: "prepare",
  runbook: "A",
  kind: "auto",
  requires: ["release"],
  plan: "find running *-serve.ts processes; check pending approvals and open flows; tmux kill-session -t tp",
  async run(ctx) {
    const running = ctx.host.processes(SERVICE_PATTERN);
    if (!running.length) return { status: "done", outputs: { stopped: 0, note: "no services running" } };
    // Services from this controller's own testnet phase are not quiesced here.
    if (ctx.stage("services-testnet")?.status === "done") return { status: "skipped", note: "controller services" };
    const reason = await stopServices(ctx, null);
    if (reason) return { status: "awaiting-owner", message: `old services are running and ${reason}`, next: reason };
    return { status: "done", outputs: { stopped: running.length } };
  },
};

export const install: StageDef = {
  id: "install",
  title: "Install dependencies from the frozen lockfile",
  phase: "prepare",
  runbook: "C",
  kind: "auto",
  heavy: true,
  retries: 2,
  requires: ["quiesce"],
  plan: "pnpm install --frozen-lockfile (skipped when the lockfile and release are unchanged)",
  async run(ctx) {
    const lock = sha256File(join(ctx.p.release, "pnpm-lock.yaml"));
    const marker = join(ctx.p.release, "node_modules", ".modules.yaml");
    const prev = ctx.out as { lock?: string; sha?: string };
    if (prev.lock === lock && prev.sha === ctx.state.releaseSha && existsSync(marker))
      return { status: "done", outputs: prev, note: "unchanged" };
    const r = await ctx.host.run("pnpm", ["install", "--frozen-lockfile", "--config.confirmModulesPurge=false"], {
      cwd: ctx.p.release,
      timeoutMs: 25 * 60_000,
      log: "install.log",
    });
    if (r.code !== 0)
      return fail(
        transientText.test(r.out) ? "transient-network" : "config",
        `pnpm install exited ${r.code}${r.timedOut ? " (timeout)" : ""}`,
        "check the log tail; a registry error is retried automatically",
        { transient: transientText.test(r.out), logTail: tail(r.out), exitCode: r.code },
      );
    return { status: "done", outputs: { lock, sha: ctx.state.releaseSha } };
  },
};

export const preflight: StageDef = {
  id: "preflight",
  title: "OCI release preflight (read-only: toolchain, RPCs, historical receipt, ledger capability)",
  phase: "prepare",
  runbook: "C",
  kind: "auto",
  readOnly: true,
  retries: 2,
  requires: ["install"],
  plan: "pnpm oci:preflight --out ~/tp-verify-work/oci-preflight-1130.json",
  async run(ctx) {
    mkdirSync(ctx.p.work, { recursive: true });
    const out = join(ctx.p.work, "oci-preflight-1130.json");
    const r = await ctx.pnpm(["oci:preflight", "--out", out], { timeoutMs: 6 * 60_000 });
    const result = /RESULT:\s*(PASS|WARN|FAIL)/.exec(r.out)?.[1] ?? null;
    if (r.code !== 0)
      return fail(
        transientText.test(r.out) ? "transient-network" : "config",
        `oci:preflight exited ${r.code} (${result ?? "no result"})`,
        "read the FAIL rows in the log tail",
        { transient: transientText.test(r.out), logTail: tail(r.out), exitCode: r.code },
      );
    return { status: "done", outputs: { result }, evidence: [out] };
  },
};

const ARCHIVE_ROLES = ["HANGANG-KR", "HARBOUR-HK", "PAYER-SIGNER", "VENDOR-SIGNER", "coordinator"];

export const archive: StageDef = {
  id: "archive",
  title: "Archive the 28 Nov databases (consistent backup + raw copy with WAL) and check the historical bundles",
  phase: "prepare",
  runbook: "A",
  kind: "auto",
  requires: ["preflight"],
  plan: "pnpm ops:backup backup/verify for every ~/tp-profiles/*/*.db into ~/tp-archive-1128; raw cp -a of db/-wal/-shm; sha256 of s1.json and r7-bundle.json",
  async run(ctx) {
    if (ctx.host.processes(SERVICE_PATTERN).length && ctx.stage("services-testnet")?.status !== "done")
      return fail("config", "services are running; databases cannot be archived consistently", "resume after quiesce");
    for (const [file, known] of [
      [ctx.p.s1Historical, FIXED.s1BundleSha256],
      [ctx.p.r7Historical, FIXED.r7BundleSha256],
    ] as const)
      if (!existsSync(file))
        return fail(
          "missing-evidence",
          `historical bundle ${basename(file)} is missing from ~/tp-verify-work`,
          "STOP: do not regenerate anything. Restore it from ~/travelpass-s1-evidence-* or tell the agent",
        );
      else if (sha256File(file) !== known) ctx.log(`note: ${basename(file)} SHA-256 differs from the handover record`);
    const bundles = {
      s1: sha256File(ctx.p.s1Historical),
      r7: sha256File(ctx.p.r7Historical),
      s1MatchesHandover: sha256File(ctx.p.s1Historical) === FIXED.s1BundleSha256,
      r7MatchesHandover: sha256File(ctx.p.r7Historical) === FIXED.r7BundleSha256,
    };
    mkdirSync(join(ctx.p.archive, "raw"), { recursive: true, mode: 0o700 });
    mkdirSync(join(ctx.p.archive, "bundles"), { recursive: true, mode: 0o700 });
    for (const f of [ctx.p.s1Historical, ctx.p.r7Historical]) {
      const dest = join(ctx.p.archive, "bundles", basename(f));
      if (!existsSync(dest)) copyFileSync(f, dest);
    }
    const archived: Record<string, unknown>[] = [];
    if (!existsSync(ctx.p.oldProfiles))
      return { status: "done", outputs: { bundles, archived, note: "no ~/tp-profiles" } };
    for (const role of ARCHIVE_ROLES) {
      const dir = join(ctx.p.oldProfiles, role);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir).filter((n) => n.endsWith(".db"))) {
        const db = join(dir, name);
        const target = join(ctx.p.archive, `${role}-${name}`);
        for (const suffix of ["", "-wal", "-shm"]) {
          const src = `${db}${suffix}`;
          const dst = join(ctx.p.archive, "raw", `${role}-${name}${suffix}`);
          if (existsSync(src) && !existsSync(dst)) copyFileSync(src, dst);
        }
        if (!existsSync(target)) {
          const b = await ctx.pnpm(["ops:backup", "backup", "--db", db, "--out", target]);
          if (b.code !== 0)
            return fail(
              "backup-failed",
              `backup of ${role}/${name} failed`,
              "the source databases are untouched; send the diagnostics to the agent",
              {
                logTail: tail(b.out),
              },
            );
        }
        const v = await ctx.pnpm(["ops:backup", "verify", "--backup", target]);
        if (v.code !== 0)
          return fail(
            "backup-failed",
            `backup of ${role}/${name} does not verify`,
            "keep both files; send the diagnostics to the agent",
            {
              logTail: tail(v.out),
            },
          );
        archived.push({ role, name, sha256: sha256File(target), verify: firstJson(v.out)?.ok === true });
      }
    }
    return { status: "done", outputs: { bundles, archived }, evidence: [ctx.p.s1Historical, ctx.p.r7Historical] };
  },
};

export const historicalVerify: StageDef = {
  id: "historical-verify",
  title: "Verify the historical S1 and 28 Nov bundles (read-only; partial assurance is expected)",
  phase: "prepare",
  runbook: "H",
  kind: "auto",
  readOnly: true,
  retries: 3,
  requires: ["archive"],
  plan: "LEDGER_NETWORK=hsk-testnet pnpm proof:verify --file s1.json / r7-bundle.json --principal-signer <principal>",
  async run(ctx) {
    const results: Record<string, unknown> = {};
    for (const [name, file] of [
      ["s1", ctx.p.s1Historical],
      ["r7", ctx.p.r7Historical],
    ] as const) {
      const r = await ctx.pnpm(["proof:verify", "--file", file, "--principal-signer", FIXED.principal], {
        env: { LEDGER_NETWORK: "hsk-testnet" },
      });
      const report = firstJson(r.out) as { assurance?: string; checks?: { ok: boolean }[] } | null;
      const summary = {
        exit: r.code,
        assurance: report?.assurance ?? null,
        passed: report?.checks?.filter((c) => c.ok).length ?? 0,
        total: report?.checks?.length ?? 0,
      };
      results[name] = summary;
      if (r.code === 1 || r.code === null)
        return fail(
          transientText.test(r.out) ? "transient-network" : "integrity",
          `${name} bundle verification failed (exit ${r.code}, ${summary.passed}/${summary.total})`,
          "keep the output and do not alter the bundle; receipt-unavailable is retried automatically",
          { transient: transientText.test(r.out), logTail: tail(r.out), outputs: results },
        );
    }
    return { status: "done", outputs: results };
  },
};

/** Step D's derivation of a network source profile from the original, done in memory; the original is only read. */
export function deriveSource(original: string, net: Net, merchant: string | null) {
  const ledger = net === "testnet" ? "hsk-testnet" : "hsk-mainnet";
  const lines = original
    .split("\n")
    .filter((l) => !/^(LEDGER_RPC_URL|SETTLEMENT_RPC_URL|SETTLEMENT_RPC_FALLBACK_URLS)=/.test(l))
    .map((l) => l.replace(/^LEDGER_NETWORK=.*/, `LEDGER_NETWORK=${ledger}`).replace(/^HSP_MODE=.*/, "HSP_MODE=mcp"));
  if (!lines.some((l) => l.startsWith("LEDGER_NETWORK="))) lines.push(`LEDGER_NETWORK=${ledger}`);
  if (!lines.some((l) => l.startsWith("HSP_MODE="))) lines.push("HSP_MODE=mcp");
  if (merchant && !lines.some((l) => /^HSP_MERCHANT_NAME=../.test(l)))
    lines.push(`HSP_MERCHANT_NAME=${JSON.stringify(merchant)}`);
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

export const sourceProfile = (net: Net): StageDef => ({
  id: `source-${net}`,
  title: `Derive the ${net} source profile from the original (offline, original untouched)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "D" : "L",
  kind: "auto",
  requires: net === "testnet" ? ["historical-verify"] : ["mainnet-ready"],
  plan: `copy ~/travelpass/.env.local into ~/tp-source-1130/${net}/.env.local (mode 600) with LEDGER_NETWORK, HSP_MODE=mcp and no RPC overrides`,
  async run(ctx) {
    const merchantFile = join(ctx.p.home, "tp-source-1130", "merchant-name.txt");
    const merchant = existsSync(merchantFile) ? readFileSync(merchantFile, "utf8").trim() || null : null;
    const content = deriveSource(readFileSync(ctx.p.originalEnv, "utf8"), net, merchant);
    const env = parseEnv(content);
    if (!env.HSP_MERCHANT_NAME || env.HSP_MERCHANT_NAME.length < 2)
      return {
        status: "awaiting-owner",
        message: "HSP_MERCHANT_NAME is not set in the original profile",
        next: "write your exact DoraHacks team name into ~/tp-source-1130/merchant-name.txt (one line); the controller resumes by itself",
      };
    if (env.APPROVAL_MODE !== "interactive")
      return fail(
        "config",
        `APPROVAL_MODE is ${env.APPROVAL_MODE ?? "unset"} (interactive required)`,
        "the live coordinator requires interactive approvals; fix the original profile",
      );
    const file = ctx.p.source(net);
    mkdirSync(join(ctx.p.home, "tp-source-1130", net), { recursive: true, mode: 0o700 });
    if (!existsSync(file) || readFileSync(file, "utf8") !== content) atomicWrite(file, content, 0o600);
    return {
      status: "done",
      outputs: {
        LEDGER_NETWORK: env.LEDGER_NETWORK,
        HSP_MODE: env.HSP_MODE,
        APPROVAL_MODE: env.APPROVAL_MODE,
        SETTLEMENT_CHAIN_ID: env.SETTLEMENT_CHAIN_ID ?? "11155111 (default)",
        merchantNameSet: true,
      },
    };
  },
});

export const ownerKey: StageDef = {
  id: "owner-key",
  title: "Create the owner approval key (once; never overwritten)",
  phase: "testnet",
  runbook: "D",
  kind: "auto",
  requires: ["source-testnet"],
  plan: "pnpm signer:approver-key --out ~/tp-owner-1130/.env.local (only when absent); record the public address",
  async run(ctx) {
    mkdirSync(ctx.p.ownerDir, { recursive: true, mode: 0o700 });
    if (!existsSync(ctx.p.ownerEnv)) {
      const r = await ctx.pnpm(["signer:approver-key", "--out", ctx.p.ownerEnv]);
      if (r.code !== 0)
        return fail("config", "owner approval key generation failed", "send the diagnostics to the agent", {
          logTail: tail(r.out),
        });
      atomicWrite(
        ctx.p.ownerAddress,
        r.out
          .trim()
          .split("\n")
          .find((l) => /0x[0-9a-fA-F]{40}/.test(l)) ?? r.out,
        0o600,
      );
    }
    // Derive the address from the key locally (the key is never printed or stored elsewhere).
    const key = parseEnv(readFileSync(ctx.p.ownerEnv, "utf8")).OWNER_APPROVER_KEY;
    if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key))
      return fail(
        "missing-credential",
        "owner approval key file has no valid key",
        "do not overwrite it; tell the agent",
      );
    const owner = privateKeyToAccount(key as `0x${string}`).address;
    if (!existsSync(ctx.p.ownerAddress))
      atomicWrite(ctx.p.ownerAddress, `${JSON.stringify({ address: owner })}\n`, 0o600);
    return { status: "done", outputs: { ownerApprover: owner } };
  },
};

export const ownerAddress = (ctx: Ctx) => String(ctx.stage("owner-key")?.outputs.ownerApprover ?? "");

export const descriptor = (net: Net): StageDef => ({
  id: `descriptor-${net}`,
  title: `Public ${net} descriptor`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "D",
  kind: "auto",
  requires: [net === "testnet" ? "owner-key" : "source-mainnet"],
  plan: `pnpm isolated:descriptor --secrets <source> --settlement-chain 11155111 --out ${net === "testnet" ? "~/tp-world-1130.json" : "~/tp-world-177.json"} (only when absent)`,
  async run(ctx) {
    const world = ctx.p.world(net);
    const chain = net === "testnet" ? FIXED.testnetChainId : FIXED.mainnetChainId;
    if (!existsSync(world)) {
      const r = await ctx.pnpm([
        "isolated:descriptor",
        "--secrets",
        ctx.p.source(net),
        "--settlement-chain",
        "11155111",
        "--out",
        world,
      ]);
      if (r.code !== 0)
        return fail("config", "descriptor creation failed", "send the diagnostics to the agent", {
          logTail: tail(r.out),
        });
    }
    const d = ctx.readJson<{ deployment?: { chainId?: number; registry?: string; ledger?: string } }>(world);
    if (d?.deployment?.chainId !== chain)
      return fail(
        "config",
        `descriptor ${basename(world)} is for chain ${d?.deployment?.chainId}, expected ${chain}`,
        "move the file aside and resume (it is regenerated)",
      );
    return {
      status: "done",
      outputs: { chainId: chain, registry: d.deployment.registry, ledger: d.deployment.ledger },
      evidence: [world],
    };
  },
});

const PROFILE_DIRS = ["coordinator", "HANGANG-KR", "HARBOUR-HK", "PAYER-SIGNER", "VENDOR-SIGNER"];

export const profiles = (net: Net): StageDef => ({
  id: `profiles-${net}`,
  title: `Isolated ${net} role profiles (fresh directory, fresh databases)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "D/E",
  kind: "auto",
  requires: [`descriptor-${net}`],
  plan: `pnpm institution:profiles --secrets <source> --descriptor <world> --out ${net === "testnet" ? "~/tp-profiles-1130" : "~/tp-profiles-177"} --owner-approver <owner> --signer-max-raw 1100000 --signer-daily-raw 5000000 (only when absent)`,
  async run(ctx) {
    const dir = ctx.p.profiles(net);
    if (!existsSync(dir)) {
      const r = await ctx.pnpm([
        "institution:profiles",
        "--secrets",
        ctx.p.source(net),
        "--descriptor",
        ctx.p.world(net),
        "--out",
        dir,
        "--owner-approver",
        ownerAddress(ctx),
        "--signer-max-raw",
        FIXED.signerMaxRaw,
        "--signer-daily-raw",
        FIXED.signerDailyRaw,
        // Optional advisory model for the coordinator only (AI-driven procurement); never another role.
        ...(existsSync(join(ctx.p.home, "tp-source-1130", "llm.env"))
          ? ["--llm", join(ctx.p.home, "tp-source-1130", "llm.env")]
          : []),
      ]);
      if (r.code !== 0)
        return fail("config", "profile generation refused", "send the diagnostics to the agent", {
          logTail: tail(r.out),
        });
    }
    const missing = PROFILE_DIRS.filter((d) => !existsSync(join(dir, d, ".env.local")));
    if (missing.length)
      return {
        status: "awaiting-owner",
        message: `${dir} is incomplete (missing ${missing.join(", ")}); it is never deleted automatically`,
        next: `move it aside (mv ${dir} ${dir}-incomplete) and resume; the controller regenerates it`,
      };
    const coordinator = readFileSync(join(dir, "coordinator", ".env.local"), "utf8");
    if (/AGENT_PROCUREMENT_PK/.test(coordinator))
      return fail(
        "config",
        "the coordinator profile holds the procurement key (it must not)",
        "tell the agent; do not start services",
      );
    return { status: "done", outputs: { roles: PROFILE_DIRS } };
  },
});

export const configCheck = (net: Net): StageDef => ({
  id: `config-check-${net}`,
  title: `Validate every ${net} role configuration (permissions, schema, descriptor consistency)`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "E",
  kind: "auto",
  readOnly: true,
  requires: [`profiles-${net}`],
  plan: "pnpm ops:check for institution x2, signer, vendor, coordinator and owner",
  async run(ctx) {
    const s = ctx.p.profiles(net);
    const w = ctx.p.world(net);
    const roles: [string, string[]][] = [
      [
        "HANGANG-KR",
        ["--role", "institution", "--institution", "HANGANG-KR", "--secrets", `${s}/HANGANG-KR/.env.local`],
      ],
      [
        "HARBOUR-HK",
        ["--role", "institution", "--institution", "HARBOUR-HK", "--secrets", `${s}/HARBOUR-HK/.env.local`],
      ],
      ["signer", ["--role", "signer", "--secrets", `${s}/PAYER-SIGNER/.env.local`]],
      ["vendor", ["--role", "vendor", "--secrets", `${s}/VENDOR-SIGNER/.env.local`]],
      ["coordinator", ["--role", "coordinator", "--secrets", `${s}/coordinator/.env.local`]],
      ["owner", ["--role", "owner", "--secrets", ctx.p.ownerEnv]],
    ];
    const results: Record<string, number | null> = {};
    for (const [name, args] of roles) {
      const r = await ctx.pnpm(["ops:check", ...args, "--descriptor", w]);
      results[name] = r.code;
      if (r.code !== 0)
        return fail(
          "config",
          `ops:check ${name} failed`,
          "regenerate the profiles (move the directory aside) rather than editing them by hand",
          {
            logTail: tail(r.out),
            outputs: results,
          },
        );
    }
    return { status: "done", outputs: results };
  },
});

export const servicesStage = (net: Net): StageDef => ({
  id: `services-${net}`,
  title: `Start the five ${net} services in tmux session 'tp' and wait for readiness`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: net === "testnet" ? "F" : "M6",
  kind: net === "testnet" ? "auto" : "approval",
  requires: [net === "testnet" ? "config-check-testnet" : "config-check-mainnet"],
  retries: 1,
  plan: "node --import tsx scripts/{institution,signer,vendor,coordinator}-serve.ts in tmux windows (coordinator last); poll /health until ready (bounded)",
  ...(net === "mainnet"
    ? {
        async propose(ctx: Ctx) {
          return {
            stage: "services-mainnet",
            operation: "Start the five services against HSK mainnet (CONFIRM_MAINNET=yes in their environment)",
            network: "HSK mainnet",
            chainId: FIXED.mainnetChainId,
            walletRole: "institutions and coordinator (role wallets funded in M3)",
            wallet: null,
            target: `Registry ${String(ctx.stage("mainnet-deploy")?.outputs.registry ?? "?")} / Ledger ${String(ctx.stage("mainnet-deploy")?.outputs.ledger ?? "?")}`,
            amount: "none by itself",
            maxFeeHsk: null,
            details: [
              "The services can write to chain 177 only after your typed approvals of a flow (next stages)",
              "They listen on 127.0.0.1 only; nothing is exposed publicly",
            ],
            scope: "starting the mainnet services only",
            expected: "five components ready",
            bindings: { world: sha256File(ctx.p.world("mainnet")) ?? "missing" },
            releaseSha: ctx.state.releaseSha,
          };
        },
      }
    : {}),
  async run(ctx) {
    const r = ctx.host.resources();
    const others = ctx.host.processes(SERVICE_PATTERN).length;
    if (!others && r.memAvailableMiB + r.swapFreeMiB < 900)
      return fail(
        "resource",
        `only ${r.memAvailableMiB} MiB memory + ${r.swapFreeMiB} MiB swap free (900 needed)`,
        "stop other processes on the VM, then resume",
      );
    const res = await ensureServices(ctx, net);
    const tails = roleLogTails(ctx, net);
    if (!res.ok) {
      const oom = oomSuspected(tails);
      return fail(
        oom ? "memory-exhaustion" : "service-startup",
        `services not ready: ${Object.entries(res.health.rows)
          .filter(([, v]) => !v.ok)
          .map(([k]) => k)
          .join(", ")}`,
        oom
          ? "the VM ran out of memory; run ops:measure and send the diagnostics"
          : "a startup refusal names its cause in the role log; send the diagnostics to the agent",
        {
          transient: !oom,
          logTail: Object.entries(tails)
            .map(([k, v]) => `--- ${k}\n${v}`)
            .join("\n"),
          outputs: { health: res.health.rows },
        },
      );
    }
    const coordinatorLog = tails.coordinator ?? "";
    return {
      status: "done",
      outputs: {
        health: res.health.rows,
        restarted: res.restarted,
        coordinatorReadyLine: /Live coordinator ready/.test(coordinatorLog),
      },
    };
  },
});

export const measure = (label: "idle" | "s1" | "after", net: Net, requires: string[]): StageDef => ({
  id: `measure-${label}-${net}`,
  title: `Capacity snapshot '${label}' (${net})`,
  phase: net === "testnet" ? "testnet" : "mainnet",
  runbook: "G",
  kind: "auto",
  readOnly: true,
  optional: label !== "idle",
  requires,
  plan: `bash scripts/ops-measure.sh --label ${label} --out ~/tp-verify-work/measure-${label}${net === "mainnet" ? "-177" : ""}.json`,
  async run(ctx) {
    const out = join(ctx.p.work, `measure-${label}${net === "mainnet" ? "-177" : ""}.json`);
    type M = { verdict?: string; memAvailableMiB?: number; rolesRunning?: number; reasons?: string };
    // Right after the services start, the VM pages heavily for a few minutes. A FAIL whose only reason is sustained
    // swap-in is measured again (up to 5 times, 60 s apart); a missing role or a real memory shortage is never retried.
    let r = await ctx.sh("bash", ["scripts/ops-measure.sh", "--label", label, "--out", out], {
      timeoutMs: 120_000,
      log: `measure-${label}-${net}.log`,
    });
    let m = ctx.readJson<M>(out);
    for (
      let i = 0;
      i < 5 &&
      m?.verdict === "FAIL" &&
      /swap-in/.test(m.reasons ?? "") &&
      !/only \d+ of 5|MemAvailable/.test(m.reasons ?? "");
      i++
    ) {
      ctx.log(
        `startup paging still settling (${m.memAvailableMiB} MiB available); measuring again in 60 s (${i + 1}/5)`,
      );
      await ctx.host.sleep(60_000);
      r = await ctx.sh("bash", ["scripts/ops-measure.sh", "--label", label, "--out", out], {
        timeoutMs: 120_000,
        log: `measure-${label}-${net}.log`,
      });
      m = ctx.readJson<M>(out);
    }
    if (!m) return fail("unknown", "ops:measure produced no result", "see the log tail", { logTail: tail(r.out) });
    if (m.verdict === "FAIL")
      return fail(
        "memory-exhaustion",
        `capacity FAIL (${m.rolesRunning} roles, ${m.memAvailableMiB} MiB available)`,
        "do not start a payment; send the diagnostics to the agent",
        { outputs: m },
      );
    return {
      status: "done",
      outputs: m,
      evidence: [out],
      note: m.verdict === "WARN" ? "WARN: do not describe the VM as production-ready" : undefined,
    };
  },
});

export const PREPARE: StageDef[] = [machine, release, quiesce, install, preflight, archive, historicalVerify];
export const _testing = { health };
