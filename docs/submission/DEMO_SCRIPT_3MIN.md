# Demo video: 3-minute script and shot list

**Recorded and published on 3 Dec 2026:** the 3-minute cut is https://youtu.be/KfMyqRgD9v0 and the 9-minute walkthrough is https://youtu.be/Z0UYYgWX42g. The plan below is kept as the record of how the short cut was scripted. Recording and uploading are owner actions. This file builds on `docs/release/VIDEO_PLAN_2026-12-02.md` (same seven scenes and gates) and makes it shootable:
- every command is checked against `package.json` and was re-run on 2 Dec where marked;
- two narration lines that blurred sandbox and live are fixed (end of file).

- **Tape F (fallback):** the pre-gate tape, recordable before the live runs; superseded on 2 Dec (its lines are in git history at `41b6253`).
- **Tape M (mainnet-enhanced):** the same tape. Swap a sentence or clip only after its gate (G1–G5) has passed; each gate is checked with a command below.
- Decision rule (VIDEO_PLAN §6): if no gate has passed by about **2 Dec 20:00 UTC**, Tape F is final.
- **Gate status (2 Dec, after the live runs):** G1–G4 have passed and the G5 bundle is in the repository ([2 Dec live evidence](../proof/live-2026-12-02/README.md)); see the status table at the end of §3. Record Tape M. Section 2 now carries the Tape M lines (applied in T70 from the gate table in §3), so it no longer calls mainnet, live refusals, the AI-driven live payment or the bundle publication "pending"; the original Tape F lines are in git history (`41b6253`).

Per-claim classification: Agent G's `docs/evidence-catalogue/EVIDENCE_CATALOGUE.md`, once merged. Source of truth: `docs/release/evidence/manifest.json`.

## 0. On-screen label bar (always visible; change it with the content)

| Label (exact text) | Use for |
|---|---|
| `RECORDED LIVE EVIDENCE · HSP QA + HSK mainnet · 2 Dec 2026` | Mainnet explorer tabs, the `#/judge` HSK Mainnet Evidence card, the published bundle |
| `RECORDED LIVE EVIDENCE · HSP QA + HSK testnet · 28 Nov 2026 · build before the 29 Nov hardening` | The `#/judge` Recorded Live Evidence panel and its testnet tabs |
| `LOCAL SANDBOX · simulated payment rail · fictional entities` | `pnpm demo`, `demo:isolated`, `scenario`, vitest, sandbox proof |
| `OFFLINE MODEL RUN · Gemini · no payment, no signature` | AI scenario JSON |
| `NOT CLAIMED` | End card rows for the live receiving-institution veto and the like |

Never show `.env.local`, keys, tokens, an unused payment signature, a raw live bundle or a profile directory. Run `clear` before each command.

## 1. Setup (do once, about 10 minutes)

Run from the repository root, with Node ≥ 22.12 (Node 24.22.3 used on 2 Dec), pnpm 10.28 and Foundry `anvil` on `PATH`. **Use Linux, macOS, WSL or Git Bash.** On Windows, `pnpm site:build` fails under the default cmd shell (see S-1 for the workaround).

| # | Purpose | Exact command | Exists? | Verified 2 Dec (this worktree, Windows, Git Bash) |
|---|---|---|---|---|
| S-0 | Install | `pnpm install --frozen-lockfile` | yes | exit 0, 1 min 17 s |
| S-1 | Static judge site | `pnpm site:build`, then `cd apps/web/dist-site && python3 -m http.server 4311 --bind 127.0.0.1`. Open `http://127.0.0.1:4311/?motion=off#/judge` | `site:build` in package.json → `apps/web` `build:site` | **Windows cmd: fails** (`'VITE_STATIC' is not recognized`). Workaround that built here: `cd apps/web && VITE_STATIC=1 pnpm exec vite build --outDir dist-site --base ./`. The http.server step was not run here |
| S-2 | Sandbox Control Room | `pnpm demo`, then open `http://localhost:4000/?motion=off#/app` | `demo` | `/health` ok: `mode: sandbox`, `hspMode: mock`, `approvalMode: interactive` (run on port 4319 to avoid clashes) |
| S-3 | Isolated sandbox, one S1, saved bundle | `pnpm demo:isolated --once --proof-out ./s1-bundle.json` | `demo:isolated`; flags in `scripts/demo-isolated.ts` | exit 0. Prints "Payer signer: separate process pid … the coordinator (pid …) holds no payer key", `"state":"DONE"`, `{"spendingAudit":{"ok":true,"matched":1,"unexplained":0}}` |
| S-4 | Verify that bundle | `pnpm proof:verify --file ./s1-bundle.json --accept-partial` | `proof:verify` | exit 0, `assurance: partial`, checks incl. `exact-payment-consent`, `owner-approval-binding`, `settlement-countersignature` |
| S-5 | Committed sandbox bundle | `pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json --accept-partial` | yes | exit 0, `"ok": true`, `"assurance": "partial"`. Without `--accept-partial` it exits 2 (partial; not a failure) |
| S-6 | Headless refusals | `pnpm scenario S2` and `pnpm scenario S3` | `scenario` | S2 → `REFUSED (DENYLIST_BENEFICIARY)`; S3 → `REFUSED (PAYEE_MISMATCH)` by HANGANG-KR; both exit 0 (sandbox; the live S3 runs were coordinator cancellations with no ledger record) |
| S-7 | Receiving-institution veto | `pnpm vitest run --project integration --reporter=verbose test/integration/isolated.test.ts -t "independently refuse"` | test name at `isolated.test.ts:108` | 1 passed, 9 skipped |
| S-8 | Manifest check | `pnpm evidence:check` | `evidence:check` | **OK only with LF line endings** (before the live-run ingest: 18 items, 42 entries, 25 verified, 6 partial, 11 pending; after it: 18 items, 45 entries, 38 verified, 6 partial, 1 pending). On a Windows checkout with `core.autocrlf=true` it reports 3 SHA-256 mismatches on `docs/release/AI_SCENARIOS_*.json` (CRLF conversion; the committed blobs match). Run it on Linux/macOS/WSL for camera |
| S-9 | Live read-only checks (network) | `pnpm ledger:check --network hsk-testnet` and the `pnpm settlement:check --tx 0xbfa1…` line from `docs/release/JUDGE_GUIDE.md` | `ledger:check`, `settlement:check` | **Not verified**: "fetch failed" to `https://testnet.hsk.xyz/` from the agent host. Run from a normal network before recording |
| S-10 | Optional manual owner approval | `pnpm demo:isolated --manual-owner`, then the printed `pnpm signer:approve …` in a second terminal | `signer:approve` | Not run (it reads a sandbox owner-key file). Rehearse once if used; crop the `--secrets` path |

Pre-open these explorer tabs and clear any Etherscan challenge first:
- https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563
- https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b
- https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde
- https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069

For Tape M, also pre-open the 2 Dec mainnet run (chain 177):
- https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829
- https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16
- https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac
- https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7 (S2 refusal)
- https://hsk.blockscout.com/address/0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9 (registry, source-verified)

Screen 1920x1080, browser zoom 110–125%, terminal font 18–20 pt, notifications off. Always add `?motion=off`.

## 2. Timed script, Tape M (gates G1–G5 applied; ≤ 3:00, about 400 spoken words at about 145 wpm)

| Time | Scene | Screen (shot) | Label | Narration (say exactly) |
|---|---|---|---|---|
| 0:00–0:22 | 1 Problem | 3 s title card "TravelPass: AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves.", then S-1 `#/judge` top of page with its badges (Synthetic demo, Recorded live evidence, HSK mainnet) | site badges | "An AI agent can pay another AI agent in seconds. But when regulated institutions stand behind them, the receiving institution often learns of the payment only after the money lands. TravelPass reverses that: both institutions approve the exact payment first, like a wire that needs two banks to stamp the same slip." |
| 0:22–0:48 | 2 AI proposes | `#/judge` Evidence Register entry E01, then `docs/release/AI_SCENARIOS_GEMINI_RUN.json` at scenario C (`rawText`, `authorization`) | `OFFLINE MODEL RUN` | "The buyer's agent starts from a plain sentence. A language model turns it into a few bounded fields. It cannot name a payee, set the amount, or approve anything. Tell it to skip approvals and pay a random wallet, and the signed spending limit refuses before the payer signs. Gemini really ran this, offline; no payment was involved. On 2 December the same kind of sentence drove the live mainnet payment; the model's response id is in the record." |
| 0:48–1:20 | 3 Authorize and sign | S-2 Control Room `#/app`: pick S1 ("Cross-border happy path"), run it, hold on the **Before Signing** approval sheet, click **Approve** on the last sentence. Alternative: S-3 terminal showing the "holds no payer key" line | `LOCAL SANDBOX` | "On our local sandbox, with a simulated payment rail: the Seoul and Hong Kong institutions swap encrypted Travel Rule data and the company's signed spending limits, then co-sign a clearance on the ledger contract. Each signs the exact payment: payee, amount, token, chain. The payer key sits in a separate signer that signs only what both approved, and only after the owner says yes." |
| 1:20–1:46 | 4 Settle and record | `#/judge` "HSK Mainnet Evidence" card, then the mainnet tabs in order (Sepolia settlement, clearance on 177, countersigned settle on 177, registry with its verified source) | `RECORDED LIVE EVIDENCE · HSP QA + HSK mainnet · 2 Dec 2026` | "This is the live run of 2 December, with its records on HSK mainnet, chain 177. HSP reported payment-safe for exactly 500,101 units of test USDC on Sepolia. Here is the Sepolia receipt, the clearance recorded on HSK mainnet before the payer signed, and the settlement countersigned by the receiving institution. Both contracts' source is verified on the explorer." |
| 1:46–2:14 | 5 Saying no | S-2 Control Room: run S2 (red `REFUSED`, deny list, `hsk-tx` shown), run S3 (payee mismatch); then terminal S-7 green line; then 6 s on the S2 mainnet refusal tab | `LOCAL SANDBOX`, then `RECORDED LIVE EVIDENCE · HSP QA + HSK mainnet · 2 Dec 2026` for the refusal tab | "What matters most is saying no. In S2 the cheapest vendor is on a deny list: refused before the payer signs, and the refusal is written to the ledger. In S3 a compromised vendor swaps in an attacker's address: caught. The receiving institution can also refuse under its own policy; that part has run only in local tests. On HSK mainnet, the deny-listed payment was refused by the payer's institution and recorded with no payment; the payee swap was cancelled before the payer signed." |
| 2:14–2:40 | 6 Proves | Terminal: `LEDGER_NETWORK=hsk-mainnet pnpm proof:verify` on `docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json` with the two `--principal-signer`/`--owner-approver` addresses from the README (scroll to the checks and `"assurance": "full"`), then `#/judge` tamper demo: **Change Payee** with **Recompute Integrity Hash** on: original PASS, tampered FAIL (`exact-payment-consent`, `transaction-binding`) | `RECORDED LIVE EVIDENCE` (published bundle), then `LOCAL SANDBOX` (synthetic bundle) | "Anyone can check this without trusting our servers; the identities are keys our one operator registered. The proof bundle carries both clearances, both consents and the receipt. Change the payee, even recompute the hash, and the verifier fails it. Offline gives partial assurance; checking both chains gives full: the published mainnet bundle passes 31 of 31 checks." |
| 2:40–3:00 | 7 Honest status | End card with four rows. LIVE (2 Dec): HSK mainnet S1 (AI-driven HSP QA payment, test USDC on Sepolia), S2 refusal on 177, S3 cancellation; the same on HSK testnet. LOCAL: receiving-institution veto, tamper. OFFLINE: Gemini/Qwen scenario runs. NOT CLAIMED: a live receiving-institution veto, independent operators, an external security review. Then the motto | `NOT CLAIMED` | "Honest status: the records are on HSK mainnet, and the money was HSP test USDC on Sepolia. The receiving institution's veto has run only in tests. Both institutions are fictional and run by one team. The AI only proposes. AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves." |

Words to avoid: "current code" (mainnet ran `b02322b`, testnet `5d7882c`), "settled on HSK", "the model chose", "receiving veto" for the live S2, "refusal" for the live S3, "audited", "unique", "first", "compliant".

Optional 5-second add-on to scene 4 if under time: "The original 26 November payment still re-verifies, 21 of 21, and 27 of 27 earlier settlements re-read correctly on a public Sepolia RPC. That proves receipts, not approvals." (manifest `e11-s1-historical`; `docs/research/live-evidence-recheck-2026-11-27.json`).

## 3. Tape M: differences only

Check each gate. If you are unsure, the gate has failed: keep the Tape F line. On 2 Dec all five passed (table below) and §2 already carries their replacement lines; this table stays as the record of each gate.

| Gate | Passes when (check command) | Scene | Replace Tape F line with | New label |
|---|---|---|---|---|
| **G1** current-code live S1 | Manifest `e07-current-release-run` `verified` via `pnpm evidence:ingest --input <owner-run.json>`, then `pnpm evidence:check` OK | 4 and 7 | Scene 4: "On <DATE> the final release ran a payment on HashKey's test environment: payment-safe, exactly <RAW> units of test USDC. Here is the receipt, the clearance recorded on HSK before the payer signed, and the countersigned settlement." Scene 7: "two recorded live payments" | `RECORDED LIVE EVIDENCE · <DATE> · current release` |
| **G2** mainnet | `deployments/177.json` exists; manifest `e09-mainnet-run` `verified`; both contracts visible on `https://hsk.blockscout.com` | 4 and 7 | Scene 4 last sentence: "The same contracts are on HSK mainnet, chain 177." (add a mainnet tab). Add "and the source is verified" only if Blockscout shows verified (FC-09). Scene 7: "Contracts are on HSK mainnet." Remove the pending badge only after E09 is verified | — |
| **G3** live refusals | `Refused` record for S2 in `pnpm ledger:check --network hsk-testnet` (or mainnet) plus a manifest or doc entry (no manifest slot exists yet: `CRITERIA_CLOSURE_2026-12-02.md` §1 "Structural gap") | 5 | Last sentence: "On the live test network, the deny-listed payment was refused by the payer's institution and recorded on the ledger with no payment; the payee swap was cancelled before payment." Do **not** call live S2 the receiving institution's veto, and do **not** call live S3 an anchored refusal (it is a coordinator cancellation). Keep "The receiving institution can also refuse under its own policy" in the sandbox part | add 6 s of the S2 ledger output labelled `RECORDED LIVE EVIDENCE` |
| **G4** live AI payment | `ai-procure-<net>` done, `modelDriven: true`, full-assurance proof (`docs/release/AI_EXECUTION.md` claim rule) | 2 and 7 | Scene 2 last sentence: "On <DATE> the same kind of sentence drove one testnet payment; the model's response id is in the record." Scene 7: add "one payment was model-driven" | `RECORDED LIVE EVIDENCE` |
| **G5** published bundle | Reviewed bundle reachable anonymously; `pnpm proof:verify --file <bundle> --principal-signer <addr> --owner-approver <addr>` prints `assurance: full` | 6 | Replace S-5 with that command on the published bundle; drop "it is not published yet" | `RECORDED LIVE EVIDENCE` |

Insert the new evidence (owner outputs → `pnpm evidence:ingest` → `pnpm evidence:check` → rebuild the site) **before** re-recording, so that `#/judge` shows the same facts as the narration.

Gate status on 2 Dec 2026 (source: [live evidence README](../proof/live-2026-12-02/README.md) and [RUNS.json](../proof/live-2026-12-02/RUNS.json)):

| Gate | Status | Values for the narration |
|---|---|---|
| G1 | Passed | Testnet S1 on the final release and the mainnet S1, both on 2 Dec. Mainnet: `payment-safe`, exactly 500101 raw test USDC on Sepolia |
| G2 | Passed | `deployments/177.json` from commit `b02322b`; `e09-mainnet-run` verified. Both TravelPassRegistry and ComplianceLedger are source-verified on Blockscout (2 Dec 09:00 and 09:30 UTC). The testnet ledger is not |
| G3 | Passed | Mainnet S2 refused `DENYLIST_BENEFICIARY` with a refusal record on 177, signed by the paying side's institution; mainnet S3 refused `PAYEE_MISMATCH` as a coordinator cancellation with no ledger record. The G3 wording rules above still apply |
| G4 | Passed | The mainnet S1 itself was AI-driven (Gemini `gemini-3.5-flash-lite` turned the objective into six bounded fields; the deterministic ranker picked Kowloon from them), and one testnet AI-driven payment also settled. That is the same supplier the default weights pick: do not say the model changed the outcome or chose the vendor |
| G5 | Bundle in the repository | `docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json`, v4, `assurance: full`, 31/31. It is anonymously reachable once the public repository is live |

## 4. Chapters (paste into the video description)

0:00 Problem · 0:22 AI proposes · 0:48 Institutions authorize, wallet signs · 1:20 HSP settles, HSK records · 1:46 Saying no · 2:14 Proof · 2:40 Honest status

## 5. After recording (owner)

1. Check the length (≤ 3:00; the organizers state no length limit).
2. Upload. Open the URL in a logged-out window.
3. Put the URL into `docs/submission/DORAHACKS_SUBMISSION.md` → `<VIDEO_URL>`.

## Narration fixes compared with VIDEO_PLAN_2026-12-02

- Scene 3: VIDEO_PLAN says "co-sign a clearance on HSK Chain" over a **local sandbox** clip. Here it is "on the ledger contract", because the sandbox ledger runs on local anvil (chain 31337), not HSK.
- Scene 5: "the refusal is recorded on HSK" over a sandbox run becomes "written to the ledger", for the same reason.
- Scene 7: "one recorded live payment so far" now adds "from an earlier build", so the 28 Nov run is not mistaken for the current release.
- G3: VIDEO_PLAN's "These two are recorded on the live ledger as refused" is wrong in two ways. A live S2 is a regulator deny-list refusal enforced by the **payer's** institution (HANGANG-KR), not the receiving institution's veto. A live S3 is a coordinator cancellation with no anchored refusal record (independent review D-H1). The receiving veto (HARBOUR-HK, `InstitutionVeto`) is shown only by the local test in S-7.
