# TravelPass release validation — 2026-11-26

## Prize-readiness closure — 30 Nov

Gate at `ab30f2c`: lint/typecheck clean; unit 456/456 (66 files); integration 139/139 (24 files, 0 skips); compose 72/72; `demo:isolated --once` DONE, spending audit 1/0, exit 0, no orphan processes; `evidence:check` OK (18 items, 42 entries: 25 verified, 6 partial, 11 pending); static e2e judge/copy-style/evidence/links/a11y 38/38 (evidence-manifest agent, at `51f0627`); export PASS (807 files, no findings, no broken links). Contracts unchanged since `ba7b152` (45/45 at `f240316`); proof formats and the payment path are unchanged. Genuine model execution: `AI_SCENARIOS_GEMINI_RUN.json` (Gemini `gemini-3.5-flash-lite`, 2/2 runs).

## Deployment preparation — 30 Nov

Checks on this change: lint/typecheck clean; unit 420/420 (63 files; +4 model-run evidence tests); static e2e judge/copy-style/evidence/links 22/22; export PASS (no findings, no broken links). Contracts, proof formats and the payment path are unchanged since the gated `f240316`. The ops:measure script was exercised against the isolated demo in a 16 GiB container: about 150–160 MiB RSS per separated role. That figure is indicative only, not VM evidence.

## Post-freeze competitive additions — 29 Nov

Gate at `f240316`: lint/typecheck clean; unit 416/416; integration 139/139 (24 files, 0 skips); contracts 45/45 (`contracts/src` unchanged since `ba7b152`); web build OK; static UI e2e 82 passed, 1 skipped, 0 failed; compose 72/72; demo:isolated DONE with spending audit 1/0; compare:baseline OK; export PASS (788 files, no findings, no broken links).

Additions since the frozen baseline `ba7b152`: durable vendor-order replay tracking with the vendor process setting the price (`c010729`); the reviewer path `#/judge` with a tamper demo (`4f9d713`); the evidence e2e now accepts a README-cited archived deployment (`f240316`). The proof formats and contracts are unchanged. The isolated suite failed once at payer-signer startup in the agent's run and passed 10/10 on an immediate rerun; it passed within the full 139/139 run here. No live payment or chain write was made.

## Subsequent local continuation — 27 Nov

Graceful handover checkpoint `d1da245`: after the local receipt ambiguity guard edit, lint/typecheck and **167/167 unit** (35 files) and **65/65 integration** (8 files, no skips, 143.53 s) passed. Contracts **40/40** passed with unchanged contract source. Earlier-build full ordinary browser run completed **63 passed, 19 static/fixture skips** (11.8 min); a separate static selection failed argument parsing before tests ran, so a current static pass is not claimed. No current remote CI or live execution is established.

Checkpoint at `064926e`, before later authority hardening: full integration passed **65/65** across 8 files (125.29 s); contracts passed **40/40**, including invariants, with no skips. The earlier combined lint/typecheck and unit run passed **161/161**, before the subsequent authority change. The full browser suite is in progress and must not be represented as passed. The release scan found no known-pattern findings among 1,468 tracked files, but had no configured secret values and could not perform its configured-secret history scan; this does not establish that publication is safe. No current-build live HSP payment or mainnet write was performed. Re-run the combined gate after in-flight changes and record the exact revision.

The coordinator's direct payer-key access is a demonstrated bypass, not a solved security boundary. The offline signer experiment is not connected to the payment flow, and the independently verifiable cumulative history requirement remains open; see [signer boundary](../security/SIGNER_BOUNDARY.md). The owner-held live S1 proof still needs reconciliation, without creating another payment.

Settlement verification checks the expected `AuthorizationUsed` and `Transfer` events in the same successful token receipt, plus the token's authorization state. A conservative local hardening rejects receipts with multiple same-payer authorizations or outgoing transfers, including otherwise legitimate batches; it reduces one ambiguity but does not establish from a call trace that both events arose from the same internal token call. The production token's actual implementation and an appropriate authenticated trace or stronger supported transaction constraint need independent review before asserting that stronger property. This hardening is not live-verified.

At local source `9b498b9` (later `604c4ec` is documentation-only), lint/typecheck and **155/155 unit tests across 31 files** passed; the full Anvil/mock-HSP integration suite passed **65/65 across 8 files with no skips** in 130.46 s. This includes the institution's independent receipt validation before anchoring and forged-hash/amount refusal. The browser subset previously passed 4/4 before this worker change; a final combined browser/CI run remains outstanding. The v3 consent/proof and worker changes have not been exercised through live HSP.

Further local checkpoint at source `41df47f`: full integration passed **64/64**, 8 files, no skips (152.70 s), and payment/proof browser subset passed **4/4** (41.1 s). A parallel unit invocation timed out on a three-process delivery verification under concurrent heavy suites (147 passed/1 timed out); the unchanged checks were rerun with explicit bounded subprocess and test timeouts, and the next unit suite passed **154/154**. Current independent worker-settlement hardening remains in progress, so these are not final combined-release results. No new code is claimed live.

At local source `2abb754` and immediately preceding commits: lint and typecheck passed; **139/139 unit tests** passed. A fee-estimate error object was reproduced as allowing DONE; after the fix, three targeted fee-unavailable scenarios refused before signing. Isolated institution policy/endpoint hardening passed six local process tests; old profiles require reprovisioning. External API rejects unsupported payment fields rather than silently ignoring them. Full integration rerun is pending; no live test or external publication is implied.

The subsequent full local integration run passed **59/59 across 8 files, no skips**, in 100.49 s. Comparison expansion and independent-proof authority-scope work remain ongoing; rerun after changes. The source is still local and distinct from owner-reported live execution.

At local source `200235c`, the full integration suite passed **52/52 across 8 files**, no skips (76.42 s). This includes S1/S5/S5b after canonical decimal correction, generated isolated profiles, separate-worker veto, read-only recovery, a separate external client and the controlled receiving-policy comparison. The preceding combined unit run passed **136/136**, lint and typecheck passed; repeat after later modifications before treating that count as final. The controlled comparison used mock HSP/anvil, not real institutions or a claim that native HSP lacks controls. See [comparison](./CONTROLLED_COMPARISON.md), [recovery](./RECOVERY.md), [delivery](./DELIVERY.md) and [external client](./INTEGRATION_CLIENT.md).

The independent [Sepolia receipt check](./S1_RECEIPT_CHECK.md) confirms successful Transfer of 500051 raw and an AuthorizationUsed event for the owner-reported transaction. HSP safe status, full v2 proof and HSK anchor remain owner-reported until actual artifacts are reconciled. Current local commits have not been pushed and are not live evidence.

Latest tested source: **`2dc996964c94091c8d6caf0cef44c930456aa124`**, the fee-inclusive reservation correction. Base release: `248ea5a62bbcf2973a8f69d17f86d4609248115d` (security/proof implementation `efd8656e7b0e6bad8c5a065abae0c7332917f866`, preceded by `baf07c8` and `02a1a2b`). This report is a subsequent documentation-only commit. No real mainnet write or current genuine HSP payment was performed from this laptop.

**Final review found and fixed an additional real debit-accounting gap:** a nominal USD 0.50 purchase could complete under a USD 0.50 daily cap despite a larger raw quote including fees. Daily revalidation and transactional binding now reserve the full stablecoin debit, rounded up at configured face value. The regression now refuses before signing; atomic resize/rollback and concurrent exact-debit accounting also pass. Per-purchase nominal limits and separate institutional fee/slippage caps remain explicit; this is not market-price accounting. Legacy v1 fee accounting is not retroactively certified.

Environment: Windows PowerShell, Node **24.22.3**, pnpm **10.28.0**, Anvil/Foundry **1.5.1**, Solidity **0.8.36**, Vitest **5.1.1**, Playwright **1.65.1**, system Chrome. Times below are IST (UTC+05:30), 26 Nov 2026. Foundry was added to PATH; Windows browser/demo subprocesses also used the installed pnpm executable on PATH. No dependency versions were changed.

| Command / run | Actual result | Evidence / qualification |
|---|---|---|
| `pnpm lint` | Passed; 285 files checked | Last source check around 19:21 IST, no errors/warnings |
| `pnpm typecheck` | Passed, root + browser projects | Includes live coordinator profile and portable browser verifier |
| `pnpm test` | **115 passed**, 17 files, no skips | Fee follow-up run 19:41 IST, 6.21 s; supersedes 114/114. Earlier milestones 102/106 remain historical |
| `pnpm test:int` | **42 passed**, 5 files, no skips | Final fee-inclusive/error-path rerun 84.00 s; supersedes 41/41. Includes payer/payee/institution freezes, issuer/withdrawal, concurrent exact debit, privacy, consent, isolated profile, tampering and lost-response recovery |
| `FOUNDRY_OFFLINE=false pnpm contracts:test` | **40 passed**, no failures/skips | Initial offline attempt could not find solc. Provisioned the pinned 0.8.36 compiler; actual tests then passed. Three invariants each ran 64 × 64 calls; fuzz digest test ran 256 cases. Contract source unchanged |
| `pnpm web:build` | Passed | Production Vite build, also rebuilt by browser launchers |
| Static build | Passed | UI/static launcher built with `VITE_STATIC=1` and relative base |
| `pnpm test:e2e` final local rerun | **63 passed, 19 fixture/static-only skips**, no failures | 14.4 min. Supersedes the earlier run with one immediate-count loading-skeleton failure; the zero-banner predicate was retained and synchronized |
| Chip regression rerun | **1 passed** | 27.2 s including startup; corrected loading synchronization, no new skip or relaxed predicate |
| Final delivery browser subset (`ui`, `chip`, `copy-style`, `proof-bundle`) | **10 passed, 2 fixture-mode skips** | 1.4 min, production sandbox; both human approval drawers, S2 refusal, freeze/unfreeze, regulator view, bilingual chip and portable proof |
| Static `evidence`, `links`, `proof-bundle` | **18 passed**, no skips | 2.0 min; historical snapshot consistency, internal/asset links, sources/explorers and browser tamper rejection. Known private-repo/BUIDL access exceptions remain explicit owner gates |
| `pnpm demo:isolated --once --proof-out apps/web/public/proof-bundles/sandbox.json` | **DONE; independent RPC verification passed** | Actual fresh local execution through two worker OS processes and coordinator; simulated anvil/mock HSP |
| `pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json` | **8/8 offline checks passed** | Does not assert independent live-chain evidence; the separate saved execution verification report includes the actual local RPC checks |
| `pnpm release:scan` | No tracked-file findings; configured-secret history check **unavailable** | 1,397 tracked/staged files at scan; this laptop had zero configured secret values. This is not approval to publish unknown historical credentials. Owner must run on the VM and review history/older HSP fixtures |

The initial full browser invocation had one loading-race failure; after correction, a complete rerun passed all 63 applicable cases. The 19 ordinary-suite skips are existing static/fixture-only cases, not skipped payment/privacy regressions. Relevant snapshot/link tests ran separately.

Remote CI 45838378958 (private CI run 45838378958), source `a77dc88`, passed lint/types/contracts/unit/integration/build and ordinary E2E, but failed one timing-group colour sample on Institutions (four timing cases passed, one failed). Final CI remains open while the sampler-readiness correction is verified. Its timeout and actual luminance requirements are retained; no test is skipped or changed to informational. Read the [workflow](https://github.com/agdanish/travelpass-public/actions/workflows/ci.yml) for current remote status; this report does not invent a future outcome.

## Measured simulated evidence

[Sanitized bundle](../../apps/web/public/proof-bundles/sandbox.json) and [execution/verification measurements](../../apps/web/public/proof-bundles/sandbox.json.verification.json) were generated by actual isolated execution. Generated-file SHA-256: `e51d135762a7d6dd48a19165c5829cd13972e22fb5947e9d7965d694ad1b8b8a` (LF JSON bytes; the bundle's canonical integrity hash is newline-independent).

One sample after local deployment/bootstrap: **1,991 ms** from S1 start to DONE with mock HSP and auto approvals. Actual receipt gas: **428,554** for clearance/attest, **82,623** for simulated token settlement and **131,935** for settlement anchoring. Per-transaction gas price and wei cost are in the report. These are anvil measurements, not live/mainnet latency, throughput, HSK/USD pricing or a production cost estimate.

The browser navigation stress run observed a longest task of **389 ms** and zero measured scan stutter across 62 transitions. This does not substitute for payment throughput or real-GPU certification.

## Evidence generations and release state

- Historical v1: actual HSP QA smoke/scenario receipts, HSK testnet deployment/records and Ethereum Sepolia settlements remain preserved. They are not relabelled as v2 or mainnet.
- Current v2: tested security controls, separate-process consent, sanitized portable proof and independent local-chain verification. The isolated live coordinator entry point is implemented but has not been exercised with real credentials.
- Mainnet: no `deployments/177.json`, deployment receipt or successful source-verification evidence is asserted.
- Judge access/submission: repository private at inspection; public BUIDL returned 404, with dashboard state unverified. Video deferred by owner. No customer/pilot claim.

See [requirement traceability](./TRACEABILITY.md) and [remaining gates](./GATES.md). Passing local tests is not a completed submission or a promise of first place.

## Final continuation gate, 27 Nov 2026

All results are from code revision `f05ec11` on Windows with Node 24.22.3, pnpm 10.28.0 and Foundry 1.5.1. The later commits up to the checkpoint change only CI configuration and documentation, plus an unexecuted-in-CI measurement script. Everything is local (anvil plus mock HSP); none of it is a live run.

| Gate | Command | Result |
|---|---|---|
| Lint, typecheck | `pnpm lint && pnpm typecheck` | clean |
| Production build | `pnpm build` (typecheck, contracts build, web build) | pass |
| Unit | `pnpm test` | **300/300** (42 files) |
| Integration | `pnpm test:int` | **87/87** (13 files, 0 skips) |
| Contracts | `pnpm contracts:test` | **41/41** (incl. invariants and regulator hold) |
| Browser, default project | `pnpm test:e2e` | **63 passed**, 19 skipped |
| Browser, static project | `playwright test -c playwright.ui.config.ts --project static` | **78 passed**, 1 skipped |
| Publication export | `pnpm release:export --out <tmp>` | PASS: 0 secret findings, 0 broken links |

**Skip classification:**

- The 19 default-project skips are static-site-only specs (`evidence`, `links`, the live-mode `chip` case), each guarded by `test.skip(project !== "static")`. All of them pass in the static project.
- The 1 static skip is `transition.spec.ts:304` (`the receipt is a live-only page`). It passes in the default project.
- No test is skipped in both projects, and no security, payment or privacy test is skipped.
- CI previously ran only the default project. It now also runs the static project and the export check (`829d116`).

**Live-evidence re-check:** `scripts/recheck-live-evidence.ts` re-verified 27/27 recorded HSP QA settlements on a public Sepolia RPC ([report](../research/live-evidence-recheck-2026-11-27.json)).

**Integration latency** (`scripts/measure-integration.ts`, 4 runs, local, accelerated mock settlement, auto approvals): submission p50 2 ms, terminal decision p50 1.27 s ([report](../research/integration-latency-2026-11-27.json)). This is prototype overhead only, not a live or production figure.

**Remote CI:** see the cloud continuation gate below.

## Cloud continuation gate, 27–28 Nov 2026 (T56–T59)

Run in a Linux cloud container with Node 22.23.5, pnpm 10.28.0, Foundry 1.5.1 and solc 0.8.36 (official binary, SHA-256 checked). Everything is local (anvil plus mock HSP), except read-only public RPC reads for the budget and preflight evidence.

| Gate | Result |
|---|---|
| Lint, typecheck, production build | clean, pass |
| Unit | **326/326** in the private repository (adds signer transport 17, ledger capability 3, rehearsal preflight 3, deployment history 1, tree digest 2) |
| Integration | **87/87** (13 files, 0 skips), including the process-level transport test with replay after a signer restart |
| Contracts | **43/43** |
| Browser, default project | **63 passed**, 19 project-scoped skips (bundled Chromium through `PW_EXECUTABLE_PATH`) |
| Browser, static project | **78 passed**, 1 project-scoped skip |
| Publication export | PASS: 0 findings, 0 broken links |

### Independent reproduction from the sanitized export (T59)

1. Two independent `pnpm release:export` runs at `48edb94` produced the same tree digest, `eda852c0…46ad24` (706 files, clean source).
2. The export was committed as a fresh single-commit repository and cloned. `pnpm release:digest --dir <clone>` printed the same digest.
3. From the clone alone: `pnpm install --frozen-lockfile`, lint, typecheck and `pnpm build` passed; unit **302/302**, contracts **43/43**, integration **87/87**.

The clone's unit count is lower than the private repository's by exactly the excluded owner tool tests (`publication-export.test.ts`, 24 tests). Any reviewer can repeat steps 2–3 on the published repository and compare the digest with the one the owner's export prints.

**Remote CI:** run 50 (private CI run 46064526584) on `handover/2026-11-27` at `11ebc2c` concluded **success** on GitHub-hosted `ubuntu-latest` (Node 24). Every stage passed: install, lint, typecheck, contracts, unit, integration, web build, the default browser project, the timing and scene-lifecycle group, the static project and the sanitized export check. This is the first remote CI result for this branch.

## Autonomous closure gate, 28 Nov 2026 (T60–T64)

Revision `c905f1c`, Linux cloud container, Node 22.23.5, pnpm 10.28.0, Foundry 1.5.1 and bundled Chromium through `PW_EXECUTABLE_PATH`. Everything is local; there are no live payments, deployments or chain writes.

| Gate | Result |
|---|---|
| Lint, production build (typecheck, contracts, web) | pass |
| Unit | **329/329** (48 files) |
| Integration | **103/103** (17 files, 0 skips). New: anchor-recovery 7, recovery-matrix 7, sandbox-signer 1, baseline-comparison 1 |
| Contracts | **43/43** |
| Browser, default project | **63 passed**, 19 project-scoped skips. `pnpm demo` now signs through the separate signer process. |
| Browser, static project | **78 passed**, 1 project-scoped skip |
| Publication export | PASS: 0 findings, 0 broken links. Tree digest `d0b7e90b…13496` (717 files, clean source `c905f1c`) |

The skip classification is unchanged; no test is skipped in both projects. **Flake root-caused and fixed (T65).** Remote CI run 54 timed out in the crash-restart recovery test, and an earlier local run had one transient isolated-test failure. Running `recovery-matrix` after `scenarios.test.ts` reproduced the timeout, and the bounded stage trail showed it hung at deployment on a fresh anvil. Cause: viem's shared nonce manager caches nonces per (address, chain id). Every local anvil reports chain 31337, so a second anvil in the same process received a gapped nonce and its transaction never mined. `walletFor` now gives each local anvil RPC URL its own nonce manager; public chains are unchanged. The test harness's anvil readiness probe is now bounded, and the crash test uses a free port with an overall deadline. After the fix, the reproducing pair passed twice, and the full suites pass: unit 329/329, integration 103/103.

**Remote CI after T65:** run 56 (private CI run 46087038398) at `ba1deb7` concluded **success**, with every stage passing: install, lint, typecheck, contracts, unit, integration, web build, the default browser project, the timing and scene-lifecycle group, the static project and the export check. Runs 54 and 55, before the fix, failed only in the crash-restart test described above.

## Final competitive closure gate, 28 Nov 2026 (T66–T73)

**Private repository at `0280f8d`:** unit **337/337** (52 files), integration **109/109** (19 files, 0 skips), contracts **45/45**, lint and typecheck clean, export PASS. **Remote CI run 58 (private CI run 46095813785) at `0280f8d`: success on every stage**, including both browser projects, the timing group and the export check.

**Automated clean-environment reproduction (`pnpm release:reproduce`).** This is an automated check, **not** an independent human reproduction. The sanitized export was committed as a fresh single-commit repository and cloned into an empty directory.

- `--ci` at `2363760` (export digest `0a4fae0e…`): every `run:` step of `ci.yml` passed in the clone. That covers install, lint, typecheck, Foundry build and tests, unit 313 (the export excludes the owner tool's 24 tests), integration 108/108, web build, the default browser project, the timing group and the static project. The export check is skipped there, as in CI.
- The same run's `--flagship` step found a **real defect**: `demo:isolated --once --proof-out` never supplied the owner-approver address, so its own verification failed. T73 fixed this.
- `--flagship` at `0280f8d` (export digest `6810b75e…`, which matches the digest the export printed): install, build, unit, contracts, the isolated-topology S1 with on-chain verification (29/29 checks, v4), offline re-verification, tamper rejection, the CLI example proof and the external API client in a separate process all passed.

**Scoped hostile review (three AI review agents, read-only).** These are not independent human reviews. Findings and fixes:

- Registry-admin role abuse: T66.
- Verifier downgrades, unsigned fields, an unsigned observation block, approval expiry and offline expectation flags: T68.
- Recovery racing a live flow, unfenced claims, a blind second write after an uncertain one, unauthenticated audit work, and sandbox DNS rebinding and owner-key placement: T69.
- Overstated or misattributed claims and an unequal experiment: T70.

The experiment now includes a careful baseline. It catches payloads changed after approval, which narrows TravelPass's claimed differentiation to the institutional cases.

## Live compatibility gate, 28 Nov 2026 (T74–T79)

**Three kinds of evidence, kept separate:**

| Evidence | Where | What it covers |
|---|---|---|
| Owner's OCI rehearsal R0–R9 (external, owner-run; one approved HSP QA payment) | `b4c0071` | Flow `01a22230…ed71`: three human approvals (pre-sign and pre-submit `human (terminal)`, plus the owner device at the separate signer); HSP `payment-safe`; Sepolia tx `0xbfa1…d563` (500051 raw); HSK attest `0xb08e…925b` and settle `0xe03d…6fde`. Signer audit `ok`, 1 matched, 0 unexplained. **v4 bundle 30/30**, exit 0 (SHA-256 `932ac15d…edad`, kept private). Cloud read-only confirmation: record Settled with the matching tx and amount, nonce consumed, both HSK receipts `success`, Sepolia receipt `verified`. |
| Owner's OCI step D (external, owner-run testnet writes; approved by the owner) | `28f357a` → `4aa38f4` | New Registry `0xf74B…1Df5` and Ledger `0xD37f…A069` on chain 133; 8 seed transactions; preflight `ledgerCountersignedSettlement: true`, `ready: true`; S1 21/21 against the archived anchor. Cloud read-only re-check: both deploy receipts `success`, capability true, 2 institutions × 2 agents, regulator key set, 0 records. |
| Owner's OCI step C (external, owner-run) | `b4b930b` | Fresh testnet preflight at block 36,340,438: `ready: true`, exit 0, with all four roles funded (Hangang 0.00254 against 0.00210 needed). Existing deployment: exit 2 with `LEDGER_INCOMPATIBLE`, as expected. |
| Owner's OCI step B (external, owner-run; output reviewed in session) | `b4b930b` | `oci:preflight` WARN, exit 0. `settlement:check` `verified` via `fallback-1` (cross-source-receipts-root). Historical S1 bundle (SHA-256 `afa3e3e3…91e4`): offline `proof:verify` exit 0, and **anchored `proof:verify` 21/21**, exit 0, trust anchor `deployments/133.json`. No payment. |
| Owner's OCI reproduction (external, owner-reported) | `b370492` | Unit 337/337, contracts 45/45, external 2/2; nine flagship gates; S1 DONE; spending audit 1/0; offline proof verified; tamper rejected. Anchored historical S1 20/21: only `settlement-receipt` failed. |
| Cloud-session local gate (automated) | `cc7d44e` and later | Unit **359/359** (55 files); integration **110/110** (19 files, 0 skips). Includes the new pruned-primary anchor-recovery test and a portable-verifier regression: pruned primary plus fallback gives `settlement-receipt` ok via `cross-source-receipts-root`; pruned primary alone gives `receipt-unavailable`. Lint and typecheck clean; sanitized export **PASS** (0 findings, 0 broken links, after removing one link into the private handover folder that the export check caught). |
| Live read-only checks on public RPCs | this session | `pnpm settlement:check` and `pnpm oci:preflight` verify the historical S1 receipt on public Sepolia, through the primary or `fallback-1` (cross-source-receipts-root). The fresh testnet preflight is ready. HSK testnet chain 133 and mainnet chain 177 confirmed. |

**Remote CI (automated):**

- Runs 59 (private CI run 46129401055) (`b43e272`) and 60 (private CI run 46130225771) (`3290de4`) passed lint, typecheck, contracts, unit and integration.
- Both failed at the e2e step: Playwright's web server (`pnpm demo`) did not report healthy within 180 s, and printed no output.
- `pnpm demo` starts healthy here in 6–8 s on Node 22 and on Node 24.22.3 (CI's major version), also right after a full integration run. The local default e2e project passed its first 11 tests before it was stopped to free CPU.
- Hardening: the anvil readiness probe in `ensureAnvil` had no timeout, so a port that accepted connections but never answered would hang startup without output. It is now bounded, and the e2e web server's stdout and stderr are shown in CI logs.
- **Run 61 (private CI run 46131368914) (`cde8a97`), with that change:**
  - The web server started, and the default browser project and the timing group **passed**: 77 passed, 1 skipped (project-scoped).
  - Lint, typecheck, contracts, unit and integration passed again.
  - The run failed on one `@timing` assertion in the static project (`nav-stress`): `/audit` needed a main-thread task over the 150 ms budget on every visit (160, 152 and 154 ms). `apps/web`, `e2e` and `playwright.ui.config.ts` are byte-identical to green run 58, so this is runner timing variance at the budget's edge, not a regression.
  - The budget was **not** relaxed, and no test was skipped.
  - A re-run of the failed job (attempt 2, 10:16 UTC) was **never assigned a runner**: it failed in 3 s with no steps, no log and no check output. That is a GitHub-side condition, possibly the private-repository Actions minutes or spending limit (Settings → Billing), not a test result. The cloud session did not retry it again.
  - Markdown-only pushes do not trigger CI (`paths-ignore: **/*.md`).
  - Runs 62 (private CI run 46142091486) (`b4b930b`) and 63 (private CI run 46142758872) (`8dfe412`) also ended within 4 s with no runner assigned, as did the re-run. Remote CI is blocked by this GitHub-side condition until the owner checks the repository's Actions usage or spending limit. The local gate and the owner's OCI evidence are unaffected, and are reported separately.


## Criterion-driven engineering gate, 29 Nov 2026

**Local gate at the merge of all agent work:** unit **375/375**; integration **114/114** (22 files, 0 skips); lint and typecheck clean; sanitized export **PASS**. Contracts unchanged since the last 45/45 run.

**New measured evidence.** All of it is local anvil with mock HSP, never live:

- **Benchmarks** (`pnpm bench`, [report](./BENCHMARKS.md)): signer concurrency safety held; v4 proof verification takes 26 ms offline and 56 ms on-chain; anchor recovery executes in 28 ms; about 0.30 HSK of gas per settled payment; with every process capped at a 384 MiB heap, the topology peaked at 682 MiB.
  - It found a real bug: concurrent payments bypassed STRUCTURING. Fixed in `1362a15`, with a regression test that fails without the fix.
- **Controlled comparison** ([report](./CONTROLLED_COMPARISON.md)): 15 scenarios across 3 arms. TravelPass adds about 1.7 s and 0.30 HSK per payment over the baselines. Only TravelPass handled veto, revocation, signer identity, clearance lifetime, replayed consent, regulator deny, anchor recovery and tamper-evident institutional evidence.
- **Agent autonomy** ([matrix](./AUTONOMY_MATRIX.md)): registry discovery, deterministic supplier scoring and bounded negotiation, in an opt-in `PROCURE` flow. 10/10 cases ended as expected. No LLM ran; every rationale is deterministic and labelled.
- **Separated deployment** ([deployment](./DEPLOYMENT.md)): one container per role, with per-link TLS and PSK tunnels, no host ports, a read-only root and no capabilities. The Docker run passed 53/53: S1 DONE, proof 29/29, tampered proof rejected, audit 1/0, cross-role isolation proven, stop-a-role fails safe, backup and restore verified.
  - Limits: one host, one daemon, one administrator; no HSM or MPC.
- **Security** ([guarantee matrix](../security/GUARANTEE_MATRIX.md)): 17 threats classified. F1 (two signatures for one clearance) is fixed in `7405fdb`; F2–F6 are recorded with proposed fixes.

**Remote CI** is still blocked GitHub-side (no runner assigned; see above).

## Final sprint gate, 29 Nov 2026 (F2, F3, F4 closed)

**At `a1e658c`:** `pnpm install --frozen-lockfile` OK; lint and typecheck clean (including apps/web).

| Gate | Result |
|---|---|
| Unit | **397/397** |
| Integration | **126/126** (22 files, 0 skips) |
| Contracts | **45/45** (source unchanged since the 28 Nov testnet deployment) |
| Web build | OK |
| Controlled comparison | 2/2 |
| `demo:isolated --once` | DONE |
| `topology:compose-test` (Docker, one container per role) | **57/57**, no residue |
| Sanitized export | **PASS** |

Security fixes:

- **F2**, signed step-up: EIP-712 `StepUpApproval` by the principal, verified by both institutions and by the isolated signer; nonces persisted; v5 bundle. v2–v4 are unchanged.
- **F3**, admin separation: a separate `OPERATOR_TOKEN`; the coordinator token is limited to orchestration, and its refusal and void commands are checked by the institution.
- **F4**, cross-operator receipt corroboration by default; `insufficient-corroboration` fails closed. The read-only Sepolia check verifies both S1 payments.

**Remote CI:** the workflow file is unchanged since T59, which ran jobs through run 61 (28 Nov 09:37 UTC). Every run since 28 Nov 10:16 UTC ends in 3–5 s with no runner assigned. This is GitHub-side (account or repository Actions availability), not the code.

## Release-freeze gate, 29 Nov 2026 (F5–F8 closed)

**At `b41bf4f`**, integrated code with F1–F8:

| Gate | Result |
|---|---|
| Install, lint, typecheck | OK, clean |
| Unit | **416/416** |
| Integration | **134/134** (23 files, 0 skips) |
| Contracts | **45/45**; `contracts/src` and the artifacts are byte-identical to the 28 Nov testnet deployment |
| Web build | OK |
| `demo:isolated --once` | DONE, proof verified |
| `topology:compose-test` | **72/72**, including the vendor container and the coordinator-no-vendor-key checks; no residue |
| Sanitized export | **PASS** (secret scan clean) |

The fixes:

- **F5:** the owner approver is committed in the principal-signed mandate; `assurance: full | partial | failed` with exit codes 0 / 2 / 1.
- **F6:** durable cross-day exposure.
- **F7:** a separate vendor signing process.
- **F8:** signed institutional decision provenance.

Remote CI is still unavailable (GitHub-side, no runner); results are local only.
