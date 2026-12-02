import { existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { Operation } from "./approval";
import { type Ctx, FIXED, type Outcome, type ReconcileResult, type StageDef, tail } from "./context";
import { SERVICE_PATTERN } from "./services";
import { atomicWrite } from "./state";
import { firstJson, hskToWei, jsonLines, sha256File, weiToHsk } from "./util";

const MAINNET = FIXED.mainnetChainId;
const confirm = { CONFIRM_MAINNET: "yes" };
const fail = (
  errorClass: Extract<Outcome, { status: "failed" }>["errorClass"],
  message: string,
  next: string,
  extra: Record<string, unknown> = {},
): Outcome => ({ status: "failed", errorClass, message, next, ...extra });

type BudgetLine = {
  role: string;
  operation: string;
  gas: string;
  additionalFees?: { l1FeeWei: string | null; operatorFeeWei: string | null };
};

/** Fee cap for the lines whose operation starts with one of the prefixes: twice the measured cost at the live gas price. */
export function capFor(lines: BudgetLine[], gasPriceWei: bigint, prefixes: string[]) {
  let sum = 0n;
  for (const l of lines)
    if (prefixes.some((p) => l.operation.startsWith(p)))
      sum +=
        BigInt(l.gas) * gasPriceWei +
        BigInt(l.additionalFees?.l1FeeWei ?? "0") +
        BigInt(l.additionalFees?.operatorFeeWei ?? "0");
  return weiToHsk(sum * 2n);
}

const budget = (ctx: Ctx) => ctx.stage("mainnet-budget")?.outputs ?? {};

export const mainnetEnv: StageDef = {
  id: "mainnet-env",
  title: "Place the mainnet credential copy in the release checkout (runbook K)",
  phase: "mainnet",
  runbook: "K",
  kind: "auto",
  requires: ["stop-testnet"],
  plan: "restore ~/tp-deploy/held/release.env.local, or install -m 600 ~/travelpass/.env.local ~/travelpass-release/.env.local",
  async run(ctx) {
    if (existsSync(ctx.p.releaseEnv)) {
      if (sha256File(ctx.p.releaseEnv) !== sha256File(ctx.p.originalEnv))
        return fail(
          "config",
          "~/travelpass-release/.env.local differs from the original profile",
          "move it aside after checking it, then resume",
        );
      return { status: "done", outputs: { source: "already present (identical)" } };
    }
    const held = join(ctx.p.heldDir, "release.env.local");
    if (existsSync(held) && sha256File(held) === sha256File(ctx.p.originalEnv)) renameSync(held, ctx.p.releaseEnv);
    else {
      const { readFileSync } = await import("node:fs");
      atomicWrite(ctx.p.releaseEnv, readFileSync(ctx.p.originalEnv, "utf8"), 0o600);
    }
    return { status: "done", outputs: { source: "copy of ~/travelpass/.env.local (mode 600, gitignored)" } };
  },
};

export const mainnetBudget: StageDef = {
  id: "mainnet-budget",
  title: "Refresh the mainnet budget with live gas and L1/operator fees (read-only, local anvil)",
  phase: "mainnet",
  runbook: "K (M0)",
  kind: "auto",
  readOnly: true,
  heavy: true,
  retries: 2,
  requires: ["mainnet-env"],
  plan: "pnpm exec tsx scripts/mainnet-budget.ts --oracle-live --out ~/tp-verify-work/mainnet-budget-1130.json",
  async run(ctx) {
    const out = join(ctx.p.work, "mainnet-budget-1130.json");
    const r = await ctx.host.run("pnpm", ["exec", "tsx", "scripts/mainnet-budget.ts", "--oracle-live", "--out", out], {
      cwd: ctx.p.release,
      timeoutMs: 15 * 60_000,
      log: "mainnet-budget.log",
    });
    const b = ctx.readJson<{
      gasPriceWei: string;
      lines: BudgetLine[];
      representativeOracle: {
        complete: boolean;
        recommendedEstimateHsk: string | null;
        fundingByRoleHsk: Record<string, string> | null;
      };
    }>(out);
    if (r.code !== 0 || !b)
      return fail("transient-network", `mainnet budget exit ${r.code}`, "retried automatically", {
        transient: true,
        logTail: tail(r.out),
      });
    if (
      !b.representativeOracle.complete ||
      !b.representativeOracle.recommendedEstimateHsk ||
      !b.representativeOracle.fundingByRoleHsk
    )
      return fail(
        "transient-network",
        "the L1/operator fee oracle quote is incomplete",
        "retried automatically; the budget is never guessed",
        { transient: true },
      );
    const gas = BigInt(b.gasPriceWei);
    return {
      status: "done",
      evidence: [out],
      outputs: {
        gasPriceWei: b.gasPriceWei,
        recommendedEstimateHsk: b.representativeOracle.recommendedEstimateHsk,
        fundingByRoleHsk: b.representativeOracle.fundingByRoleHsk,
        deployCapHsk: capFor(b.lines, gas, ["deploy:"]),
        seedCapHsk: capFor(b.lines, gas, ["initialization:"]),
        s1CapHsk: capFor(b.lines, gas, ["mainnet-demonstration:"]),
        refusalCapHsk: capFor(b.lines, gas, ["recipient-substitution-refusal:", "receiving-policy-veto:"]),
      },
    };
  },
};

export const mainnetCheck: StageDef = {
  id: "mainnet-check",
  title: "Mainnet wallets and chain identity (read-only)",
  phase: "mainnet",
  runbook: "K",
  kind: "auto",
  readOnly: true,
  retries: 2,
  requires: ["mainnet-budget"],
  plan: "pnpm deploy:check --network hsk-mainnet --wallets; compare every address with the fixed table",
  async run(ctx) {
    const r = await ctx.pnpm(["deploy:check", "--network", "hsk-mainnet", "--wallets"]);
    const report = firstJson(r.out) as {
      chainId?: number;
      writePerformed?: boolean;
      deployer?: string;
      nonce?: number;
    } | null;
    if (r.code === 1 || !report)
      return fail("transient-network", "deploy:check unavailable", "retried", {
        transient: true,
        logTail: tail(r.out),
      });
    const wallets = Object.fromEntries(
      jsonLines(r.out)
        .filter((l) => typeof l.role === "string" && typeof l.address === "string")
        .map((l) => [l.role as string, l]),
    );
    const expect: Record<string, string> = {
      deployer: FIXED.deployer,
      instHangang: FIXED.instHangang,
      instHarbour: FIXED.instHarbour,
      regulator: FIXED.regulator,
    };
    const mismatched = Object.entries(expect).filter(
      ([role, a]) =>
        String((wallets[role] as { address?: string } | undefined)?.address ?? "").toLowerCase() !== a.toLowerCase(),
    );
    if (report.chainId !== MAINNET || report.writePerformed !== false)
      return fail(
        "config",
        `deploy:check reports chain ${report.chainId}, writePerformed ${report.writePerformed}`,
        "STOP: tell the agent",
      );
    if (mismatched.length)
      return fail(
        "config",
        `wallet address mismatch for ${mismatched.map(([r]) => r).join(", ")}`,
        "STOP: the profile is not the expected mainnet identity; tell the agent",
      );
    return { status: "done", outputs: { chainId: report.chainId, deployerNonce: report.nonce ?? null, wallets } };
  },
};

export const mainnetPreflight: StageDef = {
  id: "mainnet-preflight",
  title: "Mainnet funding preflight (read-only; INSUFFICIENT_FUNDS for unfunded roles is expected before M3)",
  phase: "mainnet",
  runbook: "K",
  kind: "auto",
  readOnly: true,
  retries: 2,
  requires: ["mainnet-check"],
  plan: "pnpm rehearsal:preflight --network hsk-mainnet --fresh --wallet deployer=… --wallet instHangang=… --wallet instHarbour=… --wallet regulator=…",
  async run(ctx) {
    const fresh = !existsSync(ctx.p.deployment177);
    const r = await ctx.pnpm([
      "rehearsal:preflight",
      "--network",
      "hsk-mainnet",
      ...(fresh ? ["--fresh"] : []),
      "--wallet",
      `deployer=${FIXED.deployer}`,
      "--wallet",
      `instHangang=${FIXED.instHangang}`,
      "--wallet",
      `instHarbour=${FIXED.instHarbour}`,
      "--wallet",
      `regulator=${FIXED.regulator}`,
    ]);
    const report = firstJson(r.out) as { roles?: { role: string; ok: boolean; balanceHsk: string | null }[] } | null;
    if (r.code === 1 || !report)
      return fail("transient-network", "preflight unavailable", "retried", { transient: true, logTail: tail(r.out) });
    const balance = await ctx.host.chain.balanceWei(MAINNET, FIXED.deployer);
    const recommended = hskToWei(String(budget(ctx).recommendedEstimateHsk ?? "0"));
    const deployerRow = report.roles?.find((x) => x.role === "deployer");
    if (fresh && deployerRow && !deployerRow.ok)
      return fail(
        "budget",
        "the deployer row is not ok",
        "fund the deployer yourself; the controller never funds wallets",
      );
    if (2n * recommended > balance)
      return {
        status: "awaiting-owner",
        message: `deployer holds ${weiToHsk(balance)} HSK; twice the recommended ${weiToHsk(recommended)} HSK exceeds it`,
        next: "top up the deployer; the controller re-checks by itself",
      };
    return {
      status: "done",
      outputs: {
        fresh,
        deployerBalanceHsk: weiToHsk(balance),
        recommendedHsk: weiToHsk(recommended),
        roles: report.roles,
      },
    };
  },
};

export const mainnetCap: StageDef = {
  id: "mainnet-cap",
  title: "Owner-approved total mainnet spending cap",
  phase: "mainnet",
  runbook: "K",
  kind: "approval",
  requires: ["mainnet-preflight"],
  plan: "approve a cap of 1.25 x the refreshed recommended estimate; every later deployer outflow is checked against it",
  async propose(ctx): Promise<Operation | Outcome> {
    const balance = await ctx.host.chain.balanceWei(MAINNET, FIXED.deployer);
    const recommended = hskToWei(String(budget(ctx).recommendedEstimateHsk ?? "0"));
    let cap = (recommended * 125n) / 100n;
    cap = ((cap + 10n ** 17n - 1n) / 10n ** 17n) * 10n ** 17n;
    if (cap > balance)
      return fail(
        "budget",
        `cap ${weiToHsk(cap)} HSK exceeds the deployer balance ${weiToHsk(balance)} HSK`,
        "top up the deployer",
      );
    return {
      stage: "mainnet-cap",
      operation: "Set the maximum total HSK the controller may commit from the mainnet deployer",
      network: "HSK mainnet",
      chainId: MAINNET,
      walletRole: "deployer",
      wallet: FIXED.deployer,
      target: "M1 deployment, M3 role funding (later approvals are each checked against this cap)",
      amount: `${weiToHsk(cap)} HSK total cap`,
      maxFeeHsk: weiToHsk(cap),
      details: [
        `refreshed recommended estimate ${weiToHsk(recommended)} HSK (+25% headroom)`,
        `current deployer balance ${weiToHsk(balance)} HSK`,
        "This sends nothing. Each write still needs its own approval.",
      ],
      scope: "budget ceiling only",
      expected: "cap recorded",
      bindings: { recommendedHsk: weiToHsk(recommended), gasPriceWei: String(budget(ctx).gasPriceWei ?? "") },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx, op) {
    const cap = String(op?.maxFeeHsk ?? "0");
    ctx.state.mainnetBudget.capHsk = cap;
    return { status: "done", outputs: { capHsk: cap } };
  },
};

const artifactHash = (ctx: Ctx) =>
  `${sha256File(join(ctx.p.release, "packages", "chain", "src", "abi", "registry.ts"))?.slice(0, 16)}/${sha256File(join(ctx.p.release, "packages", "chain", "src", "abi", "ledger.ts"))?.slice(0, 16)}`;

async function deployState(ctx: Ctx) {
  const d = ctx.readJson<{
    chainId: number;
    registry: string;
    ledger: string;
    txs?: { registry?: string; ledger?: string };
    gitCommit?: string;
  }>(ctx.p.deployment177);
  if (!d || d.chainId !== MAINNET) return null;
  const [rc, lc] = await Promise.all([
    ctx.host.chain.code(MAINNET, d.registry),
    ctx.host.chain.code(MAINNET, d.ledger),
  ]);
  return rc !== "0x" && lc !== "0x" ? d : null;
}

async function reconcileDeploy(ctx: Ctx): Promise<ReconcileResult> {
  const d = await deployState(ctx);
  if (d) return deployDone(ctx, d);
  const before = ctx.out.nonceBefore as number | undefined;
  const now = await ctx.host.chain.nonce(MAINNET, FIXED.deployer);
  if (before === undefined || now === before)
    return { status: "pending", note: `deployer nonce unchanged (${now}); nothing was sent; a new approval is needed` };
  return {
    status: "uncertain",
    message: `deployer nonce moved ${before} -> ${now} but no live deployments/177.json`,
    next: "do NOT re-run; the agent reconciles from the explorer (hsk.blockscout.com) before anything else",
  };
}

async function deployDone(ctx: Ctx, d: NonNullable<Awaited<ReturnType<typeof deployState>>>): Promise<Outcome> {
  const after = await ctx.host.chain.balanceWei(MAINNET, FIXED.deployer);
  const before = ctx.out.balanceBefore ? BigInt(String(ctx.out.balanceBefore)) : after;
  return {
    status: "done",
    outputs: {
      registry: d.registry,
      ledger: d.ledger,
      gitCommit: d.gitCommit ?? null,
      spentHsk: weiToHsk(before - after),
    },
    evidence: [ctx.p.deployment177],
    txs: [
      ...(d.txs?.registry
        ? [{ label: "Registry deployment", kind: "deploy", hash: d.txs.registry, chainId: MAINNET }]
        : []),
      ...(d.txs?.ledger ? [{ label: "Ledger deployment", kind: "deploy", hash: d.txs.ledger, chainId: MAINNET }] : []),
    ],
  };
}

export const mainnetDeploy: StageDef = {
  id: "mainnet-deploy",
  title: "M1: deploy TravelPassRegistry + ComplianceLedger on HSK mainnet",
  phase: "mainnet",
  runbook: "L (M1)",
  kind: "approval",
  spends: "mainnet-deployer",
  requires: ["mainnet-cap"],
  plan: "CONFIRM_MAINNET=yes pnpm deploy:mainnet (committed artifacts; no-op when deployments/177.json is live)",
  async propose(ctx): Promise<Operation | Outcome> {
    const live = await deployState(ctx);
    if (live) return deployDone(ctx, live);
    const nonce = await ctx.host.chain.nonce(MAINNET, FIXED.deployer);
    const cap = String(budget(ctx).deployCapHsk ?? "0");
    return {
      stage: "mainnet-deploy",
      operation: "Deploy registry and ledger contracts",
      network: "HSK mainnet",
      chainId: MAINNET,
      walletRole: "deployer",
      wallet: FIXED.deployer,
      target: `new contracts TravelPassRegistry + ComplianceLedger (regulator ${FIXED.regulator})`,
      amount: "0 HSK value (contract creation)",
      maxFeeHsk: cap,
      details: [
        "two contract-creation transactions from the committed bytecode (byte-identical to the 28 Nov testnet deployment)",
        `deployer nonce ${nonce} and ${nonce + 1}`,
        "writes deployments/177.json in the release checkout",
      ],
      scope: "these two deployment transactions only",
      expected: "deployments/177.json with Registry, Ledger and their receipts",
      bindings: { deployerNonce: String(nonce), artifacts: artifactHash(ctx), deployerOutflowHsk: cap },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx) {
    ctx.remember({
      nonceBefore: await ctx.host.chain.nonce(MAINNET, FIXED.deployer),
      balanceBefore: (await ctx.host.chain.balanceWei(MAINNET, FIXED.deployer)).toString(),
    });
    const r = await ctx.pnpm(["deploy:mainnet"], { env: confirm, timeoutMs: 20 * 60_000 });
    const d = await deployState(ctx);
    if (d) return deployDone(ctx, d);
    const rec = await reconcileDeploy(ctx);
    if (rec.status === "pending")
      return fail(
        "chain-uncertain",
        `deploy:mainnet exit ${r.code}; nothing was sent (nonce unchanged)`,
        "retry the stage (a new approval is requested)",
        { logTail: tail(r.out), outputs: { spentHsk: "0" } },
      );
    return rec.status === "uncertain" ? { ...rec } : (rec as Outcome);
  },
  reconcile: reconcileDeploy,
};

export const sourceVerify: StageDef = {
  id: "source-verify",
  title: "M2: public source verification on Blockscout (mainnet and testnet)",
  phase: "mainnet",
  runbook: "M",
  kind: "approval",
  optional: true,
  requires: ["mainnet-deploy"],
  plan: "pnpm verify:blockscout --network hsk-mainnet; pnpm verify:blockscout --network hsk-testnet",
  async propose(ctx) {
    const d = ctx.stage("mainnet-deploy")?.outputs ?? {};
    return {
      stage: "source-verify",
      operation: "Publish the contract source to the public explorers",
      network: "HSK mainnet + HSK testnet explorers",
      chainId: null,
      walletRole: "none",
      wallet: null,
      target: `Registry ${String(d.registry)} / Ledger ${String(d.ledger)}`,
      amount: "none",
      maxFeeHsk: null,
      details: [
        "no transaction; submits the verified source (already in the repository) to hsk.blockscout.com and the testnet explorer",
      ],
      scope: "source verification only",
      expected: "both contracts reported verified (a failure is recorded honestly and does not block)",
      bindings: { registry: String(d.registry) },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx) {
    const out: Record<string, number | null> = {};
    // verify:blockscout now waits (bounded) for Blockscout's own is_verified and exits non-zero without it.
    for (const net of ["hsk-mainnet", "hsk-testnet"])
      out[net] = (await ctx.pnpm(["verify:blockscout", "--network", net], { timeoutMs: 10 * 60_000 })).code;
    return Object.values(out).every((c) => c === 0)
      ? { status: "done", outputs: out }
      : fail(
          "unknown",
          `verification exit codes ${JSON.stringify(out)}`,
          "recorded as 'not source-verified'; does not block the submission",
          { outputs: out },
        );
  },
};

const ROLE_ADDR: Record<string, string> = {
  instHangang: FIXED.instHangang,
  instHarbour: FIXED.instHarbour,
  regulator: FIXED.regulator,
};

async function fundingPlan(ctx: Ctx) {
  const targets = (budget(ctx).fundingByRoleHsk ?? {}) as Record<string, string>;
  const rows = [];
  let total = 0n;
  for (const role of Object.keys(ROLE_ADDR)) {
    const target = hskToWei(targets[role] ?? "0");
    const bal = await ctx.host.chain.balanceWei(MAINNET, ROLE_ADDR[role] as string);
    const send = target > bal ? target - bal : 0n;
    total += send;
    rows.push({
      role,
      address: ROLE_ADDR[role] as string,
      targetHsk: weiToHsk(target),
      balanceHsk: weiToHsk(bal),
      sendHsk: weiToHsk(send),
    });
  }
  return {
    rows,
    total,
    amounts: Object.keys(ROLE_ADDR)
      .map((r) => `${r}=${targets[r] ?? "0"}`)
      .join(","),
  };
}

export const mainnetFund: StageDef = {
  id: "mainnet-fund",
  title: "M3: fund the institution and regulator wallets from the deployer (target balances)",
  phase: "mainnet",
  runbook: "L (M3)",
  kind: "approval",
  spends: "mainnet-deployer",
  requires: ["mainnet-deploy"],
  plan: "CONFIRM_MAINNET=yes pnpm fund:distribute --network hsk-mainnet --amounts instHangang=<K>,instHarbour=<K>,regulator=<K> (it asks for its own 'yes')",
  async propose(ctx): Promise<Operation | Outcome> {
    const plan = await fundingPlan(ctx);
    if (plan.total === 0n) return { status: "skipped", note: "every role already holds its target" };
    const fee = weiToHsk(4n * 3n * 21_000n * BigInt(String(budget(ctx).gasPriceWei ?? "0")) + 10n ** 16n);
    return {
      stage: "mainnet-fund",
      operation: "Native HSK transfers to the role wallets (top up to target balances)",
      network: "HSK mainnet",
      chainId: MAINNET,
      walletRole: "deployer",
      wallet: FIXED.deployer,
      target: plan.rows.map((r) => `${r.role} ${r.address}`).join("; "),
      amount: `${weiToHsk(plan.total)} HSK in total`,
      maxFeeHsk: fee,
      details: plan.rows.map((r) => `${r.role}: holds ${r.balanceHsk}, target ${r.targetHsk}, send ${r.sendHsk} HSK`),
      scope: "these transfers only; fund:distribute asks for its own typed 'yes' as well",
      expected: "every role at or above its target",
      bindings: {
        amounts: plan.amounts,
        deployerNonce: String(await ctx.host.chain.nonce(MAINNET, FIXED.deployer)),
        deployerOutflowHsk: weiToHsk(plan.total + hskToWei(fee)),
      },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx, op) {
    const before = await ctx.host.chain.balanceWei(MAINNET, FIXED.deployer);
    ctx.remember({ balanceBefore: before.toString() });
    await ctx.pnpm(["fund:distribute", "--network", "hsk-mainnet", "--amounts", String(op?.bindings.amounts)], {
      env: confirm,
      interactive: true,
      timeoutMs: 20 * 60_000,
    });
    const plan = await fundingPlan(ctx);
    const spent = before - (await ctx.host.chain.balanceWei(MAINNET, FIXED.deployer));
    if (plan.total === 0n)
      return { status: "done", outputs: { roles: plan.rows, spentHsk: weiToHsk(spent > 0n ? spent : 0n) } };
    return fail(
      "chain-uncertain",
      `roles below target after funding: ${plan.rows
        .filter((r) => r.sendHsk !== "0")
        .map((r) => r.role)
        .join(", ")}`,
      "retry the stage: fund:distribute tops up only what is missing (new approval)",
      // The measured spend replaces the approved maximum against the cap, so a top-up retry fits the remaining cap.
      { outputs: { roles: plan.rows, spentHsk: weiToHsk(spent > 0n ? spent : 0n) } },
    );
  },
  async reconcile(ctx) {
    const plan = await fundingPlan(ctx);
    return plan.total === 0n
      ? { status: "done", outputs: { roles: plan.rows, reconciled: true } }
      : { status: "pending", note: "some roles are below target; a new approval tops up only the difference" };
  },
};

export const mainnetSeed: StageDef = {
  id: "mainnet-seed",
  title: "M4: seed institutions, agents and the regulator key on mainnet (idempotent)",
  phase: "mainnet",
  runbook: "L (M4)",
  kind: "approval",
  requires: ["mainnet-fund"],
  plan: "CONFIRM_MAINNET=yes pnpm seed --network hsk-mainnet",
  async propose(ctx) {
    const d = ctx.stage("mainnet-deploy")?.outputs ?? {};
    return {
      stage: "mainnet-seed",
      operation: "Registry configuration: institutions (+X25519 keys), agents, regulator key, deny list",
      network: "HSK mainnet",
      chainId: MAINNET,
      walletRole: "institutions and regulator (funded in M3)",
      wallet: null,
      target: `TravelPassRegistry ${String(d.registry)}`,
      amount: "0 HSK value",
      maxFeeHsk: String(budget(ctx).seedCapHsk ?? "0"),
      details: ["idempotent: a re-run only adds what is missing", "paid by the role wallets funded in M3"],
      scope: "registry seeding only",
      expected: "institutions, agents and the regulator key set",
      bindings: { registry: String(d.registry) },
      releaseSha: ctx.state.releaseSha,
    };
  },
  async run(ctx) {
    const r = await ctx.pnpm(["seed", "--network", "hsk-mainnet"], { env: confirm, timeoutMs: 20 * 60_000 });
    if (r.code !== 0)
      return fail("chain-uncertain", `seed exit ${r.code}`, "retry the stage (idempotent; new approval)", {
        logTail: tail(r.out),
      });
    const txs = (r.out.match(/0x[0-9a-fA-F]{64}/g) ?? []).map((hash, i) => ({
      label: `seed tx ${i + 1}`,
      kind: "seed",
      hash,
      chainId: MAINNET,
    }));
    return { status: "done", outputs: { transactions: txs.length }, txs };
  },
  async reconcile() {
    return { status: "pending", note: "seeding is idempotent; approve again to complete it" };
  },
};

export const mainnetReady: StageDef = {
  id: "mainnet-ready",
  title: "M5: mainnet functional readiness (read-only)",
  phase: "mainnet",
  runbook: "L (M5)",
  kind: "auto",
  readOnly: true,
  retries: 2,
  requires: ["mainnet-seed"],
  plan: "pnpm rehearsal:preflight --network hsk-mainnet; pnpm ledger:check --network hsk-mainnet",
  async run(ctx) {
    if (ctx.host.processes(SERVICE_PATTERN).length) ctx.log("note: services are running during the readiness check");
    const r = await ctx.pnpm([
      "rehearsal:preflight",
      "--network",
      "hsk-mainnet",
      "--wallet",
      `deployer=${FIXED.deployer}`,
      "--wallet",
      `instHangang=${FIXED.instHangang}`,
      "--wallet",
      `instHarbour=${FIXED.instHarbour}`,
      "--wallet",
      `regulator=${FIXED.regulator}`,
    ]);
    const report = firstJson(r.out) as {
      ready?: boolean;
      reasons?: string[];
      ledgerCountersignedSettlement?: boolean;
    } | null;
    if (!report) return fail("transient-network", "preflight unavailable", "retried", { transient: true });
    if (!report.ready || report.ledgerCountersignedSettlement !== true)
      return {
        status: "awaiting-owner",
        message: `mainnet not ready: ${(report.reasons ?? []).join("; ")}`,
        next: "fund the named wallet yourself (or approve a top-up by retrying mainnet-fund); re-checked automatically",
      };
    const l = await ctx.pnpm(["ledger:check", "--network", "hsk-mainnet"]);
    mkdirSync(ctx.p.work, { recursive: true });
    return { status: "done", outputs: { ready: true, ledgerCheckExit: l.code } };
  },
};

export const MAINNET_SETUP: StageDef[] = [
  mainnetEnv,
  mainnetBudget,
  mainnetCheck,
  mainnetPreflight,
  mainnetCap,
  mainnetDeploy,
  sourceVerify,
  mainnetFund,
  mainnetSeed,
  mainnetReady,
];
