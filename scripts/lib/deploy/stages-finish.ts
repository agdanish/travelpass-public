import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Ctx, FIXED, type Net, type Outcome, type StageDef, tail } from "./context";
import { SERVICE_PATTERN } from "./services";
import { ownerAddress } from "./stages-prepare";
import { atomicWrite } from "./state";
import { firstJson, sha256File } from "./util";

const fail = (
  errorClass: Extract<Outcome, { status: "failed" }>["errorClass"],
  message: string,
  next: string,
  extra: Record<string, unknown> = {},
): Outcome => ({ status: "failed", errorClass, message, next, ...extra });

export const independentVerify: StageDef = {
  id: "independent-verify",
  title: "N: verify the fresh bundles from a separate clean clone of the pinned commit",
  phase: "evidence",
  runbook: "N",
  kind: "auto",
  readOnly: true,
  heavy: true,
  retries: 2,
  requires: ["stop-mainnet"],
  plan: "git clone ~/travelpass-release ~/tp-independent-<sha8>; checkout the pinned SHA; pnpm install --frozen-lockfile; proof:verify both bundles",
  async run(ctx) {
    const dir = join(ctx.p.home, `tp-independent-${ctx.state.releaseSha.slice(0, 8)}`);
    if (!existsSync(dir)) {
      const c = await ctx.sh("git", ["clone", "--no-checkout", ctx.p.release, dir], { timeoutMs: 10 * 60_000 });
      if (c.code !== 0)
        return fail("transient-network", "clone failed", "retried", { transient: true, logTail: tail(c.out) });
    }
    const co = await ctx.sh("git", ["-C", dir, "checkout", "--detach", ctx.state.releaseSha]);
    const head = (await ctx.sh("git", ["-C", dir, "rev-parse", "HEAD"])).out.trim();
    if (co.code !== 0 || head !== ctx.state.releaseSha)
      return fail("release-mismatch", "independent clone is not at the pinned commit", "tell the agent");
    const i = await ctx.host.run("pnpm", ["install", "--frozen-lockfile", "--config.confirmModulesPurge=false"], {
      cwd: dir,
      timeoutMs: 25 * 60_000,
      log: "independent-install.log",
    });
    if (i.code !== 0)
      return fail("transient-network", "install in the independent clone failed", "retried", {
        transient: true,
        logTail: tail(i.out),
      });
    const results: Record<string, unknown> = {};
    for (const net of ["testnet", "mainnet"] as Net[]) {
      const file = String(ctx.stage(`proof-${net}`)?.outputs.file ?? ctx.p.bundle(net));
      const v = await ctx.host.run(
        "pnpm",
        [
          "-s",
          "proof:verify",
          "--file",
          file,
          "--principal-signer",
          FIXED.principal,
          "--owner-approver",
          ownerAddress(ctx),
        ],
        {
          cwd: dir,
          env: { LEDGER_NETWORK: net === "testnet" ? "hsk-testnet" : "hsk-mainnet" },
          timeoutMs: 10 * 60_000,
          log: `independent-verify-${net}.log`,
        },
      );
      const report = firstJson(v.out) as { assurance?: string; checks?: { ok: boolean }[] } | null;
      results[net] = {
        exit: v.code,
        assurance: report?.assurance ?? null,
        passed: report?.checks?.filter((c) => c.ok).length ?? 0,
        total: report?.checks?.length ?? 0,
        sha256: sha256File(file),
      };
      if (v.code !== 0)
        return fail(
          v.code === 2 ? "partial-assurance" : "integrity",
          `independent verification of the ${net} bundle exit ${v.code}`,
          "send the diagnostics to the agent",
          { outputs: results, transient: /unavailable/i.test(v.out) },
        );
    }
    return { status: "done", outputs: results };
  },
};

/** owner-run.json for `pnpm evidence:ingest`, built only from recorded stage outputs and the exported bundle. */
export function buildOwnerRun(ctx: Ctx, net: Net) {
  const s1 = ctx.stage(`s1-${net}`);
  const pr = ctx.stage(`proof-${net}`)?.outputs as
    | {
        file?: string;
        sha256?: string;
        version?: string;
        assurance?: string;
        checksPassed?: number;
        checksTotal?: number;
      }
    | undefined;
  const au = ctx.stage(`audit-${net}`)?.outputs as { matched?: number; unexplained?: number; ok?: boolean } | undefined;
  if (s1?.status !== "done" || !pr?.file || !existsSync(pr.file)) return null;
  const bundle = JSON.parse(readFileSync(pr.file, "utf8")) as {
    attestation?: { recordId?: string };
    settlement?: { chainId: number; txHash: string };
    preparation?: { tokenTotalRaw?: string; eip712?: { domain?: { verifyingContract?: string } } };
  };
  const hsk = net === "testnet" ? FIXED.testnetChainId : FIXED.mainnetChainId;
  const txs = [
    ...(bundle.settlement
      ? [
          {
            label: "HSP settlement on Sepolia",
            kind: "settlement",
            hash: bundle.settlement.txHash,
            chainId: bundle.settlement.chainId,
          },
        ]
      : []),
    ...s1.txs
      .filter((t) => (t.kind === "clearance" || t.kind === "countersigned-settlement") && t.chainId === hsk)
      .map((t) => ({
        label: t.kind === "clearance" ? `Bilateral clearance on HSK ${net}` : `Countersigned settlement on HSK ${net}`,
        kind: t.kind,
        hash: t.hash,
        chainId: t.chainId,
      })),
  ];
  const full =
    pr.assurance === "full" && pr.checksPassed === pr.checksTotal && (au?.matched ?? 0) >= 1 && au?.unexplained === 0;
  return {
    kind: net === "testnet" ? "current-release-testnet" : "mainnet",
    releaseCommit: s1.releaseSha.slice(0, 12),
    executedAt: (s1.endedAt ?? ctx.host.now().toISOString()).replace(/\.\d{3}Z$/, "Z"),
    flowId: String(s1.outputs.flowId),
    // Never assume a gateway status: a run whose stage output lacks it says so instead of claiming payment-safe.
    hspStatus: String(s1.outputs.hspStatus ?? "not recorded by the controller"),
    recordId: String(bundle.attestation?.recordId ?? ""),
    transactions: txs,
    settlementAsset: {
      symbol: "USDC",
      address: bundle.preparation?.eip712?.domain?.verifyingContract ?? FIXED.sepoliaUsdc,
      chainId: bundle.settlement?.chainId ?? FIXED.settlementChainId,
      amountRaw: String(bundle.preparation?.tokenTotalRaw ?? "0"),
    },
    proof: {
      version: String(pr.version),
      assurance: String(pr.assurance),
      checksPassed: Number(pr.checksPassed ?? 0),
      checksTotal: Math.max(1, Number(pr.checksTotal ?? 1)),
      sha256: String(pr.sha256),
    },
    spendingAudit: { matched: Number(au?.matched ?? 0), unexplained: Number(au?.unexplained ?? 0) },
    status: full ? "verified" : "partial",
  };
}

export const evidencePack: StageDef = {
  id: "evidence-pack",
  title: "P: build the sanitized owner-run evidence files and check them with evidence:ingest --dry-run",
  phase: "evidence",
  runbook: "P",
  kind: "auto",
  readOnly: true,
  requires: ["independent-verify"],
  plan: "~/tp-deploy/report/evidence/owner-run-{testnet,mainnet}.json; pnpm evidence:ingest --input <file> --dry-run",
  async run(ctx) {
    const dir = join(ctx.p.reportDir, "evidence");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const results: Record<string, unknown> = {};
    for (const net of ["testnet", "mainnet"] as Net[]) {
      const run = buildOwnerRun(ctx, net);
      if (!run) {
        results[net] = "not available";
        continue;
      }
      const file = join(dir, `owner-run-${net}.json`);
      atomicWrite(file, `${JSON.stringify(run, null, 2)}\n`, 0o600);
      const r = await ctx.pnpm(["evidence:ingest", "--input", file, "--dry-run"]);
      results[net] = {
        file,
        status: run.status,
        ingestDryRun: r.code === 0 ? "accepted" : "refused",
        detail: tail(r.out, 8),
      };
      if (r.code !== 0)
        return fail(
          "evidence-rejected",
          `evidence:ingest refuses the ${net} run`,
          "the refusal lists the violations; the manifest is unchanged; tell the agent",
          { outputs: results },
        );
    }
    if (existsSync(ctx.p.deployment177))
      writeFileSync(join(dir, "deployments-177.json"), readFileSync(ctx.p.deployment177));
    return { status: "done", outputs: results };
  },
};

export const exportStage: StageDef = {
  id: "export",
  title: "O: sanitized public export (secret scan, private-document exclusion, link check)",
  phase: "publish",
  runbook: "O",
  kind: "auto",
  readOnly: true,
  heavy: true,
  requires: ["evidence-pack"],
  plan: "pnpm release:export --out ~/tp-public-<sha8> (scans with the mainnet profile in place)",
  async run(ctx) {
    const out = join(ctx.p.home, `tp-public-${ctx.state.releaseSha.slice(0, 8)}`);
    if (existsSync(out) && ctx.out.result === "PASS") return { status: "done", outputs: ctx.out };
    if (existsSync(out))
      return {
        status: "awaiting-owner",
        message: `${out} exists from an earlier attempt`,
        next: `move it aside (mv ${out} ${out}-old) and resume`,
      };
    const r = await ctx.pnpm(["release:export", "--out", out], { timeoutMs: 20 * 60_000 });
    const pass = /RESULT:\s*PASS/.test(r.out);
    if (r.code !== 0 || !pass)
      return fail(
        "integrity",
        "the public export did not PASS",
        "nothing is published; send the diagnostics to the agent",
        { logTail: tail(r.out) },
      );
    return { status: "done", outputs: { out, result: "PASS", digest: /digest[^\n]*/i.exec(r.out)?.[0] ?? null } };
  },
};

export const publish: StageDef = {
  id: "publish",
  title: "Q: push the export to a NEW public repository you created (never this private one)",
  phase: "publish",
  runbook: "Q",
  kind: "approval",
  requires: ["export"],
  plan: "git init -b main in the export; commit; git push <public repo URL> main",
  async propose(ctx) {
    const urlFile = join(ctx.p.stateDir, "public-repo-url.txt");
    const url = existsSync(urlFile) ? readFileSync(urlFile, "utf8").trim() : "";
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\.git)?$/.test(url))
      return {
        status: "awaiting-owner",
        message: "the public repository does not exist yet",
        next: "create an EMPTY public repository on GitHub (for example travelpass-public), then write its https URL into ~/tp-deploy/public-repo-url.txt; the controller asks for approval next",
      };
    if (/agdanish\/travelpass(\.git)?$/.test(url))
      return fail("config", "the URL is the private repository", "use a NEW repository; never change the private one");
    const exp = ctx.stage("export")?.outputs as { out: string; digest?: string };
    return {
      stage: "publish",
      operation: "Publish the sanitized export",
      network: "GitHub (public)",
      chainId: null,
      walletRole: "none",
      wallet: null,
      target: url,
      amount: "none",
      maxFeeHsk: null,
      details: [
        "only the export directory (PASS: no findings, no broken links) is pushed",
        `export ${exp.out}`,
        "after the push: Settings -> Pages -> Source: GitHub Actions in the new repository",
      ],
      scope: "one push of this export to this repository",
      expected: "public repository with the README, #/judge and /proof",
      bindings: { url, exportDigest: String(exp.digest ?? exp.out) },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx, op) {
    const dir = String(ctx.stage("export")?.outputs.out ?? "");
    const git = (...a: string[]) => ctx.sh("git", ["-C", dir, ...a]);
    if (!existsSync(join(dir, ".git"))) await git("init", "-b", "main");
    await git("add", "-A");
    await git(
      "-c",
      "user.name=TravelPass release",
      "-c",
      "user.email=release@invalid",
      "commit",
      "-m",
      "TravelPass public release",
      "--allow-empty",
    );
    const p = await git("push", String(op?.bindings.url), "main");
    if (p.code !== 0)
      return fail(
        "missing-credential",
        "the push to the public repository was refused",
        "this VM's Git credential may only cover the private repository: push ~/tp-public-* yourself once (git -C <dir> push <url> main), then run: pnpm ops:deploy mark publish done",
        { logTail: tail(p.out) },
      );
    return { status: "done", outputs: { url: op?.bindings.url } };
  },
};

export const publishVerify: StageDef = {
  id: "publish-verify",
  title: "Q: anonymous accessibility of the public repository and Pages (read-only)",
  phase: "publish",
  runbook: "Q",
  kind: "auto",
  readOnly: true,
  retries: 6,
  requires: ["publish"],
  plan: "anonymous HTTPS GET of the repository page, the Pages site and its proof.json; no API endpoint must answer",
  async run(ctx) {
    const url = String(
      ctx.stage("publish")?.outputs.url ?? readFileSync(join(ctx.p.stateDir, "public-repo-url.txt"), "utf8").trim(),
    ).replace(/\.git$/, "");
    const [, owner, repo] = /github\.com\/([\w.-]+)\/([\w.-]+)/.exec(url) ?? [];
    const pages = `https://${owner}.github.io/${repo}/`;
    const checks: Record<string, number | null> = {};
    for (const [k, u] of [
      ["repository", url],
      ["pages", pages],
      ["pagesProof", `${pages}proof.json`],
      ["noApi", `${pages}api/flows`],
    ] as const)
      checks[k] = (await ctx.host.http(u))?.status ?? null;
    const ok = checks.repository === 200 && checks.pages === 200 && checks.noApi !== 200;
    if (!ok)
      return fail(
        "transient-network",
        `public checks ${JSON.stringify(checks)}`,
        "Pages can take minutes after enabling 'GitHub Actions' as the source; retried automatically",
        { transient: true, outputs: checks },
      );
    return { status: "done", outputs: { ...checks, pagesUrl: pages, judgeUrl: `${pages}#/judge` } };
  },
};

const owner = (id: string, title: string, runbook: string, next: string): StageDef => ({
  id,
  title,
  phase: "owner",
  runbook,
  kind: "owner",
  requires: [],
  optional: true,
  plan: next,
  async run() {
    return { status: "awaiting-owner", message: title, next: `${next}; then run: pnpm ops:deploy mark ${id} done` };
  },
});

export const OWNER_ITEMS: StageDef[] = [
  owner(
    "dorahacks-track",
    "Confirm BUIDL 51746 is entered in Track 2 (Agent Payments & A2A Settlement)",
    "0",
    "check the DoraHacks dashboard and keep a private screenshot",
  ),
  owner("video", "Record the demo video (from 1 Dec)", "S", "follow docs/release/REMOTE_PRESENTATION.md"),
  owner(
    "submission",
    "Submit on DoraHacks before 3 Dec 13:00 KST",
    "T",
    "paste the public repository, Pages and video links; the agent prepares the text",
  ),
];

export const cleanup: StageDef = {
  id: "retire-credentials",
  title: "Optional: securely delete the retired 28 Nov profile copies and the controller's source copies",
  phase: "cleanup",
  runbook: "A (deferred)",
  kind: "approval",
  optional: true,
  requires: ["publish-verify"],
  plan: "shred -u the listed copies only; ~/travelpass/.env.local is never touched",
  async propose(ctx) {
    const { readdirSync } = await import("node:fs");
    const files: string[] = [];
    if (existsSync(ctx.p.oldProfiles))
      for (const d of readdirSync(ctx.p.oldProfiles))
        if (existsSync(join(ctx.p.oldProfiles, d, ".env.local"))) files.push(join(ctx.p.oldProfiles, d, ".env.local"));
    for (const f of [
      join(ctx.p.home, "tp-testnet-source", ".env.local"),
      ctx.p.source("testnet"),
      ctx.p.source("mainnet"),
      ctx.p.releaseEnv,
      join(ctx.p.heldDir, "release.env.local"),
    ])
      if (existsSync(f)) files.push(f);
    if (!files.length) return { status: "skipped", note: "nothing to retire" };
    if (ctx.host.processes(SERVICE_PATTERN).length) return fail("config", "services are running", "stop them first");
    return {
      stage: "retire-credentials",
      operation: "Destructive cleanup: shred credential COPIES (the originals and the 1130/177 role profiles stay)",
      network: "local VM",
      chainId: null,
      walletRole: "none",
      wallet: null,
      target: `${files.length} file(s)`,
      amount: "none",
      maxFeeHsk: null,
      details: files.map((f) => f.replace(ctx.p.home, "~")),
      scope: "exactly these files",
      expected:
        "files removed; APPROVER_TOKEN in ~/travelpass/.env.local still needs rotation by you (the controller never edits the original)",
      bindings: { files: files.join(",") },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx, op) {
    const files = String(op?.bindings.files ?? "")
      .split(",")
      .filter(Boolean);
    const r = await ctx.sh("shred", ["-u", ...files]);
    return r.code === 0
      ? { status: "done", outputs: { retired: files.length } }
      : fail("unknown", "shred failed", "check the files by hand", { logTail: tail(r.out) });
  },
};
