<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/travelpass-lockup-tagline-dark.svg" />
    <img src="brand/logo/travelpass-lockup-tagline-light.svg" alt="TravelPass - Know-Your-Agent Travel Rule for HSP" width="460" />
  </picture>
</p>

# TravelPass - the Know-Your-Agent Travel Rule for HSP

[![CI](https://github.com/agdanish/travelpass-public/actions/workflows/ci.yml/badge.svg)](https://github.com/agdanish/travelpass-public/actions/workflows/ci.yml)
**HSK Chain Horizon Hackathon · Seoul - Track 2: Agent Payments & A2A Settlement** · [BUIDL](https://dorahacks.io/build/51746) · [Proof](docs/PROOF.md) · website: https://agdanish.github.io/travelpass-public/

> **AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves.**

**In 30 seconds:** an AI procurement agent pays a vendor's AI agent through **HashKey HSP**. Before the payer's wallet can sign, **both** regulated institutions must approve the **exact** payment: the payer's and the payee's. A separate signer process refuses anything else. Clearance and settlement are anchored on **HSK Chain**, and the receiving institution countersigns the settlement. Anyone can then verify the whole chain of authority from a downloadable proof bundle, without trusting TravelPass: the [live HSK mainnet proof](docs/proof/live-2026-12-02/) is published and passes 31/31 checks.

**What you can check today**

| Evidence | Status |
|---|---|
| **HSK mainnet** (2 Dec 2026, chain 177; owner-approved, owner-operated) | `TravelPassRegistry` [`0xa4fc…38c9`](https://hsk.blockscout.com/address/0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9) and `ComplianceLedger` [`0x5442…e53d`](https://hsk.blockscout.com/address/0x5442BB241037057Ea47B2D5f1512413857C1e53d) ([`deployments/177.json`](deployments/177.json)). **S1, AI-driven:** a Gemini model turned a natural-language objective into a bounded purchase; both institutions cleared the exact payment on mainnet ([clearance](https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16)); HSP QA settled 500101 raw test USDC on Sepolia ([settlement](https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829), status `payment-safe`); the receiving institution countersigned the settlement on mainnet ([settle](https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac)). **S2:** a payment to a deny-listed beneficiary was refused before any signature, and the refusal is on mainnet ([refusal](https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7)). **S3:** a manipulated payee was cancelled before any signature. Spending audit: 1 matched, 0 unexplained. |
| **Portable proof, published** | [`mainnet-s1-ai-bundle.json`](docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json) passes **31/31 checks with full assurance**. It was verified on the operator's machine, again from a separate clean clone, and a third time on a different machine and network. Run it yourself with one command ([how](docs/proof/live-2026-12-02/README.md#verify-it-yourself)). |
| **HSK testnet, same day** (chain 133, final release) | S1 and an AI-driven payment settled; both proofs pass 31/31. S2 was refused on the ledger and S3 was cancelled. Every flow, hash and check: [`RUNS.json`](docs/proof/live-2026-12-02/RUNS.json). |
| **Earlier live runs** (25–28 Nov) | The 28 Nov isolated-topology run ([settlement](https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563)) and the 26 Nov S1 payment, on builds that predate the 29 Nov hardening; 20 HSP QA smoke payments ([`docs/proof/hsp-receipts.json`](docs/proof/hsp-receipts.json)); six scenario settlements ([`docs/PROOF.md`](docs/PROOF.md)); a [public-RPC re-check](docs/research/live-evidence-recheck-2026-11-27.json) of all 27 recorded settlements. |
| **Reproduce locally** (no wallet, no keys) | `pnpm demo`, or `pnpm demo:isolated --once`, or `pnpm release:reproduce --flagship`. These use a simulated payment rail on a local chain, labelled as such. |
| **Not yet** | The receiving institution's veto run live (it is shown by tests; the live S2 refusal is the paying side's); Blockscout source verification of `ComplianceLedger` (the explorer refused the 191 KB upload; `TravelPassRegistry` is verified); institutions run by independent operators (today one operator runs every role as a separate process with its own key); an independent human security review; commercial validation with real institutions. |

**Glossary:** *mandate* = the principal's signed spending authority for its agent · *clearance* = both institutions' co-signed approval, anchored on HSK Chain · *consent* = each institution's signature over the exact HSP payment · *countersignature* = the receiving institution's signature over the settled transaction · *proof bundle* = the downloadable evidence anyone can verify.

**The use case:** a fictional Korean procurement agent buys a Hong Kong vendor's EV-battery dataset. Its custodian checks the agent's delegated spending authority; the receiving institution checks who is paying and whether it accepts the transaction. HSP executes the payment; TravelPass binds both institutions' decisions to it and makes them verifiable. Start with the [judge guide](docs/release/JUDGE_GUIDE.md).

All institutions, companies and people in the demo are **fictional**. This is a prototype: not legal compliance, not audited, not a licensed service. Both institution processes are run by one operator (see [scope](#security-and-honest-scope)).

## The six Know-Your-Agent questions - and how each is answered (local tests unless marked live)

| # | Question | TravelPass answer | Demo |
|---|---|---|---|
| 1 | Who is the principal? | IVMS101 originator/beneficiary data exchanged between institutions; `principalRef` on HSK | S1, S6 |
| 2 | What is the agent allowed to do? | Principal-signed **AgentAuthority** mandate (purposes, limits, assets, jurisdictions, expiry) inside the encrypted Travel Rule envelope; verified by both institutions | S1, S5 |
| 3 | Whose instruction is this? | `authorityHash` at clearance; `approvalsHash` commits the recorded approval decisions and the exact terms shown (not approver signatures). In the isolated topology the signer also requires an owner EIP-712 approval over the exact digest. The proof bundle carries it, and `pnpm proof:verify --owner-approver <address>` checks it against the owner's published approver address | Proof |
| 4 | Who owns the sanctions hit? | Both institutions screen (against fictional, simulated lists; no commercial AML provider) before anything is signed; the institution that finds it anchors the refusal | S2 |
| 5 | What will the agent learn to game? | `STRUCTURING`: three sub-limit payments to one payee within 120 s (a fixed window; spacing payments further apart evades this demo rule) | S5b |
| 6 | How do you take the authority back? | Participating controlled signers recheck registry freezes and local authority withdrawal before signing/submission; issued token signatures cannot be recalled | S4 + security regressions |

## What HSP already provides vs what TravelPass adds

| HSP already provides or requires ([Agentic Payment guide](https://dorahacks.io/hackathon/hskchainseoul/agentic-payment-guide)) | TravelPass adds on top |
|---|---|
| Cart and Payment Mandates (AP2-aligned), x402 v2, EIP-3009 / Permit2 signing | The **payee's institution** can veto the exact prepared payment **before the payer signs** (implemented and shown in local tests; the live refusals so far are the paying side's) |
| Two human approvals (before signing, before submitting); sign only the returned EIP-712 | Both institutions sign over that **exact** HSP preparation, bound to the principal's mandate and anchored on HSK |
| Gateway execution and payment statuses | A separate **payer signer** that refuses anything else; one authorization per clearance record; budget audited against the chain |
| No duplicate order on an uncertain outcome | The receiving institution **countersigns the settlement** on HSK; recovery anchors a confirmed payment **without paying again** |
| | A portable **proof bundle** format, verifiable offline and against HSK and the settlement chain. The live HSK mainnet bundle is published in `docs/proof/live-2026-12-02/` and verifies 31/31 with full assurance against public RPCs; the simulated sandbox bundle reproduces locally |

TravelPass treats the left column as conformance requirements, not as its own features.

## Focused differentiation

TravelPass combines principal-signed delegation, encrypted identity exchange, bilateral institutional consent to the exact payment, and HSP reconciliation. The separate-process sandbox demonstrates a receiving institution refusing a payment under its own policy before wallet signing. Neither institution worker loads the other's key; both remain under one prototype administrator.

**Measured locally, same rail and terms ([paired experiment](docs/release/CONTROLLED_COMPARISON.md)):** we ran two documented single-party HSP agents and TravelPass through fifteen paired scenarios. One agent signs the returned payload exactly; the other also re-checks the signed fields. A careful single-party agent already catches payloads changed after approval. TravelPass's additional value is in the institutional cases: a receiving institution's veto, a principal's revocation, a wrong institutional signer, an expired clearance, replayed evidence, and a regulator's late deny-list entry. In all six, both agents paid and TravelPass refused before any signature existed. TravelPass also recovers the institutional record after an anchoring failure. These are local mock results, not a production HSP or competitor benchmark.

Mandates, counterparty screening and secure Travel Rule exchange already exist elsewhere. Our proposed value is connecting those controls to a specific HSP agent transaction with independently inspectable evidence. This is an integration thesis, not an established uniqueness or adoption claim. See the [sourced comparison and buyer hypothesis](docs/release/POSITIONING.md).

## Track 2 mapping

| Track 2 text | Component | Evidence |
|---|---|---|
| Use HSP's API for agent-to-agent payments | `packages/hsp` (`HspAdapter` + `McpTransport`) → HSP Agentic Payment MCP, all 8 tools implemented (7 exercised live) | HSP ids on `/proof` |
| The Payment Agent takes the receiving agent's payment terms | Vendor agent's `create_order` result delivered over **A2A v1.0** | flow events (`TERMS_RECEIVED`) |
| … and creates a Payment Mandate | `prepare_payment` → verify-before-sign (VBS-1…10) → `finalize_payment` → `payment_mandate_json` | `PAYMENT_PREPARED`, `SIGNED` |
| After completing the wallet signature | EIP-712 signature of HSP's `eip712`, only after human approval #1 | approvals; `approvalsHash` on HSK |
| HSP's Gateway verifies and executes the on-chain payment | `submit_payment` (after approval #2) + `query_payment` every 15 s + TravelPass's own on-chain check | settlement tx links |
| Deploy the project's smart contract on HSK Chain | `TravelPassRegistry`, `ComplianceLedger`: the **current** contracts (settlement countersignature, regulator-role hardening) are deployed on **HSK mainnet** (chain 177, 2 Dec 2026, commit `b02322b`) and **HSK testnet** (chain 133, 28 Nov 2026). The live mainnet S1, S2 and S3 above used the mainnet pair. The earlier `d9090db` testnet deployment is archived as the historical S1 trust anchor. | `deployments/177.json`, `deployments/133.json`, `deployments/history/` |

## Architecture

```mermaid
flowchart LR
  subgraph KR["Seoul - Hangang Custody (fictional)"]
    P["Mirae Procurement Agent"]
    KRN["Hangang compliance node"]
  end
  subgraph HK["Hong Kong - Harbourline Securities (fictional)"]
    K["Kowloon vendor agent"]
    HKN["Harbourline compliance node"]
  end
  H["HashKey HSP - Agentic Payment MCP + Gateway"]
  L[("HSK Chain - TravelPassRegistry · ComplianceLedger")]
  P <-->|"A2A: quote, HSP order, delivery"| K
  KRN <-->|"A2A: mandate + Travel Rule (encrypted)"| HKN
  P -->|"prepare · finalize · submit · query"| H
  K -->|"create_order"| H
  KRN -->|"attest · settle · refuse"| L
  HKN -->|"co-sign · freeze"| L
```

Identity plaintext is excluded from chain records. Encrypted identity data is shared with the counterparty institution, sender and regulator using X25519 + XChaCha20-Poly1305. The ledger verifies both clearance signatures against the registry. Later exact-payment consent is enforced by the controlled signer, off-chain. The regulator API denies disclosure on integrity failure, but its shared master key can decrypt multiple available records: API selection is not per-record cryptographic authorization.

## Scenarios (all run headless with `pnpm scenario <id>` and in the web app)

| ID | What happens |
|---|---|
| **S1** | Cross-border happy path: discovery over A2A → vendor's HSP order → Travel Rule + mandate exchanged and verified by both institutions → co-signed pre-clearance on HSK → HSP prepare → VBS → **approval** → sign → finalize → **approval** → submit → poll → independent on-chain check → settlement on HSK → delivery |
| **S2** | The ranker picks the cheapest vendor, which is deny-listed - refused **before anything is signed**; refusal anchored |
| **S3** | A compromised vendor agent's order pays an attacker - caught by the terms check (and VBS-3 behind it); refusal anchored |
| **S4** | Harbourline freezes Kowloon on HSK → participating controlled flows refuse the next signing/submission check; already-issued signatures remain a limitation |
| **S5** | 2.00 USD above the 1.00 USD mandate → one-time **step-up** approval, folded into `authorityHash` |
| **S5b** | Four 0.30 USD slices within seconds → the 3rd trips **STRUCTURING** |
| **S6** | Regulator API verifies a selected record against HSK before returning plaintext; success and denial logged. Shared-key access is broader than API record selection |

## Quickstart (sandbox - simulated payment rail)

Requirements: Node ≥ 22.12, pnpm 10 (`corepack enable`), Foundry's `anvil` on PATH.

```bash
pnpm install
pnpm demo            # anvil + deploy + seed + node + web on http://localhost:4000
pnpm demo:isolated   # two institution processes, separate keys/policies/DBs; simulated rail
pnpm scenario S1     # or S2 S3 S4 S5 S5b S6, headless timeline
```

Integration API: structured payment intents at `POST /api/v1/payment-intents` ([contract](docs/release/INTEGRATION_CLIENT.md)). Every route and action, with its live/local/demo status: [functional inventory](docs/release/FUNCTIONAL_INVENTORY.md).

Tests: `pnpm lint && pnpm typecheck && pnpm test` · `pnpm contracts:test` (45 tests; measure coverage with `pnpm contracts:coverage`) · `pnpm test:int` (parity + every scenario on anvil) · `pnpm test:e2e` (Playwright).

On `#/verify`, load a sanitized proof bundle to check signatures and exact-payment consistency in your browser. [Download the simulated example](apps/web/public/proof-bundles/sandbox.json). `pnpm proof:verify --file <bundle.json>` performs offline checks; independent RPC verification additionally requires trusted deployment anchors, an independently known principal signer, and explicit RPC URLs. See the [proof guide](docs/security/PROOF_BUNDLES.md). Legacy v1 snapshots are receipts, not v2 consent bundles.

## Live mode (HSP QA + HSK Chain)

Runs only from a machine whose public IP HSP Operations allowlisted. A human approves **before signing and again before submitting** every payment; the agent never funds wallets, never makes token approvals, never builds x402 payloads.

```bash
bash scripts/server-setup.sh          # once, on the fixed-IP server: Node, deps, keys (.env.local, mode 600)
pnpm hsp:discover                     # schemas + chain config + a 0.01 USD order; never signs
pnpm hsp:smoke                        # 0.01 USD end-to-end; you confirm 3 identity checks, then type "yes" at both approvals
pnpm hsp:batch --count 19             # N payments in a row; both approvals every time; stops at the first non-safe one
# Live payments use the isolated topology (run live on 28 Nov 2026): institution:serve ×2, signer:serve, coordinator:serve,
# then approvals in the Control Room or, without a browser, `pnpm coordinator:approve` + `pnpm signer:approve`.
# Exact steps: docs/release/TESTNET_REHEARSAL.md. `pnpm start` with live keys refuses.
pnpm live:run S1 --in-process-signer  # LEGACY single-process runner (coordinator holds the payer key; refused without the flag)
# Mainnet: owner-approved only, step by step, per docs/release/MAINNET_DEMONSTRATION_PLAN.md.
pnpm anchor:recover --flow <id>      # owner-gated anchor recovery for a confirmed payment whose HSK record failed (dry run by default)
pnpm rehearsal:preflight --network hsk-testnet --fresh   # read-only readiness check before any rehearsal
pnpm proof:export                     # docs/PROOF.md + proof.json for the static site
```

## Contracts

| Contract | Purpose | Address |
|---|---|---|
| `TravelPassRegistry` | institutions (signer, X25519 key), agents, freeze/revoke, regulator deny list | HSK testnet [`0xf74Ba092…1Df5`](https://testnet-explorer.hskchain.net/address/0xf74Ba092b608146F26a49d501a9dd9ED2Ce91Df5) (`deployments/133.json`); HSK mainnet [`0xa4fcc817…38c9`](https://hsk.blockscout.com/address/0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9) (`deployments/177.json`, source-verified) |
| `ComplianceLedger` | EIP-712 co-signed clearance; settlement countersigned by the receiving institution (`tokenTotalRaw`, `approvalsHash`, one settlement per authorization nonce); refusal; void | HSK testnet [`0xD37f5c71…A069`](https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069) (`deployments/133.json`); HSK mainnet [`0x5442BB24…e53d`](https://hsk.blockscout.com/address/0x5442BB241037057Ea47B2D5f1512413857C1e53d) (`deployments/177.json`) |

Solidity 0.8.36, OpenZeppelin 5.6.1, Foundry 1.5.1. Standard-JSON inputs in `contracts/artifacts/` reproduce the current source's bytecode, so Blockscout verification works without Foundry. The superseded first deployment is kept in `deployments/history/` so historical proof bundles still verify against their own anchor.

## Repository map

```
contracts/        TravelPassRegistry, ComplianceLedger, MockUSDC3009 (sandbox/tests only)
packages/config   pinned chains/tokens, env schema, keys, deployments
packages/core     canonical JSON, envelope crypto, IVMS101 + KR profile, mandate + attestation EIP-712, screening, policy + VBS, flow state machine
packages/hsp      HSP adapter (mock | MCP), guide-faithful mock, normalizers, poller, settlement verifier
packages/chain    viem clients, registry/ledger/token clients, deploy
packages/a2a      A2A v1.0 Agent Cards (TravelPass + x402 extensions), JSON-RPC server/client
packages/ai       advisory planner/ranker/explainer with deterministic fallbacks
services/node     compliance nodes, agents, flows, approvals, regulator view, REST + SSE, SQLite
apps/web          Control Room · Compliance (+ Regulator) · Proof · About
docs/             SDD, memory, audit, judge Q&A, runbook, vendor notes, A2A extension spec
```

## Security and honest scope

Deterministic compliance; **the AI proposes, deterministic code decides, a human approves**. Secrets only in `.env.local` (gitignored). Mainnet writes need `CONFIRM_MAINNET=yes`. HSP payments run in HSP's QA environment on test networks (organizer Q&A Q25); registry and ledger state is on HSK Chain. KYC data, watch-lists and institutions are fictional. KRW amounts are indicative only.

Security boundaries: [separately provisioned payer signer](docs/security/SIGNER_BOUNDARY.md) (in the isolated topology the coordinator holds no payer or principal key; budget reconciled against settlement-chain debits), [agentic threats](docs/security/AGENTIC_THREATS.md), [authorization and reservation limits](docs/security/AUTHORIZATION.md), [institution process isolation](docs/security/INSTITUTIONS.md), [regulatory applicability and institutional assumptions](docs/release/POSITIONING.md). Cross-chain status reads are not atomic settlement enforcement; local withdrawal/reservations do not govern arbitrary third-party wallets. No customer interviews, paid pilots, production custody integration or external security audit are established.

## Roadmap

Proposed next steps: validate the workflow with one Korean and one Hong Kong institution, integrate an existing Travel Rule network and custody signer, add per-record key release and independent operations, then seek an external security review. These are plans, with no committed partners or delivery dates.

## AI tools used

AI coding agents (GitHub Copilot and Anthropic Claude, recorded as commit co-authors in the private development repository; see [HISTORY.md](HISTORY.md)) assisted implementation and review under `AGENTS.md`. The human team chose the problem and design, coordinated with organizers and HSP, operates the live machine, funds wallets and makes every live payment approval.

## License

MIT - see [LICENSE](LICENSE).

Scene designs adapted from licensed Motionsites templates (terms and the media table: [docs/design/motion-licence.md](docs/design/motion-licence.md)).
