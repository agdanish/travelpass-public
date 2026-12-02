# Eligibility and submission checklist (2 Dec 2026)

**Status legend:** **DONE** (evidence in the repo) · **OWNER** (needs the owner; agents may not do it) · **PENDING** (waiting on an earlier step) · **UNVERIFIED** (no agent could check it; the owner must).

**Where the rules come from:**
- `docs/research/official-recheck-2026-11-28.md`: official DoraHacks Details, Q&A and Luma pages, re-read live on 28 Nov with verbatim quotes.
- `docs/release/OFFICIAL_CRITERIA_TRACEABILITY.md` "Final closure (30 Nov)": re-read 30 Nov.
- `docs/handover/COMPETITION_CLOSURE_2026-12-01.md` §6 and `docs/handover/FINAL_SESSION_HANDOVER.md` §1, §9–§11.

No agent has re-read the official pages since 30 Nov, and organizer updates govern. The owner should glance at the Details and Q&A pages once before submitting.

## Hard gate first

> **HSK mainnet deployment is DONE (2 Dec 2026).** TravelPassRegistry `0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9` and ComplianceLedger `0x5442BB241037057Ea47B2D5f1512413857C1e53d` on chain 177, deployed from commit `b02322b` ([`deployments/177.json`](../../deployments/177.json)); manifest entry `e09-mainnet-run` is `verified`. The official rule: "Teams selected for the demo must deploy their smart contracts to HSK Chain Mainnet" and "Winning teams must deploy their projects on HSK Chain mainnet to claim a prize."
>
> Q18 says mainnet is **not** required to *submit*, and testnet is allowed. The mainnet S1 (AI-driven, HSP QA payment), S2 refusal and S3 cancellation ran on 2 Dec ([2 Dec live evidence](../proof/live-2026-12-02/README.md)). Both mainnet contracts are source-verified on Blockscout (2 Dec; the earlier HTTP 413 was resolved).

## A. Competition rules

| # | Requirement (source) | Status | Evidence / action |
|---|---|---|---|
| A1 | Submit before **3 Dec 2026 04:00 UTC** (13:00 KST, 09:30 IST); "The organizers will reject late submissions." (recheck: Deadline) | **OWNER** | Internal target 2 Dec 22:00 IST. Leave about 3 h for upload and checks (handover §10) |
| A2 | Track 2: Agent Payments & A2A Settlement, using HSP (payment mandate, wallet signing, gateway execution) (Tracks page; OFFICIAL_CRITERIA_TRACEABILITY) | **DONE** (technical fit) | README "Track 2 mapping"; `packages/hsp` (8 MCP tools, 7 exercised live); A2A v1.0 terms; `prepare_payment` → `finalize_payment` → `submit_payment` |
| A3 | Pick one track (Luma). Q26 allows both, so the sources conflict (recheck: One-track rule) | **OWNER** | Select **Track 2 only** (owner instruction, handover §1) |
| A4 | Deploy the project's smart contract on HSK Chain (Track 2 text) | **DONE** (testnet and mainnet) | `deployments/133.json`: Registry `0xf74Ba092…1Df5`, Ledger `0xD37f5c71…A069` (chain 133), used by the 28 Nov and 2 Dec testnet runs. `deployments/177.json`: Registry `0xa4fcc817…38c9`, Ledger `0x5442BB24…e53d` (chain 177) |
| A5 | **HSK mainnet** for demo-selected teams and prizes (Details; Luma) | **DONE** (2 Dec) | See hard gate. Contracts deployed and one functional payment, one refusal record and one cancellation run on mainnet |
| A6 | HSP QA payments with HSK mainnet contracts are acceptable for evaluation (Q25, Q30) | **DONE** (design matches) | Settlement on Sepolia via HSP QA; clearance, refusal and countersigned settlement on HSK mainnet (2 Dec) |
| A7 | HSP attribution: `merchant_name` equals the team's reporting name (recheck §3 item 4) | **UNVERIFIED** | `HSP_MERCHANT_NAME` is enforced non-empty; fixtures and `docs/PROOF.md` use "TravelPass". The owner confirms the exact team name on the dashboard |
| A8 | Remote presenters "must attend at their assigned time to retain their demo slot"; Seoul attendance prioritized (Details, 30 Nov) | **OWNER** (if selected) | `docs/release/REMOTE_PRESENTATION.md`; FC-21 |
| A9 | Bonus: "officially recommended products" (list **unpublished**) (Details) | **UNVERIFIED** | Uses HSP MCP, x402 v2, EIP-712/EIP-3009, HSK contracts. Whether any of these count is unknown; FC-20 asks the organizers |
| A10 | Judging dimensions: completeness, logical clarity, technical rationality, practical implementability (Q12); demo selection: completeness, technical maturity, innovation (Details). No weights published | Informational | Internal score 68/100 (`RUBRIC.md`), not the organizers' formula |

## B. Submission materials

The form asks: "Please provide a demo video and a Git link so we can better understand the project." Q31: "Submit the Git repository, demo video, and basic project information would be enough." No pitch deck is required.

| # | Item | Status | Evidence / action |
|---|---|---|---|
| B1 | BUIDL entry exists (BUIDL 51746) | **UNVERIFIED** | `docs/MEMORY.md` (24 Nov): draft under Track 2, "Under Review", placeholder text. **`https://dorahacks.io/build/51746` returned 404 on 28 Nov** (`GATES.md`, handover §9). The owner must open it logged in and confirm it exists, is under Track 2 and is editable |
| B2 | Basic project information (title, tagline, description, team) | **DONE** (text) / **OWNER** (paste) | `docs/submission/DORAHACKS_SUBMISSION.md`. Use the MAINNET-ENHANCED evidence paragraph (filled 2 Dec) |
| B3 | **Git link** that judges can open | **DONE (2 Dec); refresh pending owner approval** | Source repo `agdanish/travelpass` stays **private**. The sanitized export is published at the **new** public repo https://github.com/agdanish/travelpass-public; a newer export awaits the owner's digest approval. Plan (`docs/release/PUBLIC_RELEASE_PLAN_2026-12-02.md`); never flip the private repo. The export stands alone (fixed in `db69ca0`; Linux clean-room run 2 Dec 07:15 UTC) and includes `docs/submission/*` and `docs/evidence-catalogue/*`; it is published only after the owner approves its digest |
| B4 | **Demo video** URL | **OWNER · NOT DONE** | Script `docs/submission/DEMO_SCRIPT_3MIN.md`. Gates G1–G4 passed on 2 Dec, so record Tape M. No length limit is published; plan for ≤ 3:00 |
| B5 | Website / Pages | **DONE (2 Dec)** | Live at https://agdanish.github.io/travelpass-public/. `pages.yml` runs only on a public repo's `main` (`pnpm site:build`). Optional per Q31, but `#/judge` is the fastest judge path |
| B6 | All links open logged out | **PENDING** (on B3–B5) | Open repo, video, `#/judge` and `#/proof` in a private window (FC-26) |
| B7 | README CI badge | **OWNER** | It points at the private repo (U1). Repoint it to the public repo, or drop it |
| B8 | README BUIDL link `https://dorahacks.io/build/51746` | **UNVERIFIED** | Same as B1 (U2) |
| B9 | Submit, screenshot and save the confirmation | **OWNER** | FC-06 |

## C. Claims and evidence integrity (rules from the owner's directive)

| # | Requirement | Status | Evidence |
|---|---|---|---|
| C1 | No fabricated evidence; every claim classified live / historical / simulated / pending | **DONE** for this package | Manifest `docs/release/evidence/manifest.json` (after the 2 Dec live-run ingest: 18 items, 45 entries: 38 verified, 6 partial, 1 pending). `pnpm evidence:check` OK on 2 Dec with LF line endings; on a Windows checkout with `core.autocrlf=true` it reports 3 SHA-256 mismatches (CRLF only; the committed blobs match). Per-claim catalogue: Agent G's `docs/evidence-catalogue/EVIDENCE_CATALOGUE.md` |
| C2 | 28 Nov live evidence labelled as pre-hardening | **DONE** | Manifest `*-r28-historical` limitations; README; JUDGE_GUIDE; all files in `docs/submission/` |
| C3 | No "mainnet", "AI-driven live", "fresh run", "live receiving veto" claims without evidence | **DONE** at `f50e57a` + this branch | `CRITERIA_CLOSURE_2026-12-02.md` §3–4; fixes listed in the commit for this branch |
| C4 | Owner safety boundaries: no signing, paying, deploying, publishing or submitting without the owner's typed approval | **Kept** | This package changed docs only; nothing was pushed, published or submitted |

## D. Optional live evidence that changes the text (not required to submit)

| Gate | Status at writing | Owner action |
|---|---|---|
| G1 live S1 on the current release (`s1-testnet` → `audit` → `proof`) | **DONE** (2 Dec): testnet S1 settled, proof 31/31 full; mainnet S1 settled, proof 31/31 full | None ([live evidence](../proof/live-2026-12-02/README.md)) |
| G2 mainnet | **DONE** (hard gate above) | None. Both mainnet contracts source-verified on Blockscout (2 Dec) |
| G3 live S2 (payer institution's deny-list refusal) and S3 (coordinator cancellation) | **DONE** (2 Dec) on mainnet and testnet: S2 refused `DENYLIST_BENEFICIARY` with a refusal record on each ledger; S3 refused `PAYEE_MISMATCH`, no ledger record. Neither is the receiving-institution veto, which is shown by tests only | None |
| G4 AI-driven live payment | **DONE** (2 Dec): mainnet S1 and `ai-procure-testnet`, each `payment-safe`, proof 31/31 full. Gemini turned the objective into six bounded fields and the deterministic ranker picked the same supplier from them that the default weights pick | None |
| G5 published full-assurance bundle | **DONE** in the repository: [`mainnet-s1-ai-bundle.json`](../proof/live-2026-12-02/mainnet-s1-ai-bundle.json), v4, 31/31 full, verified with the CLI on the VM, from a clean clone and by a 2 Dec audit run on another machine | Anonymously reachable in the public repository (B3) |

## E. Cannot be verified by any agent (owner must check)

1. Whether BUIDL 51746 exists and is under Track 2 (404 on 28 Nov).
2. The exact team name, compared with `HSP_MERCHANT_NAME`.
3. Whether the organizers changed any rule after 30 Nov (deadline, mainnet timing, video length, bonus list).
4. Whether the public explorer links still resolve. From the agent host on 2 Dec, `pnpm ledger:check --network hsk-testnet` failed with "fetch failed" (no RPC reachable). The 28 Nov links were last re-read independently on 27–28 Nov; the 2 Dec bundles were verified on a different machine and network using public RPCs.
5. Demo-slot logistics (online slot, time, attendance).
