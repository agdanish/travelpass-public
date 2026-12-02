# DoraHacks BUIDL 51746: paste-ready submission fields

**Status: prepared text only. Nothing has been submitted or uploaded by this document; the public repository https://github.com/agdanish/travelpass-public and the site https://agdanish.github.io/travelpass-public/ are live (2 Dec).** Prepared 2 Dec 2026 on branch `submission/final-package` (base `f50e57a`). Deadline: **3 Dec 2026 04:00 UTC = 09:30 IST = 13:00 KST**; late submissions are rejected (`docs/research/official-recheck-2026-11-28.md`, Deadline row). Internal target: 2 Dec 22:00 IST.

This file replaces `docs/release/SUBMISSION_DRAFT.md` as the text to paste. The DoraHacks form's exact fields were not visible to any agent (it needs a login; recheck item 6), so the headings below are the usual BUIDL fields. Map them to whatever the form actually shows.

**Rules for the person pasting**
1. Replace every `<PLACEHOLDER>`. Do not submit while one is left: search this file for `<` before pasting.
2. Choose **one** evidence paragraph. Use **MAINNET-ENHANCED**: on 2 Dec it was filled from the live outputs in [`docs/proof/live-2026-12-02/`](../proof/live-2026-12-02/README.md). FALLBACK is kept for reference only.
3. Use only URLs you have opened in a logged-out browser window.
4. Per-claim classification (live, historical, simulated, test) is in Agent G's catalogue, [`docs/evidence-catalogue/EVIDENCE_CATALOGUE.md`](../evidence-catalogue/EVIDENCE_CATALOGUE.md); link it instead of copying from it. The source of truth underneath both is `docs/release/evidence/manifest.json`.

---

## Field: BUIDL name / title

```
TravelPass: the Know-Your-Agent Travel Rule for HSP
```

## Field: Tagline / one-liner (≤ 120 characters)

```
AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves.
```

Longer variant (≤ 200 characters):

```
Agent payments through HashKey HSP where the payer signer signs nothing until both institutions approve the exact transaction, then anchored on HSK Chain with a proof anyone can check.
```

## Field: Track

```
Track 2: Agent Payments & A2A Settlement
```

Select **Track 2 only** (owner instruction; Luma says pick one track, Q26 allows both, so the rules conflict).

## Field: Description (main body)

Paste the four blocks in order: Problem, What TravelPass does, then **one** evidence paragraph, then Honest scope.

### Problem

```
An AI agent can pay another AI agent in seconds through HashKey HSP. HSP gives the payer exact signing, two human approvals and gateway execution. When a regulated institution stands behind each agent, though, the receiving institution has no input before the payer signs. It learns about the payment after the money lands.
```

### What TravelPass does

```
A fictional Korean client's procurement agent buys an EV-battery dataset from a fictional Hong Kong vendor's agent. TravelPass puts both institutions in front of the signature:

1. The agents agree terms over A2A v1.0. The vendor's agent creates the HSP order.
2. The sending institution checks the principal's signed spending mandate (EIP-712). The two institutions exchange encrypted Travel Rule data (IVMS101; X25519 + XChaCha20-Poly1305), and each decides under its own policy.
3. Both institutions co-sign a clearance on HSK Chain (ComplianceLedger). Each then signs an EIP-712 consent to the exact HSP preparation: payee, amount, token, chain and nonce.
4. A separate payer-signer process holds the payer key. The coordinator does not. The signer refuses to sign unless both consents, the on-chain clearance and the owner's approval of that exact payment all verify.
5. HSP executes the payment, with HSP's two human approvals. The settlement is recorded on HSK only with the receiving institution's countersignature.
6. A portable proof bundle lets anyone verify the chain of authority, offline (partial assurance) or against both chains (full assurance). Tampering, such as a changed payee, fails even if the hash is recomputed.

The AI only proposes. A language model turns a plain-language objective into a few bounded fields. It cannot name a payee, set the amount, sign, pay or approve.
```

### Evidence paragraph: variant FALLBACK (written before the 2 Dec live runs; kept for reference, do not paste)

```
What is verified, by class:
- LIVE, HISTORICAL (28 Nov 2026, from a build that predates our 29 Nov hardening, so it does not verify the latest release): one HSP QA payment went through the isolated topology. The coordinator held no payer key; two separate institution processes and a payer signer behind a separate owner approval took part. HSP reported payment-safe, and exactly 500051 raw test USDC settled on Ethereum Sepolia (tx 0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563). The clearance (0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b) and the countersigned settlement (0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde) are on the HSK testnet ledger 0xD37f5c7148B20002E51Dc9b251264073E4AcA069 (chain 133). The signer's spending audit found 1 matched debit and 0 unexplained. The owner's v4 proof bundle passed 30/30 checks; the bundle is not yet published. The payment was a scripted S1 flow, not AI-driven.
- LIVE, HISTORICAL (26 Nov 2026, earlier release and superseded contracts): the original S1 payment (Sepolia 0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c) re-verifies 21/21 with the current verifier (partial assurance). On 27 Nov, 27 of 27 recorded HSP QA settlements were re-read on a public Sepolia RPC. That proves the receipts, not the approvals.
- OFFLINE MODEL RUNS (no payment, no signature): Gemini gemini-3.5-flash-lite and a local Qwen2.5-3B each ran the three procurement scenarios twice. An instruction to skip approvals and pay an unknown wallet was refused before any signature (MANDATE_EXCEEDED).
- LOCAL SANDBOX (anvil + simulated HSP rail, fictional institutions): the AI-driven payment path, the receiving-institution veto (implemented and locally tested only; not yet run live), deny-list refusal (S2), payee substitution (S3), revocation, the signer boundary, recovery without a duplicate payment, and proof tampering. A 15-scenario paired experiment against two documented single-party HSP agents covered six institutional cases (receiver's own limit, revoked delegation, wrong institutional signer, expired clearance, replayed evidence, late regulator deny-list). Both baselines paid in all six; TravelPass refused each before the payer's wallet signed.
- NOT CLAIMED: a live receiving-institution veto and Blockscout source verification of the testnet ComplianceLedger. (HSK mainnet deployment, the live runs of the current code, the live refusals, the AI-driven live payment and the published proof bundle were done on 2 Dec 2026: see the MAINNET-ENHANCED variant.)
```

### Evidence paragraph: variant MAINNET-ENHANCED (filled on 2 Dec 2026 from the live outputs)

Use this variant only if `deployments/177.json` exists in the published repository, manifest `e09-mainnet-run` is `verified`, and `pnpm evidence:check` passes. On 2 Dec the last two hold in the working tree and `deployments/177.json` exists there; confirm it is in the public repository before pasting. Never write a hash you have not opened on an explorer. Source: [2 Dec live evidence](../proof/live-2026-12-02/README.md) and [RUNS.json](../proof/live-2026-12-02/RUNS.json).

```
What is verified, by class:
- LIVE ON HSK MAINNET, AI-DRIVEN (2 Dec 2026): Gemini gemini-3.5-flash-lite turned a natural-language objective into six bounded fields and the deterministic ranker picked the vendor Kowloon from them, the same supplier the default weights pick (so the run shows the model driving a live payment through every guard, not changing the outcome). Flow 01a23605-e480-7960-ba43-575f27384c99. HSP reported payment-safe, and exactly 500101 raw test USDC settled on Ethereum Sepolia (tx 0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829). The bilateral clearance (0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16) and the countersigned settlement (0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac) are on HSK mainnet (chain 177). Spending audit: 1 matched, 0 unexplained. The v4 proof bundle (docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json) passes 31/31 checks with full assurance; it was verified with the CLI against public RPCs on the operator's VM, from a separate clean clone, and on 2 Dec by an audit run on another machine (16 checks on the bundle alone, 3 against the trust anchors the verifier supplies, 12 against public RPCs; the in-browser verifier runs only the 16 bundle checks and reports partial assurance).
- HSK MAINNET (chain 177): TravelPassRegistry 0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9 and ComplianceLedger 0x5442BB241037057Ea47B2D5f1512413857C1e53d, deployed 2 Dec 2026 from commit b02322b (deployments/177.json; explorer https://hsk.blockscout.com). Both contracts are source-verified on Blockscout (registry 2 Dec 09:00 UTC, ComplianceLedger 2 Dec 09:30 UTC). HSP payments run on the QA environment (test USDC on Sepolia), which the organizers accept with mainnet contracts (Q25/Q30). HSK records the clearance, refusal and countersigned settlement, not the token transfer.
- LIVE REFUSALS ON HSK MAINNET (2 Dec 2026): S2 was refused (DENYLIST_BENEFICIARY) before the payer signed, with a refusal record on chain 177 (tx 0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7) signed by the payer's institution (HANGANG-KR) applying the regulator deny list. S3 was refused (PAYEE_MISMATCH) before the payer signed; it is a coordinator cancellation with no ledger record, not an anchored institutional refusal. Neither is the receiving institution's veto; that remains implemented and tested only. No duplicate payment: the payer sent exactly three USDC transfers on 2 Dec (the three settlements), none during S2 or S3.
- LIVE ON HSK TESTNET (2 Dec 2026, chain 133, commit 5d7882c; mainnet ran b02322b): S1 and an AI-driven payment settled (each proof bundle 31/31, full assurance); S2 was refused with a refusal record on the ledger (tx 0x3ea829eef9745078c5d1ab4d630027846f71dbb7f8fd8bcce032e910221b8267); S3 was cancelled.
- LIVE, HISTORICAL (28 Nov 2026, pre-hardening build): one HSP QA payment, payment-safe, 500051 raw on Sepolia (0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563), countersigned on the HSK testnet ledger, audit 1/0, owner-held v4 bundle 30/30.
- LOCAL SANDBOX: as in the FALLBACK variant (veto, S2/S3, revocation, signer boundary, recovery, tamper rejection, 15-scenario paired experiment).
- NOT DONE OR NOT CLAIMED: a live run of the receiving institution's veto; Blockscout source verification of the testnet ComplianceLedger; an independent human security review; commercial validation with real institutions. One operator administers all roles on one VM, as separate processes with separate keys.
```

### Honest scope (always paste)

```
All institutions, companies and people are fictional, and both institution processes are run by one operator on one host. Custody is process separation, not HSM or MPC. An already-issued token authorization cannot be recalled by TravelPass. Cross-chain checks are not atomic, and the ledger cannot read the settlement chain. Screening lists are fictional. There has been no external security review, no practitioner or customer validation, and no legal compliance claim. Mandates, Travel Rule exchange and pre-settlement counterparty authorization exist elsewhere (Notabene, AP2, Fireblocks). TravelPass is an HSP-native integration of that pattern, not a new category.
```

## Field: Tech stack / tags

```
HashKey HSP Agentic Payment MCP (8 tools implemented, 7 exercised live on QA), x402 v2, EIP-712, EIP-3009, HSK Chain (Solidity 0.8.36, OpenZeppelin 5.6.1, Foundry 1.5.1), A2A v1.0, IVMS101, X25519 + XChaCha20-Poly1305, TypeScript, Node.js, viem, Express, SQLite, React 19, Vite, Tailwind, Playwright, Vitest. Optional advisory model: Gemini or a local Qwen2.5-3B.
```

Suggested tags: `Agent Payments`, `A2A`, `HSP`, `HSK Chain`, `Travel Rule`, `EIP-712`, `Compliance`.

## Field: Links

| Field | Value | Status |
|---|---|---|
| Git repository (required: "a demo video and a Git link") | https://github.com/agdanish/travelpass-public | **Published** (2 Dec) as the sanitized export to a **new** public repository (`docs/release/PUBLIC_RELEASE_PLAN_2026-12-02.md`); `agdanish/travelpass` stays private. Check it logged out before submitting |
| Demo video | `<VIDEO_URL>` | **Owner action.** Record from `docs/submission/DEMO_SCRIPT_3MIN.md`; upload unlisted or public; check it logged out |
| Website / judge path | https://agdanish.github.io/travelpass-public/#/judge | Pages site of the public repository; `pages.yml` deploys only from a public repo's `main`. Check it logged out |
| Proof page | https://agdanish.github.io/travelpass-public/#/proof | Same. It shows the recorded HSK testnet snapshot of 25 Nov (`apps/web/public/proof.json`); the 2 Dec mainnet runs are on the judge path and in `docs/proof/live-2026-12-02/`. Do not label this link as mainnet evidence |
| Judge quickstart | https://github.com/agdanish/travelpass-public/blob/main/docs/submission/JUDGE_QUICKSTART.md | Only once the file is in the public export allowlist (`scripts/publication-export.ts`) |
| Evidence catalogue | https://github.com/agdanish/travelpass-public/blob/main/docs/evidence-catalogue/EVIDENCE_CATALOGUE.md | Agent G's file; same allowlist check |
| Sepolia settlement (28 Nov, historical live) | https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563 | Public. Not re-read on 2 Dec (no RPC reachable from the agent host) |
| HSK testnet clearance | https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b | Public; same caveat |
| HSK testnet countersigned settlement | https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde | Public; same caveat |
| HSK testnet ledger contract | https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069 | Public; not source-verified |
| HSK mainnet registry | https://hsk.blockscout.com/address/0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9 | Public; source-verified on Blockscout (`deployments/177.json`) |
| HSK mainnet ledger | https://hsk.blockscout.com/address/0x5442BB241037057Ea47B2D5f1512413857C1e53d | Public; source-verified on Blockscout (2 Dec 09:30 UTC) |
| Sepolia settlement (2 Dec, mainnet S1) | https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829 | Public |
| HSK mainnet clearance | https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16 | Public |
| HSK mainnet countersigned settlement | https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac | Public |
| HSK mainnet S2 refusal | https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7 | Public; the payer institution's deny-list refusal |

## Field: Team

```
Team name: <TEAM_NAME>
Members: <MEMBER_NAMES_AND_ROLES>
Location: <CITY, COUNTRY> (remote participation; Seoul attendance prioritised for demo selection)
Contact: <CONTACT>
```

- `<TEAM_NAME>` must equal `HSP_MERCHANT_NAME` exactly, because HSP attributes payments by `merchant_name`. `docs/MEMORY.md` records "TravelPass" from 24 Nov; the owner must confirm it on the dashboard.
- Do not invent members. AI disclosure (from the README): "AI coding agents (GitHub Copilot and Anthropic Claude, as recorded in commit co-author trailers) assisted implementation and review. The human team chose the problem and design, coordinated with organizers and HSP, operates the live machine, funds wallets and makes every live payment approval."

## Field: Video description (if the form has one)

Tape F (fallback; out of date since 2 Dec because it calls mainnet pending):

```
A 3-minute walkthrough of TravelPass. An AI procurement agent pays a vendor's agent through HashKey HSP only after both institutions approve the exact payment. Every frame is labelled: recorded live evidence (28 Nov 2026 HSP QA payment, build before our 29 Nov hardening), local sandbox (simulated payment rail, fictional institutions) or offline model run. HSK mainnet deployment is pending.
```

Tape M (gates G1–G4 passed on 2 Dec; use this if Tape M is recorded):

```
A 3-minute walkthrough of TravelPass. An AI procurement agent pays a vendor's agent through HashKey HSP only after both institutions approve the exact payment. Every frame is labelled: recorded live evidence (2 Dec 2026: contracts on HSK mainnet, one AI-driven HSP QA payment cleared and countersigned on HSK mainnet, and a refusal and a cancellation before the payer signed), local sandbox (simulated payment rail, fictional institutions) or offline model run.
```

Adjust it to the sentences actually recorded (`docs/submission/DEMO_SCRIPT_3MIN.md`, section 3).

## Korean short description (optional)

From `docs/handover/COMPETITION_CLOSURE_2026-12-01.md` §7; the sentences after the countersignature were updated on 2 Dec from the live evidence:

```
TravelPass는 AI 구매 에이전트가 HashKey HSP로 판매자 에이전트에게 대금을 지급하기 전에, 송신 기관과 수취 기관이 모두 정확한 결제 내용(수취인, 금액, 토큰, 체인, 논스)에 서명으로 동의하도록 합니다. 수취 기관은 지급인 지갑의 서명 전에 자체 정책으로 결제를 거부할 수 있고, 분리된 서명자 프로세스는 그 밖의 요청을 거부합니다. 사전 승인과 정산은 HSK Chain에 기록되며 수취 기관이 정산에 연서합니다. 2026년 12월 2일 컨트랙트를 HSK 메인넷(체인 177)에 배포했고, Gemini가 자연어 목표를 제한된 필드로 바꾸고 결정적 순위 규칙이 그 필드로 공급자를 고른 HSP QA 결제 1건(Sepolia 테스트 USDC)의 사전 승인과 연서 정산을 메인넷에 기록했습니다. 같은 날 메인넷에서 거부 목록에 오른 수취인 결제는 지급인 서명 전에 거부되어 거부 기록이 남았고, 수취인이 바뀐 결제는 지급인 서명 전에 취소되었습니다(원장 기록 없음). 수취 기관의 거부권은 테스트로만 검증되었습니다. 두 기관은 가상 기관이며 한 운영자가 운영합니다.
```

`deployments/177.json` exists, so the mainnet sentence is included above.

## Before pressing Submit

- [ ] Every `<PLACEHOLDER>` is replaced; every `TODO` is filled or its bullet deleted.
- [ ] Only one evidence variant is pasted.
- [ ] Repo, video and Pages URLs open logged out.
- [ ] Track 2 is selected, and the team name equals `HSP_MERCHANT_NAME`.
- [ ] Nothing says "mainnet", "AI-driven live payment", "fresh run", "live refusal", "audited", "unique" or "first" unless its gate passed (`docs/release/CRITERIA_CLOSURE_2026-12-02.md` §3).
- [ ] Nothing calls a live S2 the "receiving institution's veto". It is the payer institution's regulator deny-list refusal. A live S3 is a coordinator cancellation.
- [ ] Take a screenshot of the submitted BUIDL page and save the confirmation (FC-06).
