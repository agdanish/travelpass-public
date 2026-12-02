# TravelPass evidence catalogue

Status on 2 Dec 2026, 04:45 UTC; the evidence classes, section 1.3 and section 3.3 were updated after the 2 Dec live runs ([live evidence](../proof/live-2026-12-02/README.md)). Section 2 is the earlier 04:07–04:20 UTC recheck. Every TravelPass claim is listed below with the evidence behind it, the evidence class, the file in this repository, a public explorer link and a command anyone can run without credentials. The rule is simple: **nothing in this catalogue is stronger than its evidence class.**

The machine-readable source is the [evidence manifest](../release/evidence/manifest.json) (`pnpm evidence:check` after the 2 Dec live-run ingest: 18 items, 45 entries, 38 verified, 6 partial, 1 pending). This catalogue adds the evidence classes judges asked for, links every public transaction, and records a fresh read-only recheck of all of them ([RPC_RECHECK_2026-12-02.json](./RPC_RECHECK_2026-12-02.json)). For a step-by-step anonymous check, see [VERIFY_ANONYMOUSLY.md](./VERIFY_ANONYMOUSLY.md).

## Evidence classes

| Class | Meaning |
|---|---|
| **LIVE-FRESH** | A live run of the final, hardened release (after the 29 Nov fixes F2–F8) on public chains. Recorded on 2 Dec 2026 on HSK testnet and HSK mainnet (P1–P5; [live evidence](../proof/live-2026-12-02/README.md)). |
| **LIVE-HISTORICAL** | Genuine public-chain transactions from an earlier build, before the 29 Nov hardening. They are real, but they do not show that the current code works live. Sub-labels: **v1** (25 Nov, first single-process version, superseded `d9090db` contracts), **S1** (26 Nov, before owner approvals existed, `d9090db` contracts), **R28** (28 Nov isolated-topology rehearsal, current contracts, build `b4c0071`). |
| **SIMULATION** | Local anvil chain, mock HSP rail or synthetic bundle. Real signatures and transactions inside a simulated world; never public-chain evidence. |
| **TEST** | Automated tests, or a recorded offline model run. No payment. |
| **PENDING** | Not executed. No hash, result or status is claimed. |

**OWNER-REPORTED** marks a figure that only the owner can reproduce today because its input is not in this repository (the 28 Nov v4 proof bundle, the 26 Nov v2 bundle, the signer's spending-audit output, the HSP gateway's `payment-safe` status). The public transactions behind those runs are third-party checkable; the check counts are not.

## 1. Claims and evidence

Explorer bases: Sepolia `https://sepolia.etherscan.io/tx/<hash>`, HSK testnet `https://testnet-explorer.hskchain.net/tx/<hash>`, HSK mainnet `https://hsk.blockscout.com/tx/<hash>`. Commands run from a clone after `pnpm install --frozen-lockfile` (see [VERIFY_ANONYMOUSLY.md](./VERIFY_ANONYMOUSLY.md)).

### 1.1 Settlement and ledger (what a judge can check on chain)

| # | Claim | Class | Artifact | Public explorer | Anonymous verification |
|---|---|---|---|---|---|
| C1 | One HSP QA payment of exactly 500,051 raw USDC (0.50 USDC including the fee) settled on Ethereum Sepolia through the isolated topology, 28 Nov 12:46:36 UTC | LIVE-HISTORICAL (R28) | Manifest E07 `e07-r28-historical`; [JUDGE_GUIDE](../release/JUDGE_GUIDE.md) | [Sepolia `0xbfa1…d563`](https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563) | `pnpm settlement:check --tx 0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563 --token 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 --payer 0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5 --pay-to 0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7 --value 500051 --nonce 0x656ce7757a0c9b8d52b10fd02c148745440bfaa010edbc28b1102c90dbaccd0e` |
| C2 | Both institutions co-signed the clearance of that payment on HSK testnet before the payer signed (clearance 12:45:20, settlement 12:46:36) | LIVE-HISTORICAL (R28) | Manifest E04 `e04-r28-historical` | [HSK `0xb08e…925b`](https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b) | `pnpm exec tsx scripts/verify-recorded-clearance.ts --flow-id 01a22230-1a7e-7dcb-a8ed-cce08170ed71` (recovers both signatures from the `attest` calldata and matches the registered signers) |
| C3 | The receiving institution countersigned the settlement; the HSK ledger record is `Settled` and names the Sepolia transaction and amount | LIVE-HISTORICAL (R28) | Manifest E10 `e10-r28-historical` | [HSK `0xe03d…6fde`](https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde); [ledger `0xD37f…A069`](https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069) | `pnpm ledger:check --network hsk-testnet` (record `0x18a6b67c…` `Settled`, 0.500051 USDC). The `Settled` event in `0xe03d…` carries `settlementTxHash = 0xbfa1…d563`, `tokenTotalRaw = 500051` |
| C4 | The 28 Nov payment's v4 proof bundle passed 30/30 checks with `pnpm proof:verify`; the signer's spending audit found 1 matched debit and 0 unexplained | LIVE-HISTORICAL (R28), **OWNER-REPORTED** | Manifest E06/E11 `*-r28-historical` (integrity `932ac15d…`) | (the transactions in C1–C3) | **Not reproducible by a third party yet:** the bundle is owner-held and not in this repository. Publishing it (after the owner's review) makes `pnpm proof:verify --file <bundle> --network hsk-testnet --principal-signer <address>` runnable by anyone |
| C5 | The historical S1 payment of 500,051 raw settled on Sepolia, 26 Nov 15:34:24 UTC | LIVE-HISTORICAL (S1) | Manifest E07/E08 `*-s1-historical`; [S1_RECEIPT_CHECK](../release/S1_RECEIPT_CHECK.md); [S1_SEPOLIA_RECEIPT.json](../release/S1_SEPOLIA_RECEIPT.json) | [Sepolia `0x946f…7f5c`](https://sepolia.etherscan.io/tx/0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c) | `pnpm settlement:check --tx 0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c --token 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 --payer 0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5 --pay-to 0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7 --value 500051 --nonce 0xf20560a5ac72723ab99921103166d2b22fdc6ed17970b3794550cfa506027a92` |
| C6 | The S1 clearance was co-signed by both registered institution signers on the (now archived) HSK testnet ledger | LIVE-HISTORICAL (S1) | Manifest E04 `e04-s1-historical`; [S1_HSK_CLEARANCE_CHECK.json](../release/S1_HSK_CLEARANCE_CHECK.json) | [HSK `0x1932…cde0`](https://testnet-explorer.hskchain.net/tx/0x19326a2f43afc588446608a6b99919a40bcc0aafc3b8554b0ed855cf568ecde0) | `pnpm exec tsx scripts/verify-recorded-clearance.ts --flow-id 01a2187d-e578-79eb-9494-c81139efbca9` (output matches the committed JSON) |
| C7 | The S1 record was settled on that ledger and names the Sepolia transaction | LIVE-HISTORICAL (S1) | [S1_HSK_LEDGER_OBSERVATION.json](../release/S1_HSK_LEDGER_OBSERVATION.json); this recheck | [HSK `0xe509…f808`](https://testnet-explorer.hskchain.net/tx/0xe509ae700fb8c93fdd85ec537dcbc86e4f826b7a2edb2e7a2d2d5b9061edf808) (located on 2 Dec; it was not cited in the repository before) | Explorer, or `eth_getTransactionReceipt` on `https://testnet.hsk.xyz`: the `Settled` event carries `settlementTxHash = 0x946f…7f5c`, `tokenTotalRaw = 500051` |
| C8 | The S1 v2 bundle passed 21/21 with the current verifier against the archived trust anchor (assurance partial) | LIVE-HISTORICAL (S1), **OWNER-REPORTED** | Manifest E03/E11 `*-s1-historical` (integrity `afa3e3e3…`) | (C5–C7) | Not reproducible by a third party: the bundle is owner-held |
| C9 | The first version made 6 scenario payments (S1 ×3, S5, S5b ×2) with clearance and settlement on HSK testnet, plus 20 `hsp:smoke` payments, all `payment-safe`, on 25 Nov | LIVE-HISTORICAL (v1) | [docs/PROOF.md](../PROOF.md); [apps/web/public/proof.json](../../apps/web/public/proof.json); [docs/proof/hsp-receipts.json](../proof/hsp-receipts.json); [27 Nov recheck](../research/live-evidence-recheck-2026-11-27.json) | Transaction links in [docs/PROOF.md](../PROOF.md); the full list with blocks is in [RPC_RECHECK_2026-12-02.json](./RPC_RECHECK_2026-12-02.json) | `pnpm exec tsx scripts/recheck-live-evidence.ts` (27 Sepolia receipts: amounts, parties, `AuthorizationUsed`) |
| C10 | The first version recorded live refusals on HSK testnet with no payment: `DENYLIST_BENEFICIARY`, `PAYEE_MISMATCH`, `AGENT_FROZEN` and `STRUCTURING` ×2 (plus `EXPIRED` and `USER_DECLINED` ×3 voids) | LIVE-HISTORICAL (v1, single process, superseded contracts) | [RPC_RECHECK_2026-12-02.json](./RPC_RECHECK_2026-12-02.json) `hskLedgerEvents` | e.g. [deny-list refusal `0xa050…2045`](https://testnet-explorer.hskchain.net/tx/0xa050211f34640dea534cc86243c81eeaaccc31a80c68852cd418b97f4e7e2045), [payee mismatch `0x4baf…ddd9`](https://testnet-explorer.hskchain.net/tx/0x4baf407a57cd62a8315a6ffab22cb4cdce9a7b1dc923afc0574626702d76ddd9); [archived ledger `0x5442…e53d`](https://testnet-explorer.hskchain.net/address/0x5442BB241037057Ea47B2D5f1512413857C1e53d) | Explorer. These were produced by the first, single-process version; they do **not** show the current isolated topology's refusal paths (see P2, P3) |
| C11 | Current contracts are deployed on HSK testnet from commit `28f357a` (registry `0xf74B…1Df5`, ledger `0xD37f…A069`); the superseded `d9090db` pair stays as a historical trust anchor | LIVE (HSK testnet deployment) | [deployments/133.json](../../deployments/133.json); [archived deployment](../../deployments/history/133-0x5442bb241037057ea47b2d5f1512413857c1e53d.json); manifest E18 | [registry tx](https://testnet-explorer.hskchain.net/tx/0xc5b806f029641c9197259d4dc39f23e2576ffa586d422605ce373aba7d2ff7ed), [ledger tx](https://testnet-explorer.hskchain.net/tx/0xb49c64d0e9727540d1cbf8fcbaddc8552f0b3c4665105d39f9237335b602c969) | Explorer: the receipts' `contractAddress` equals the addresses in the deployment files (rechecked 2 Dec). Not source-verified |
| C12 | Fresh S1 attempts on the current release (1–2 Dec, generations 0–3) were cleared and then voided before any payment | LIVE (current release), **attempts only, no payment** | [RPC_RECHECK_2026-12-02.json](./RPC_RECHECK_2026-12-02.json) `hskLedgerEvents` | Voids: [`0x5d6f…88d8`](https://testnet-explorer.hskchain.net/tx/0x5d6f39aeb80e24c04b9fa8c27b5b99f563802b4085f719de1521474688ab88d8), [`0x8535…7fa9`](https://testnet-explorer.hskchain.net/tx/0x853506293d75612ee2e644c1c5da3be663b3653213f12847db72d749a7497fa9), [`0xb826…5677`](https://testnet-explorer.hskchain.net/tx/0xb826fd914974ae2f919cb0fa7353e6e5629500717042f0b83ac8a4537e1c5677), [`0x3214…4a42`](https://testnet-explorer.hskchain.net/tx/0x3214097a467aa7fa7110b6480961c44bedec4349e317d9d26a28372cebbf4a42) | `pnpm ledger:check --network hsk-testnet` (records 2–5 `Voided`). They show the fail-closed lifecycle refusing to pay on expiry; they are **not** a completed fresh run |

### 1.2 Design properties (tests, simulation, offline model runs)

| # | Claim | Class | Artifact | Anonymous verification |
|---|---|---|---|---|
| C13 | The AI only proposes; it cannot sign, pay, approve, set an amount or choose a payee. Genuine Gemini and Qwen runs (offline, no payment) | TEST (offline model execution) | Manifest E01 `e01-gemini-run`, `e01-local-model-run`, `e01-deterministic`; [Gemini run](../release/AI_SCENARIOS_GEMINI_RUN.json), [local model run](../release/AI_SCENARIOS_LOCAL_MODEL_RUN.json), [deterministic run](../release/AI_SCENARIOS_DETERMINISTIC.json) | `pnpm evidence:check` re-derives each file's SHA-256 and scenario summary; `pnpm test` |
| C14 | Only the separate payer-signer process holds the payer key and signs only after its own checks and an owner approval | TEST; LIVE-HISTORICAL (R28 SIGNED event, OWNER-REPORTED) | Manifest E06; `test/integration/signer-boundary.test.ts` | `pnpm vitest run --project integration test/integration/signer-boundary.test.ts test/integration/spending-audit.test.ts`; `pnpm demo:isolated --once` |
| C15 | The receiving institution can refuse before the payer signs | TEST (local only) | Manifest E05 `e05-tests`; `test/integration/scenarios.test.ts` | `pnpm test:int` |
| C16 | A tampered proof bundle fails verification, even with a recomputed integrity hash | SIMULATION + TEST | Manifest E12; [sandbox bundle](../../apps/web/public/proof-bundles/sandbox.json) | `#/verify` or `#/judge` tamper demo in the browser; `pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json --accept-partial` (10/10 checks, assurance partial) |
| C17 | Settled-but-unanchored payments are recovered without paying again | TEST | Manifest E13; `test/integration/anchor-recovery.test.ts` | `pnpm test:int` |
| C18 | Paired comparison: two single-party baselines paid where TravelPass refused, in six institutional cases | SIMULATION (mock HSP rail) | Manifest E15; [CONTROLLED_COMPARISON](../release/CONTROLLED_COMPARISON.md); [BASELINE_COMPARISON.json](../release/BASELINE_COMPARISON.json) | `pnpm vitest run --project integration test/integration/baseline-comparison.test.ts` |
| C19 | Operational measurements and security guarantee matrix | SIMULATION / TEST | Manifest E16, E17; [BENCHMARKS](../release/BENCHMARKS.md); [GUARANTEE_MATRIX](../security/GUARANTEE_MATRIX.md) | Read; `pnpm bench` reproduces locally |

### 1.3 Formerly pending (P1–P6 recorded on 2 Dec 2026)

Full hashes, flows and the controller's checks are in the [2 Dec live evidence](../proof/live-2026-12-02/README.md) and [RUNS.json](../proof/live-2026-12-02/RUNS.json). Payments are HSP QA (test USDC on Sepolia); HSK records the clearance, refusal and countersigned settlement, not the token transfer.

| # | Claim it would support | Class today | Manifest slot | How it lands |
|---|---|---|---|---|
| P1 | Fresh S1 on the hardened release: HSP `payment-safe`, clearance, countersigned settlement, spending audit 1/0, proof bundle `assurance: full` | **LIVE-FRESH** (2 Dec, HSK testnet 133): settled; [proof bundle](../proof/live-2026-12-02/testnet-s1-bundle.json) v4, 31/31 full | `e02/e03/e04/e06/e07/e08/e10/e11-current-release-run` (verified) | Ingested with `pnpm evidence:ingest` (section 3) |
| P2 | Live S2: the paying side refuses under the regulator deny-list (`DENYLIST_BENEFICIARY`), no payment | **LIVE-FRESH** (2 Dec): refused before the payer signed on testnet ([`0x3ea8…8267`](https://testnet-explorer.hskchain.net/tx/0x3ea829eef9745078c5d1ab4d630027846f71dbb7f8fd8bcce032e910221b8267)) and on mainnet ([`0x7aa4…23d7`](https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7), signed by the paying side's institution HANGANG-KR) | `e04-live-s2-denylist-refusal`, `e04-mainnet-s2-refusal` (verified) | Section 3.3. Not the receiving-institution veto: E05 stays TEST |
| P3 | Live S3: the coordinator cancels a manipulated order (`PAYEE_MISMATCH`), no payment | **LIVE-FRESH** (2 Dec): cancelled before the payer signed on testnet and on mainnet; coordinator cancellation, no ledger record ([RUNS.json](../proof/live-2026-12-02/RUNS.json) is its artifact) | `e02-live-s3-cancellation` (verified, testnet) | Section 3.3 |
| P4 | A live HSP payment whose supplier selection used a model's answer (AI-driven payment) | **LIVE-FRESH** (2 Dec): Gemini `gemini-3.5-flash-lite` turned the objective into six bounded fields and the deterministic ranker picked the vendor Kowloon from them (the supplier the default weights also pick) on testnet ([bundle](../proof/live-2026-12-02/testnet-ai-bundle.json), 31/31 full) and in the mainnet S1 (P5); model records in [`ai-procure-mainnet.json`](../proof/live-2026-12-02/ai-procure-mainnet.json) and [`ai-procure-testnet.json`](../proof/live-2026-12-02/ai-procure-testnet.json) | `e01-live-payment-model` (verified, testnet) | Section 3.3 |
| P5 | HSK mainnet: contracts on chain 177, clearance and countersigned settlement, portable proof | **LIVE-FRESH** (2 Dec): [`deployments/177.json`](../../deployments/177.json) from `b02322b`; `payment-safe`, 500101 raw on [Sepolia `0xf659…f829`](https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829); clearance [`0xc853…9a16`](https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16) and countersigned settlement [`0x07cc…58ac`](https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac) on 177; audit 1/0; [proof bundle](../proof/live-2026-12-02/mainnet-s1-ai-bundle.json) v4, 31/31 full, verified on the VM, from a clean clone and on a different machine and network | `e09-mainnet-run` (verified) | Ingested with `pnpm evidence:ingest` (section 3) |
| P6 | Blockscout source verification on mainnet | **VERIFIED** (2 Dec 2026): TravelPassRegistry (09:00:54 UTC) and ComplianceLedger (09:30:57 UTC) are both source-verified on hsk.blockscout.com | none (cited in prose with the Blockscout link) | Owner-approved `scripts/verify-blockscout.ts` run for the ledger |
| P7 | Publication of the 28 Nov v4 bundle (turns C4 from OWNER-REPORTED into third-party reproducible) | **PENDING** (the 2 Dec bundles are published; P1, P4, P5) | none needed: the E11 entry already carries its integrity hash | Owner review, then publication |
| P8 | External developer reproduction, human security review, practitioner interviews | **PENDING** | `e16-external` | Owner-led |

## 2. Independent validation, 2 Dec 2026 (read-only)

Run at 04:07–04:20 UTC from a workstation with no keys. Full per-transaction output: [RPC_RECHECK_2026-12-02.json](./RPC_RECHECK_2026-12-02.json).

**Endpoints.** Sepolia: `https://ethereum-sepolia-rpc.publicnode.com`, `https://ethereum-sepolia.gateway.tatum.io` (both pinned defaults) and `https://1rpc.io/sepolia` (added because the pinned `sepolia.gateway.tenderly.co` was unreachable from the checking network); all returned `eth_chainId` `0xaa36a7`, head 12,254,501. HSK testnet: `https://testnet.hsk.xyz`, `eth_chainId` `0x85`, head 36,498,891.

**Result: 47 of 47 recorded transactions found, receipt `status 0x1`, 0 mismatches against the repository's records, 0 disagreements between Sepolia operators, every block hash equal to the served header.**

| Transaction | Chain | Block | Block time (UTC) | What the receipt shows |
|---|---|---|---|---|
| `0x946f…7f5c` S1 settlement | 11155111 | 12,217,391 | 2026-11-26 15:34:24 | USDC Transfer `0xBdBA…5ff5 → 0x0653…BEC7` 500,051; `AuthorizationUsed` nonce `0xf205…7a92`; same receipt from 3 operators |
| `0x1932…cde0` S1 clearance | 133 | 36,260,292 | 2026-11-26 15:34:00 | `Cleared` record `0xb4b3…e9b3` on ledger `0x5442…e53d` |
| `0xe509…f808` S1 ledger settle | 133 | 36,260,392 | 2026-11-26 15:37:20 | `Settled` record `0xb4b3…e9b3`, settlementTxHash `0x946f…7f5c`, 500,051 |
| `0xbfa1…d563` R28 settlement | 11155111 | 12,230,126 | 2026-11-28 12:46:36 | USDC Transfer `0xBdBA…5ff5 → 0x0653…BEC7` 500,051; `AuthorizationUsed` nonce `0x656c…0e`; same receipt from 3 operators |
| `0xb08e…925b` R28 clearance | 133 | 36,341,632 | 2026-11-28 12:45:20 | `Cleared` record `0x18a6…0612` on ledger `0xD37f…A069` |
| `0xe03d…6fde` R28 countersigned settle | 133 | 36,341,750 | 2026-11-28 12:49:16 | `SettlementCountersigned` + `Settled` record `0x18a6…0612`, settlementTxHash `0xbfa1…d563`, 500,051 |
| `0xc5b8…ed7`, `0xb49c…969` current deployment | 133 | 36,340,551 / 36,340,553 | 2026-11-28 12:09:18 / :22 | `contractAddress` = registry `0xf74B…1Df5` / ledger `0xD37f…A069` |
| `0x3d8a…4b7`, `0xf805…2f8` archived deployment | 133 | 36,209,303 / 36,209,305 | 2026-11-25 11:14:22 / :26 | `contractAddress` = registry `0xa4fc…38c9` / ledger `0x5442…e53d` |
| 6 v1 scenario settlements + 12 v1 HSK clearance/settle | both | 12,209,953–12,210,167; 36,214,047–36,215,494 | 2026-11-25 13:52–14:40 | amounts 500,051 / 500,101 ×2 / 2,000,201 / 300,061 ×2; every `Settled` event names its Sepolia transaction |
| 20 `hsp:smoke` settlements | 11155111 | 12,209,061–12,209,702 | 2026-11-25 10:47–13:01 | amounts 10,002 / 10,003 as recorded |

**Ledger state** (`ComplianceLedger.getRecord`, read-only): current ledger `0xD37f…A069` holds 5 records: `0x18a6…0612` Settled 500,051 (R28), and the four 1–2 Dec attempts `0x8c6b…562d`, `0xa3eb…924d`, `0x4b99…8135` (Voided `TRAVEL_RULE_INVALID`) and `0xbf63…ecb6` (Voided `EXPIRED`). Their record ids equal `keccak256("travelpass:record:" + flowId)` of the generation 0–3 flows `01a232c5…`, `01a23318…`, `01a2338b…`, `01a234c0…`. Archived ledger `0x5442…e53d` holds 16 records: 7 Settled (v1 ×6 and S1), 5 Refused, 4 Voided.

**Repository commands, same session:**

| Command | Result |
|---|---|
| `pnpm settlement:check` with the C1 arguments | `evidence: verified`, receipt from `primary`, binding `cross-source-receipts-root`, all five checks true, exit 0 (`fallback-1` tenderly unreachable at start) |
| `pnpm settlement:check` with the C5 arguments | same: `verified`, `cross-source-receipts-root`, exit 0 |
| `verify-recorded-clearance.ts --flow-id 01a2187d…` | five checks true; output identical to `docs/release/S1_HSK_CLEARANCE_CHECK.json` apart from `checkedAt` |
| `verify-recorded-clearance.ts --flow-id 01a22230…` | five checks true; digest `0x25de…e22b` |
| `pnpm ledger:check --network hsk-testnet` | 5 records: Settled 1, Voided 4 (unchanged at 04:49 UTC) |
| `pnpm exec tsx scripts/recheck-live-evidence.ts --fallback-rpc-urls https://ethereum-sepolia.gateway.tatum.io,https://1rpc.io/sepolia` | `{"total":27,"ok":27,"failed":[]}`, every receipt from `primary` with binding `cross-source-receipts-root` (04:51 UTC, about 45 minutes) |
| `pnpm settlement:check` with the C1 arguments but `--value 500050` | `"ok": false`, `"evidence": "logs-invalid"`, exit 1 |
| `pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json` | 10/10 checks, `assurance: partial`, exit 2; with `--accept-partial` exit 0 |
| `pnpm evidence:check` | OK: 18 items, 44 entries (25 verified, 6 partial, 13 pending) |

**Not run:** `pnpm proof:verify --onchain` on the historical bundles (C4, C8): they are not in this repository. On the sandbox bundle it is impossible (its anvil chain no longer exists); `--accept-partial` is used only there, as documented in [PROOF_BUNDLES](../security/PROOF_BUNDLES.md).

### Discrepancies found and how they were handled

1. `pnpm evidence:check` failed on Windows checkouts (`core.autocrlf=true`): the three AI evidence digests are of the LF files Git stores. Fixed: the check hashes the LF form (commit `T56`, test added).
2. The reproduction command in [S1_RECEIPT_CHECK](../release/S1_RECEIPT_CHECK.md) stopped working after the 28 Nov redeploy (it searched only the current ledger, in one `eth_getLogs` range the RPC now refuses). Fixed: it searches every committed deployment in 5,000-block spans; both flows verify again.
3. The S1 ledger settlement transaction `0xe509…f808` was never cited; it is now (C7).
4. The 30/30 (R28) and 21/21 (S1) proof results and the 1/0 spending audit are owner-reported; this catalogue labels them so.
5. The 25 Nov first-version ledger already holds live refusal records (C10). They are first-version, single-process results on superseded contracts, so they are catalogued, not promoted. The **current** topology's live refusals are the 2 Dec runs (P2, P3).
6. On chain, the void reason of generations 0–2 is `TRAVEL_RULE_INVALID`; the operator handover lists the coordinator-level reasons (consent invalid, expired). The coordinator maps those to the ledger code `TRAVEL_RULE_INVALID`; no evidence is affected.
7. The controller's `s2-testnet` stage text calls S2 a "receiving-institution veto" signed by "the receiving institution (HANGANG-KR)". In every recorded flow HANGANG-KR is the **sending** institution, and S2 is the regulator deny-list on the paying side. The manifest slot (P2) is labelled correctly; the stage text is not changed here because the installed controller release is fixed until the owner upgrades.
8. The controller's evidence pack filled a missing HSP status with `payment-safe`. Fixed: it now writes `not recorded by the controller`.

## 3. Ingesting fresh results (testnet and mainnet)

### 3.1 S1 runs: controller output to manifest

1. On the VM the controller's `evidence-pack` stage (after `independent-verify`) builds `~/tp-deploy/report/evidence/owner-run-testnet.json` and, after mainnet, `owner-run-mainnet.json` (`buildOwnerRun` in [stages-finish.ts](../../scripts/lib/deploy/stages-finish.ts)). Only recorded stage outputs and the exported proof bundle feed it: `s1-<net>` (flow id, HSP status, HSK transactions), `proof-<net>` (bundle file, SHA-256, version, assurance, checks), `audit-<net>` (matched, unexplained). It then runs `pnpm evidence:ingest --input <file> --dry-run`; a refusal stops the controller with `evidence-rejected` and changes nothing.
2. The owner reviews the file (it holds hashes, addresses and counts, no keys) and hands it to the agent, together with the proof bundle if it is to be published.
3. On the work branch: `pnpm evidence:ingest --input owner-run-testnet.json --dry-run`, then without `--dry-run`. Ingest refuses all-zero placeholders, contracts that differ from `deployments/<chain>.json`, a missing settlement or clearance, a failed proof, and `verified` unless assurance is `full`, every check passed and the audit is at least 1 matched with 0 unexplained (otherwise it is written as `partial`). It fills **only** the entries whose `ingest` equals the run's `kind`, never a historical entry, then validates the whole manifest like `pnpm evidence:check`.
4. Review the diff, run `pnpm evidence:check`, rebuild the web app (`#/judge` renders the manifest at build time; no frontend change) and commit.
5. In this catalogue: move P1 (or P5) from PENDING to **LIVE-FRESH**, add the explorer links and the `settlement:check` command for the new settlement, and record the result of `pnpm proof:verify --file <published bundle> --network hsk-testnet --principal-signer <address> --owner-approver <address>`.

For mainnet, `kind: "mainnet"` requires `deployments/177.json` to exist first; the entry must name chain 177 contracts and at least one chain 177 transaction.

### 3.2 Input format

[owner-run.example.json](../release/evidence/owner-run.example.json) shows the shape (all-zero placeholders, refused as is): `kind`, `releaseCommit`, `executedAt`, `flowId`, `hspStatus`, `recordId`, `transactions[]` (`settlement` on Sepolia, `clearance` and `countersigned-settlement` on 133 or 177), optional `contracts`, `settlementAsset`, `proof {version, assurance, checksPassed, checksTotal, sha256}`, `spendingAudit {matched, unexplained}`, `status`.

### 3.3 Live S2, live S3 and the AI-driven payment (manual slots)

`buildOwnerRun` packages the S1 run only, and `evidence:ingest` requires a settlement, so these three results are entered by hand after review. On 2 Dec all three slots were filled and are `verified`, and a mainnet S2 slot (`E04/e04-mainnet-s2-refusal`) was added. The procedure was:

| Slot | Fill from | Fields to set |
|---|---|---|
| `E04/e04-live-s2-denylist-refusal` | controller `s2-testnet` outputs (flow id, `REFUSED`, reason `DENYLIST_BENEFICIARY`, provenance kind, `noSignature`, `noHspCalls`, `noBalanceMovement`) and its HSK transactions | `status` (verified only if the refusal transaction is on chain and all three "no" checks are true), `releaseCommit`, `executedAt`, `chainId: 133`, `flowId`, `recordId`, `transactions` (the refusal as kind `other` on 133, plus the clearance if any), `contracts` + `contractsSource: deployments/133.json`, `spendingAudit {matched: 0, unexplained: 0}` if the audit was read |
| `E02/e02-live-s3-cancellation` | controller `s3-testnet` outputs (`REFUSED`, reason `PAYEE_MISMATCH`) | as above; if the cancellation left no ledger record, `transactions` stays empty and the entry needs a committed, reviewed artifact link (for example a sanitized copy of the stage output under `docs/release/`, added to the export allowlist) before it can be `verified` |
| `E01/e01-live-payment-model` | `ai-procure-testnet` outputs (`modelDriven: true`, response model and id, selected vendor) plus its own S1-shaped settlement, clearance and proof | the same fields as a P1 entry. Only `verified` with `modelDriven: true` and a full-assurance proof; a payment without verified AI provenance stays out of this slot |

After editing, `pnpm evidence:check` must pass: it refuses a pending entry with any hash, a `verified` entry without transactions or a public artifact, a commit-less non-historical entry, a mismatched contract, a chain 177 transaction outside an `hsk-mainnet` entry, and any secret-shaped string.

**Proposed, not implemented:** a generic `kind: "refusal-testnet"` for `evidence:ingest` (refusal transaction required, settlement forbidden, `spendingAudit.matched` must be 0) and an `ai-payment-testnet` kind that reuses the S1 shape plus `modelDriven`, with `buildOwnerRun` extended to S2, S3 and `ai-procure`. It would touch the controller installed on the VM, so it is left until after the deadline.
