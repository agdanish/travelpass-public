<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/travelpass-lockup-tagline-dark.svg" />
    <img src="brand/logo/travelpass-lockup-tagline-light.svg" alt="TravelPass - Know-Your-Agent Travel Rule for HSP" width="420" />
  </picture>
</p>

<h1 align="center">TravelPass</h1>

<p align="center"><b>Both institutions approve the exact payment before an AI agent's wallet can sign it.</b><br />
Bilateral institutional authorization for agent-to-agent payments on HashKey HSP. HSP moves the money; HSK Chain mainnet records who approved it.</p>

<p align="center"><b>AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves.</b></p>

<p align="center">
  <a href="https://agdanish.github.io/travelpass-public/#/judge"><b>Start the 3-minute Reviewer Path</b></a> ·
  <a href="docs/proof/live-2026-12-02/README.md"><b>HSK mainnet evidence</b></a> ·
  <a href="#verify-it-yourself"><b>Verify a proof</b></a> ·
  <a href="https://agdanish.github.io/travelpass-public/">Interactive demo</a>
</p>
<!-- DEMO VIDEO INTEGRATION POINT: once the video is public, add " · <a href=\"VIDEO_URL\"><b>Demo video</b></a>" to the link row above. Never add the link before the URL opens in a logged-out browser. -->

<p align="center"><sub>HSK Chain Horizon Hackathon Seoul 2026 · Track 2: Agent Payments &amp; A2A Settlement · <a href="https://dorahacks.io/build/51746">DoraHacks BUIDL</a></sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/readme/reviewer-path-dark.jpg" />
    <img src="brand/readme/reviewer-path-light.jpg" alt="The TravelPass Reviewer Path: the headline, the five-step product sentence and a torn payment instruction revealing the institutional consents and the HSK mainnet record underneath" width="880" />
  </picture>
  <br /><sub>The Reviewer Path on the public site. Drag across the paper to tear the bare payment instruction and reveal the trust behind it.</sub>
</p>

## In 60 seconds

|  |  |
|---|---|
| **The problem** | An AI agent can pay another AI agent through HashKey HSP in seconds. HSP gives the payer exact signing and two human approvals, but in its agent flow nothing lets the institution behind the payee check the payer's identity, purpose and mandate, and refuse, before the payer signs. |
| **What TravelPass adds** | Before the payer's wallet can sign, **both** institutions, the payer's and the payee's, must approve the **exact** payment: payee, amount, token, chain and nonce. A separate signer process refuses anything else. In this prototype both institutions are fictional and one operator runs them as separate processes with separate keys. |
| **What is live** | On 2 Dec 2026, TravelPass contracts on **HSK Chain mainnet (chain 177)** recorded an AI-driven purchase's co-signed clearance and countersigned settlement, and a refused payment. HSP settled the test USDC on Ethereum Sepolia, as the organizers' QA setup requires: HSP payments run on its QA testnet while project contracts run on HSK mainnet (organizer Q&A Q30). |
| **How you check it** | One command verifies the published proof bundle against both chains: **31/31 checks** (16 on the bundle alone, 3 against the trust anchors you supply, 12 against public RPCs). Change a signed field and it fails. You rely on public chains, not on our servers; the keys those chains record were all registered by the one operator of this prototype. |

## Three outcomes on HSK mainnet

A fictional Korean procurement agent buys an EV-battery dataset from a fictional Hong Kong vendor's agent. The same flow then meets two attacks.

| Scenario | What happened | Outcome | Evidence on public explorers |
|---|---|---|---|
| **S1** AI-driven purchase | A Gemini model turned a plain-language objective (90% supplier coverage, 30-day freshness, budget 1.00 USD) into six bounded request fields; deterministic code picked Kowloon, the only vendor that met them and the same pick as the default weights. Both institutions co-signed the clearance on HSK, then each signed consent to the exact HSP preparation (in the proof bundle). | **Settled.** 0.500101 test USDC (500101 raw units, within the 1.00 USD mandate), HSP status `payment-safe`. The paying institution recorded the settlement on HSK; the contract accepted it only because it carried the receiving institution's countersignature. | [Clearance (177)](https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16) · [HSP settlement (Sepolia)](https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829) · [Countersigned settle (177)](https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac) |
| **S2** Deny-listed payee | The cheapest vendor's beneficiary is on the deny list. | **Refused before the payer signed anything** (`DENYLIST_BENEFICIARY`): no payment authorization, no HSP payment preparation. | [Refusal record (177)](https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7) |
| **S3** Manipulated payee | A compromised vendor agent's order pays an attacker's address. | **Cancelled before the payer signed anything** (`PAYEE_MISMATCH`). No on-chain record: the coordinator saw the mismatch in HSP's order, but the vendor-signed order the paying institution checks did not show it, so by design the institution declined to anchor a refusal it could not derive itself. [`RUNS.json`](docs/proof/live-2026-12-02/RUNS.json) is the record |

**No duplicate payment.** In the two days to 2 Dec 09:40 UTC the payer sent exactly three USDC transfers on Sepolia: the mainnet S1 above and the two testnet settlements of the same day (500101, 500051 and 500101 raw). Its balance did not move during S2 or S3. Every flow, hash and recorded check: [`docs/proof/live-2026-12-02/`](docs/proof/live-2026-12-02/README.md). The same scenarios also ran on HSK testnet the same day ([`deployments/133.json`](deployments/133.json)).

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/readme/lifecycle-dark.svg" />
    <img src="brand/readme/lifecycle-light.svg" alt="Five steps. 1 AI proposes: the procurement agent turns an objective into six bounded request fields; it never sees or names a payee address and cannot sign, pay or approve. 2 Institutions authorize: both exchange encrypted Travel Rule data, screen, and sign consent to the exact payment; HSK mainnet records the co-signed clearance, or a refusal. 3 Wallet signs: a separate payer-signer process holds the only payer key. 4 HSP settles test USDC on Ethereum Sepolia. 5 TravelPass proves: the receiving institution countersigns the settlement on HSK mainnet and anyone can verify the proof bundle." width="640" />
  </picture>
</p>

Under the hood: the agents agree terms over **A2A v1.0** and the vendor's agent creates the HSP order. The principal's **EIP-712 mandate** bounds what the agent may buy. The institutions exchange **IVMS101** Travel Rule data encrypted with X25519 + XChaCha20-Poly1305, and each decides under its own policy. Both co-sign a clearance on HSK (`ComplianceLedger`), then each signs an EIP-712 consent to the exact HSP preparation. The payer signer checks all of it, plus the owner's approval of that exact digest, before it signs HSP's returned EIP-712 payload. HSP's **Agentic Payment MCP** and Gateway execute the **x402 v2 / EIP-3009** payment. TravelPass re-reads the receipt over several public RPCs, and the ledger records the settlement only with the receiving institution's countersignature.

<p align="center">
  <img src="brand/readme/control-room-gate.jpg" alt="Control Room on the public site: the Before Signing approval drawer lists the recipient, payer, raw and human-readable amount, network and team, then every TravelPass check (mandate valid, Travel Rule exchanged, screened by both institutions, pre-cleared, verify-before-sign checks) above Approve and Decline buttons" width="880" />
  <br /><sub>Approval gate 1 in the Control Room, replayed in the browser from the sandbox engine (simulated rail, local chain). A person sees every check before the payer signs.</sub>
</p>

## Verify it yourself

```bash
pnpm install --frozen-lockfile
LEDGER_NETWORK=hsk-mainnet pnpm proof:verify \
  --file docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json \
  --principal-signer 0x4bFf6A10E51d47F90138D3427E9a438e9b550D41 \
  --owner-approver 0xe8EB3d5f48A31eEbC5421e6EebedB1dcb3263521
```

The verifier reads HSK mainnet and Sepolia through public RPCs and trusts only [`deployments/177.json`](deployments/177.json), never addresses taken from the bundle. The bundle (SHA-256 `42488cf4…4975`) passed 31/31 checks with full assurance on the operator's VM, from a separate clean clone, and in a [recorded run on another machine](docs/proof/live-2026-12-02/verify-separate-machine-2026-12-02.txt) with no TravelPass key. The two addresses are the principal signer and owner approver the operator chose. They are not recorded on chain, so the `trusted-principal` and `trusted-owner-approver` checks confirm only that the bundle matches the addresses published here. The verifier also lists what it cannot establish: the real service purpose, cumulative daily spend and step-up authenticity.

**No install:** open [Verify](https://agdanish.github.io/travelpass-public/#/verify) on the public site, load the example bundle, change the payee or the amount, and watch the check fail even with a recomputed integrity hash. That example bundle comes from the local sandbox, and the browser runs only the 16 bundle-only checks (partial assurance); full assurance needs the command above. The search bar at the top of Verify looks up only what the site itself holds (on the public site, the sandbox runs replayed in your browser), not the 2 Dec mainnet runs: open their hashes through the explorer links above, or load a published bundle into the bundle verifier.

<p align="center">
  <img src="brand/readme/tamper-fail.jpg" alt="Tamper demo: the original synthetic bundle passes with partial assurance; the copy with a changed payee and a recomputed integrity hash fails with exact-payment-consent and transaction-binding" width="880" />
  <br /><sub>Change the payee and recompute the hash, as an attacker would: the signatures and bindings still catch it.</sub>
</p>

## What HSP provides and what TravelPass adds

| HSP provides or requires ([Agentic Payment guide](https://dorahacks.io/hackathon/hskchainseoul/agentic-payment-guide)) | TravelPass adds on top |
|---|---|
| Cart and Payment Mandates (AP2-aligned), x402 v2, EIP-3009 signing | The **payee's institution** decides on the exact prepared payment **before the payer signs**, and can refuse it (implemented and covered by tests; the live refusals so far are the paying side's) |
| Two human approvals; sign only the returned EIP-712 | Both institutions sign over that **exact** HSP preparation, bound to the principal's mandate and recorded on HSK |
| Gateway execution and payment statuses | A **separate payer signer** that refuses anything else, one authorization per clearance record, and a spending audit against the chain |
| No duplicate order on an uncertain outcome | A **countersigned settlement** on HSK, and recovery that re-anchors a confirmed payment **without paying again** |
|  | A **portable proof bundle** that anyone verifies offline and against HSK and the settlement chain |

We treat the left column as conformance requirements, not as our features.

**Measured, same rail and terms.** In a [paired experiment](docs/release/CONTROLLED_COMPARISON.md) of fifteen scenarios, two documented single-party HSP agents and TravelPass faced the same orders. A careful single-party agent already catches payloads changed after approval. In six institutional cases (receiving-institution veto, principal revocation, wrong institutional signer, expired clearance, replayed evidence, a regulator's late deny-list entry) both agents paid and TravelPass refused before the payer's wallet signed. These are local mock results, not a production benchmark. Mandates, screening and Travel Rule exchange exist elsewhere; our contribution is binding them to one specific HSP agent payment with evidence anyone can inspect ([positioning](docs/release/POSITIONING.md)).

## Trust boundaries and honest scope

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/readme/trust-boundaries-dark.svg" />
    <img src="brand/readme/trust-boundaries-light.svg" alt="Seoul side: the procurement agent holds no payment key; the sending institution node and the separate payer signer each hold their own key, and the signer is the only process that loads the payer key. Hong Kong side: the vendor agent and the receiving institution node with its own key. HSP QA settles on Ethereum Sepolia; HSK mainnet holds the registry and ledger; anyone can verify the proof bundle. One operator administers both institutions in this prototype." width="640" />
  </picture>
</p>

- **Two networks, on purpose.** HSP moves test USDC on Ethereum Sepolia (organizer Q&A Q25 and Q30). HSK Chain mainnet records the clearance, the countersigned settlement and refusals; no value moves on it. The two are linked by signed records, not by atomic cross-chain settlement.
- **One operator holds every key.** Registry admin, regulator deny list, both institution signers, principal, owner approver, payer signer and vendor. "Bilateral" here means two keys and two processes, not two independent organisations.
- **Fictional parties.** Institutions, companies, people, KYC data and watch-lists are fictional. This is a prototype: not legal compliance, not audited, not a licensed service. No customer, pilot or external security review exists yet.
- **The website is a replay.** The public site runs the full app on recorded responses of the real sandbox engine, in your browser, and says so on every page. No wallet, chain, HSP call or model is involved there. The live evidence is the table above.
- **Code that ran.** Testnet runs on commit `5d7882c`, mainnet runs on `b02322b`. Later commits changed the UI and documents and, in `f651288`, the HSP MCP transport (unit-tested only). Review item F2 (a void after `finalizePayment` could mislabel an authorization that might still settle before `validBefore`) was fixed in code after the live runs (`0f0de34`: the void now waits for the signer's settlement-chain audit; unit, regression and integration tested); the live runs used the old behaviour.
- **Not yet done.** The receiving institution's veto run live (it is covered by tests); independent operators; an external security review.

Security detail: [guarantee matrix](docs/security/GUARANTEE_MATRIX.md) · [signer boundary](docs/security/SIGNER_BOUNDARY.md) · [agentic threats](docs/security/AGENTIC_THREATS.md) · [proof bundles](docs/security/PROOF_BUNDLES.md) · [institution isolation](docs/security/INSTITUTIONS.md).

<details>
<summary><b>English and Korean, light and dark</b></summary>
<p align="center"><img src="brand/readme/reviewer-path-ko-dark-390.jpg" alt="The Reviewer Path in Korean, dark theme, at phone width" width="300" /></p>
<p align="center"><sub>Every page ships in English and Korean, in light and dark themes, down to 320 px wide. Screenshot provenance: <a href="brand/readme/SCREENSHOTS.md">brand/readme/SCREENSHOTS.md</a>.</sub></p>
</details>

## Where to look, by time available

| Time | Path |
|---|---|
| 1 minute | This page down to here, then one explorer link from [Three outcomes](#three-outcomes-on-hsk-mainnet). |
| 3 minutes | The [Reviewer Path](https://agdanish.github.io/travelpass-public/#/judge): four decisions, each with its evidence. |
| 10 minutes | Run S1 in the [Control Room](https://agdanish.github.io/travelpass-public/#/app) and approve twice, then run S2 and S3; tamper with a bundle on [Verify](https://agdanish.github.io/travelpass-public/#/verify). |
| Deep review | The [judge guide](docs/release/JUDGE_GUIDE.md), the [evidence catalogue](docs/evidence-catalogue/EVIDENCE_CATALOGUE.md) (live, historical, simulated and test, labelled per claim), [anonymous verification steps](docs/evidence-catalogue/VERIFY_ANONYMOUSLY.md), then the commands below. |

## Track 2 mapping

| Track 2 text | Component | Evidence |
|---|---|---|
| Use HSP's API for agent-to-agent payments | `packages/hsp` (`HspAdapter` + `McpTransport`) to the HSP Agentic Payment MCP: all 8 tools implemented, 7 exercised live | HSP ids on `/proof` |
| The Payment Agent takes the receiving agent's payment terms | The vendor agent's `create_order` result, delivered over **A2A v1.0** | flow events (`TERMS_RECEIVED`) |
| … and creates a Payment Mandate | `prepare_payment`, verify-before-sign checks (VBS-1 to VBS-10), `finalize_payment`, `payment_mandate_json` | `PAYMENT_PREPARED`, `SIGNED` |
| After completing the wallet signature | EIP-712 signature of HSP's `eip712`, only after human approval 1 | approvals; `approvalsHash` on HSK |
| HSP's Gateway verifies and executes the on-chain payment | `submit_payment` (after approval 2), `query_payment` every 15 s, and TravelPass's own on-chain check | settlement tx links |
| Deploy the project's smart contract on HSK Chain | `TravelPassRegistry` and `ComplianceLedger` on **HSK mainnet** (chain 177, 2 Dec 2026, commit `b02322b`) and HSK testnet (chain 133, 28 Nov 2026). The earlier `d9090db` testnet deployment is kept as the trust anchor of historical proofs | `deployments/177.json`, `deployments/133.json`, `deployments/history/` |

## Contracts

| Contract | Purpose | HSK mainnet (177) | HSK testnet (133) |
|---|---|---|---|
| `TravelPassRegistry` | Institutions (signer, X25519 key), agents, freeze and revoke, regulator deny list | [`0xa4fcc817…38c9`](https://hsk.blockscout.com/address/0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9) (source-verified) | [`0xf74Ba092…1Df5`](https://testnet-explorer.hskchain.net/address/0xf74Ba092b608146F26a49d501a9dd9ED2Ce91Df5) |
| `ComplianceLedger` | EIP-712 co-signed clearance; settlement countersigned by the receiving institution (one per authorization nonce); refusal; void | [`0x5442BB24…e53d`](https://hsk.blockscout.com/address/0x5442BB241037057Ea47B2D5f1512413857C1e53d) (source-verified) | [`0xD37f5c71…A069`](https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069) |

Records: [`deployments/177.json`](deployments/177.json), [`deployments/133.json`](deployments/133.json). Solidity 0.8.36, OpenZeppelin 5.6.1, Foundry 1.5.1. The standard-JSON inputs in `contracts/artifacts/` reproduce the bytecode. The superseded first deployment stays in [`deployments/history/`](deployments/history/) so historical proof bundles still verify against their own anchor.

## Run it locally (simulated payment rail, no keys)

Requirements: Node 22.12 or later, pnpm 10 (`corepack enable`), Foundry's `anvil` on PATH.

```bash
pnpm install
pnpm demo              # local chain, contracts, node and web app on http://localhost:4000
pnpm demo:isolated     # two institution processes with separate keys, policies and databases
pnpm scenario S1       # or S2 S3 S4 S5 S5b S6: a headless timeline
pnpm release:reproduce --flagship
```

Tests: `pnpm lint && pnpm typecheck && pnpm test` · `pnpm contracts:test` · `pnpm test:int` (every scenario on anvil) · `pnpm test:e2e` (Playwright). Integration API: payment intents at `POST /api/v1/payment-intents` ([contract](docs/release/INTEGRATION_CLIENT.md)). Every route and action with its live, local or demo status: [functional inventory](docs/release/FUNCTIONAL_INVENTORY.md).

<details>
<summary><b>All scenarios (S1 to S6)</b></summary>

| ID | What happens |
|---|---|
| **S1** | Cross-border purchase: discovery over A2A, the vendor's HSP order, mandate and Travel Rule data verified by both institutions, co-signed clearance on HSK, HSP prepare, verify-before-sign, **approval**, sign, finalize, **approval**, submit, poll, independent on-chain check, countersigned settlement on HSK, delivery |
| **S2** | The ranker picks the cheapest vendor, which is deny-listed: refused **before the payer signs**; the refusal is recorded |
| **S3** | A compromised vendor agent's order pays an attacker: caught by the terms check (and VBS-3 behind it) |
| **S4** | Harbourline freezes the Kowloon agent on HSK: participating controlled flows refuse the next signing or submission check. Signatures already issued cannot be recalled |
| **S5** | 2.00 USD against a 1.00 USD mandate: a one-time **step-up** approval, folded into `authorityHash` |
| **S5b** | Four 0.30 USD slices within seconds: the third trips **STRUCTURING** (a fixed 120 s window; spacing payments further apart evades this demo rule) |
| **S6** | The regulator API verifies a selected record against HSK before returning plaintext; its shared key can decrypt more than the selected record |

</details>

<details>
<summary><b>The six Know-Your-Agent questions</b></summary>

| Question | TravelPass answer |
|---|---|
| Who is the principal? | IVMS101 originator and beneficiary data exchanged between the institutions; a `principalRef` on HSK |
| What is the agent allowed to do? | A principal-signed **AgentAuthority** mandate (purposes, limits, assets, jurisdictions, expiry) inside the encrypted Travel Rule envelope, verified by both institutions |
| Whose instruction is this? | `authorityHash` at clearance; `approvalsHash` commits the recorded approval decisions and the exact terms shown. The signer also requires the owner's EIP-712 approval of the exact digest, which `pnpm proof:verify --owner-approver` checks |
| Who owns the sanctions hit? | Both institutions screen (against fictional lists) before the payer signs; the institution that finds it records the refusal |
| What will the agent learn to game? | `STRUCTURING`: three sub-limit payments to one payee within 120 s |
| How do you take the authority back? | Controlled signers recheck registry freezes and local withdrawal before signing and submission; issued token signatures cannot be recalled |

</details>

<details>
<summary><b>Live mode (HSP QA and HSK Chain), operator only</b></summary>

Live payments run only from a machine whose public IP HSP Operations allowlisted. A human approves **before signing and again before submitting** every payment. The agent never funds wallets, never grants token approvals and never builds x402 payloads.

```bash
bash scripts/server-setup.sh          # once, on the fixed-IP server: Node, dependencies, keys (.env.local, mode 600)
pnpm hsp:discover                     # schemas, chain config and a 0.01 USD order; never signs
pnpm hsp:smoke                        # 0.01 USD end to end with both approvals
pnpm rehearsal:preflight --network hsk-testnet --fresh   # read-only readiness check
pnpm anchor:recover --flow <id>       # owner-gated anchor recovery for a confirmed payment (dry run by default)
pnpm proof:export                     # docs/PROOF.md and proof.json for the static site
```

Live runs use the isolated topology (two institution processes, the payer signer and the coordinator): [`docs/release/TESTNET_REHEARSAL.md`](docs/release/TESTNET_REHEARSAL.md). Mainnet writes require `CONFIRM_MAINNET=yes` and the owner's approval at every step.

Earlier live evidence: 20 HSP QA smoke payments ([`docs/proof/hsp-receipts.json`](docs/proof/hsp-receipts.json)), six scenario settlements ([`docs/PROOF.md`](docs/PROOF.md)), the 28 Nov isolated-topology rehearsal ([settlement](https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563)), and a [public-RPC re-check](docs/research/live-evidence-recheck-2026-11-27.json) of all 27 recorded settlements.

</details>

## Repository map

```
contracts/        TravelPassRegistry, ComplianceLedger, MockUSDC3009 (sandbox and tests only)
packages/core     canonical JSON, envelope crypto, IVMS101, mandate and clearance EIP-712, screening, policy, verify-before-sign, flow state machine
packages/hsp      HSP adapter (mock or MCP), guide-faithful mock, normalizers, poller, settlement verifier
packages/chain    viem clients, registry, ledger and token clients, multi-RPC receipt evidence
packages/a2a      A2A v1.0 Agent Cards (TravelPass and x402 extensions), JSON-RPC server and client
packages/ai       advisory planner, ranker and explainer with deterministic fallbacks
packages/config   pinned chains and tokens, environment schema, deployments
services/node     institution nodes, payer signer, coordinator, agents, approvals, regulator view, REST and SSE
apps/web          the web app (Reviewer Path, Control Room, Proof, Verify and 16 more pages, English and Korean)
docs/             proof, security, release evidence, evidence catalogue, submission, specification
```

## AI tools used

AI coding agents (GitHub Copilot and Anthropic Claude, recorded as commit co-authors in the private development repository; see [HISTORY.md](HISTORY.md)) assisted implementation and review. The human team chose the problem and the design, coordinated with the organizers and HSP, operates the live machine, funds the wallets and makes every live payment approval.

## License

MIT, see [LICENSE](LICENSE). Scene designs adapted from licensed Motionsites templates ([terms and media table](docs/design/motion-licence.md)).

<sub>Links: [DoraHacks BUIDL](https://dorahacks.io/build/51746) · [public repository](https://github.com/agdanish/travelpass-public) · [website](https://agdanish.github.io/travelpass-public/) · [proof index](docs/PROOF.md) · [history](HISTORY.md)</sub>
