# Judge guide: verify the narrow claim

TravelPass is a prototype for a fictional Korean procurement agent buying a Hong Kong vendor's dataset. The sending institution checks delegated authority; the receiving institution can independently refuse. Both consent to the same exact HSP payment preparation. HSP moves the funds; HSK stores the clearance and audit trail.

**No install:** the site's `#/judge` route (Reviewer Path, first item in the header) puts the value sentence, the explorer links for the recorded live runs (the HSK mainnet slot is filled from the evidence manifest), the comparison rendered from [BASELINE_COMPARISON.json](./BASELINE_COMPARISON.json) and an in-browser tamper demo on the synthetic sandbox bundle on one page. It works on the static build with no backend and initiates nothing.

## What was verified live (2 Dec 2026)

Full hashes, flows and verification steps are in the [2 Dec live evidence](../proof/live-2026-12-02/README.md) and [RUNS.json](../proof/live-2026-12-02/RUNS.json). Payments are HSP QA (test USDC on Ethereum Sepolia); HSK Chain records the clearance, the refusals and the countersigned settlement, not the token transfer.

- **HSK mainnet (177):** TravelPassRegistry `0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9` and ComplianceLedger `0x5442BB241037057Ea47B2D5f1512413857C1e53d`, deployed from commit `b02322b` ([`deployments/177.json`](../../deployments/177.json), explorer [hsk.blockscout.com](https://hsk.blockscout.com)). Both are source-verified on Blockscout (registry 09:00:54 UTC, ledger 09:30:57 UTC, 2 Dec).
- **Mainnet S1, AI-driven:** Gemini `gemini-3.5-flash-lite` turned a natural-language objective into six bounded fields and the deterministic ranker picked the vendor Kowloon from them (the same supplier the default weights pick). HSP status `payment-safe`, 500101 raw test USDC on [Sepolia](https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829); [clearance](https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16) and [countersigned settlement](https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac) on 177. Spending audit: 1 matched, 0 unexplained. The [proof bundle](../proof/live-2026-12-02/mainnet-s1-ai-bundle.json) (v4) passes 31/31 with full assurance, verified on the VM, from a separate clean clone and on a different machine and network.
- **Mainnet S2:** refused `DENYLIST_BENEFICIARY` before the payer signed; [refusal record](https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7) on 177, signed by the paying side's institution. This is the paying side applying the registry deny list, not the receiving-institution veto.
- **Mainnet S3:** refused `PAYEE_MISMATCH` before the payer signed; a coordinator cancellation, so there is no ledger record.
- **Testnet (133), same day, commit `5d7882c`:** S1 and an AI-driven payment settled (each proof 31/31, full assurance), S2 refusal on the ledger, S3 cancelled.
- **No duplicate payment:** the payer sent exactly three USDC transfers on 2 Dec, the three settlements, and none during S2 or S3.

## Historical live run (28 Nov 2026)

The isolated system, at the 28 Nov build (before the 29 Nov hardening F2-F8; superseded by the 2 Dec runs above), ran one HSP QA payment on the owner's allowlisted host, with three human approvals. The publicly checkable facts:

- **Settlement:** [Sepolia tx `0xbfa1…d563`](https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563), Transfer of exactly 500051 raw plus `AuthorizationUsed`, HSP status `payment-safe`.
- **HSK testnet:** [clearance](https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b) and [countersigned settlement](https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde) on the [current ledger](https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069). The record is `Settled`, and its authorization nonce is consumed.
- **Check these yourself, read-only, with no keys:** `pnpm ledger:check --network hsk-testnet` lists the record. This command re-verifies the settlement receipt across independent public RPCs:

  ```
  pnpm settlement:check --tx 0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563 --token 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 --payer 0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5 --pay-to 0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7 --value 500051 --nonce 0x656ce7757a0c9b8d52b10fd02c148745440bfaa010edbc28b1102c90dbaccd0e
  ```
- **Owner-held, reported with full output:** the signer's spending audit (1 matched debit, 0 unexplained) and the v4 proof bundle (30/30 checks with `pnpm proof:verify`). This 28 Nov bundle is not published; the 2 Dec bundles above are.

## Five-minute technical review

1. Read [scope and security boundaries](../../README.md#security-and-honest-scope), then the [requirement matrix](./TRACEABILITY.md).
2. Run `pnpm install --frozen-lockfile` with Node 24, pnpm 10.28 and Foundry/anvil available. Run `pnpm demo:isolated`. It starts four OS processes: the coordinator, two institution workers and a **separate payer signer**; at runtime only the signer process loads the payer key (the demo harness that provisions the fresh keys, and auto-signs owner approvals unless `--manual-owner`, has seen all of them, as any bootstrap does). The printed URL serves the Control Room. The console labels fictional entities and the simulated rail, and prints the signer's `/health`, `/audit` (on-chain spending reconciliation) and `/issued` endpoints. Add `--manual-owner` to approve the exact signature yourself with the printed `pnpm signer:approve` command; by default a harness-held key stands in for the owner's device. Coordinator-compromise tests: `pnpm vitest run --project integration test/integration/signer-boundary.test.ts test/integration/spending-audit.test.ts`.
3. S1 completes through two separate institution OS processes, separate credentials/policies/stores and a coordinator holding neither institution key. Inspect the two `/health` endpoints printed by the launcher for distinct public signer identities/PIDs. The common administrative owner is explicitly disclosed.
4. Review/run `pnpm test:int`: the receiving institution's stricter amount policy refuses before wallet signing; altered consent, offline counterparty, payer/payee freezes and revoked/expired authority also fail closed. S3 shows recipient substitution. These are regression tests, not claims of live adversarial payments.
5. At `#/verify`, download/load the [simulated proof bundle](../../apps/web/public/proof-bundles/sandbox.json). Change a recipient or consent and observe failure. Follow the [independent RPC procedure](../security/PROOF_BUNDLES.md) to verify trusted signers, ledger binding and settlement logs while a reproduced sandbox is running.

## Evidence generations must not be combined

- [Historical live v1 proof](../PROOF.md), [HSK testnet deployment](../../deployments/133.json), [recorded proof snapshot](../../apps/web/public/proof.json): actual HSP QA receipts, using Ethereum Sepolia settlement and HSK testnet compliance records. Twenty smoke payments plus six scenario settlements are historical evidence, not 26 production customers.
- **Live runs (2 Dec; mainnet on `b02322b`, testnet on `5d7882c`):** the [2 Dec live evidence](../proof/live-2026-12-02/README.md). One operator administers all roles on one VM (separate processes and keys); do not treat these runs as production volume.
- **Live run (28 Nov, pre-hardening build):** the historical facts above. It is one payment on HSP QA and HSK testnet, run by one operator; do not treat it as production volume.
- Security, isolation, consent and bundle regression tests: local anvil and mock execution. The simulated bundle's signatures and transactions come from real execution, but they are never presented as public-chain HSP receipts.
- Mainnet: [`deployments/177.json`](../../deployments/177.json) and the 2 Dec receipts are published. Both mainnet contracts are source-verified on Blockscout (2 Dec); the testnet ComplianceLedger is not; the receiving-institution veto is shown by tests, not by a live run.

## Official evaluation fit

The organizer's [Q&A](https://dorahacks.io/hackathon/hskchainseoul/q&a) Q12 names completeness, logical clarity, technical rationality and practical implementability. Completeness is demonstrated by the request-to-reconciliation slice and refusal cases; clarity by one procurement story; rationality by exact transaction binding and explicit trust boundaries; implementability by reproducible commands and separate signer services. These demonstrate coverage, not a judge-awarded score.

The [event details](https://dorahacks.io/hackathon/hskchainseoul/detail) and Q18 allow testnet submission, while mainnet obligations apply to selected demo teams/prize payout. Q25/Q30 address QA payments with mainnet application contracts. Q31 says a PDF pitch deck is not mandatory. The deadline currently stated is 3 Dec 2026 at 13:00 KST / 09:30 IST; organizer updates govern. Remote participation is permitted, with Seoul attendance prioritized for demo selection. Owner dashboard confirmation of Track 2, final URLs and attendance remains necessary.

Current [release gates](./GATES.md) disclose access/submission blockers. Video production is deferred by the owner and remains a separate submission item.
