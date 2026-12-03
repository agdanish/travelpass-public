# TravelPass: judge quickstart (one page)

**What it is.** TravelPass is a Track 2 prototype. An AI procurement agent pays a vendor's agent through **HashKey HSP**, but its payer signer signs nothing until **both** institutions sign the **exact** prepared payment (payee, amount, token, chain, nonce). The receiving institution can refuse **before the payer's wallet signs**. A separate signer process holds the payer key and refuses anything else. Clearance and settlement are anchored on **HSK Chain**, with the receiving institution's countersignature. A portable proof bundle lets you check the whole chain of authority. All institutions are **fictional**, and one operator runs both of them.

## What is live, what is simulated

| Class | What | Where to check |
|---|---|---|
| **Live, historical** (28 Nov 2026, build **before** the 29 Nov hardening) | One HSP QA payment: `payment-safe`, exactly 500051 raw test USDC on Sepolia; clearance and countersigned settlement on the HSK testnet ledger; spending audit 1 matched / 0 unexplained; owner-held v4 bundle 30/30 (not published; superseded by the 2 Dec bundles). The flow was scripted, not AI-driven | [Sepolia tx](https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563) · [clearance](https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b) · [countersigned settlement](https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde) · [ledger](https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069) (chain 133) |
| **Live, 2 Dec 2026** (mainnet on commit `b02322b`, testnet on `5d7882c`) | HSK **mainnet** (177) contracts from commit `b02322b`. Mainnet S1, AI-driven (Gemini turned the objective into six bounded fields; the deterministic ranker picked the vendor Kowloon from them, the same supplier the default weights pick): `payment-safe`, exactly 500101 raw test USDC on Sepolia, clearance and countersigned settlement on 177, spending audit 1 matched / 0 unexplained, published v4 bundle 31/31 full assurance. Mainnet S2 refused `DENYLIST_BENEFICIARY` by the paying side's institution, with a refusal record on 177; mainnet S3 refused `PAYEE_MISMATCH` (coordinator cancellation, no ledger record). The same day on testnet (133): S1 and an AI-driven payment settled (each 31/31), S2 refused on the ledger, S3 cancelled. No duplicate payment | [2 Dec live evidence](../proof/live-2026-12-02/README.md) · [`deployments/177.json`](../../deployments/177.json) · [Sepolia tx](https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829) · [clearance](https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16) · [countersigned settlement](https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac) · [S2 refusal](https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7) (chain 177) |
| **Offline model run** | Gemini and a local Qwen ran the procurement scenarios; an over-mandate instruction was refused before the payer signed; no payment | `docs/release/AI_SCENARIOS_GEMINI_RUN.json` |
| **Local sandbox** (anvil + simulated HSP rail) | Everything you run below: the AI path, veto, deny-list, payee substitution, signer boundary, recovery, tamper rejection | commands below |
| **Not claimed** | A live run of the receiving institution's veto (tests only), Blockscout source verification of the **testnet** ComplianceLedger (both mainnet contracts are source-verified since 2 Dec) | [2 Dec live evidence, limits](../proof/live-2026-12-02/README.md#limits-stated-plainly) |

The claim-by-claim classification is in [`docs/evidence-catalogue/EVIDENCE_CATALOGUE.md`](../evidence-catalogue/EVIDENCE_CATALOGUE.md). The machine-checked source is [`docs/release/evidence/manifest.json`](../release/evidence/manifest.json).

## No install (2 minutes)

Open https://agdanish.github.io/travelpass-public/#/judge. It shows the value sentence, the explorer links for the recorded live runs, the comparison table and a **tamper demo**. Click **Change Payee** with **Recompute Integrity Hash** on: the original bundle passes and the tampered one fails (`exact-payment-consent`, `transaction-binding`). The page is static and initiates nothing.

## Run it locally: three commands

You need Node ≥ 22.12, pnpm 10 (`corepack enable`) and Foundry's `anvil` on `PATH`. Use Linux, macOS or WSL; on Windows, see the note at the end.

```bash
pnpm install --frozen-lockfile
pnpm demo                      # anvil + contracts + node + web on http://localhost:4000 (simulated rail)
pnpm demo:isolated --once --proof-out ./s1-bundle.json   # 4 OS processes; payer key only in the signer
```

**What to click** (`http://localhost:4000/?motion=off#/app`):
1. Run **S1** (cross-border happy path). It pauses at **Before Signing**: read the exact payee, amount and checks, then click **Approve**. Approve again at **Before Submitting**. The flow ends with the dataset delivered.
2. Run **S2**: a deny-listed vendor is `REFUSED` before the payer signs, and the refusal is written to the ledger.
3. Run **S3**: a compromised vendor changes the payee, and it is caught (`PAYEE_MISMATCH`).

Headless instead: `pnpm scenario S2`, `pnpm scenario S3`.

## Verify a proof

```bash
pnpm proof:verify --file ./s1-bundle.json --accept-partial
pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json --accept-partial
```

Both print `"assurance": "partial"` and exit 0. Offline verification is always partial; without `--accept-partial` the exit code is 2. Full assurance needs trusted anchors and RPCs: `--principal-signer <addr> --owner-approver <addr>` plus RPC URLs (`docs/security/PROOF_BUNDLES.md`).

To see the receiving institution's veto as a test:

```bash
pnpm vitest run --project integration --reporter=verbose test/integration/isolated.test.ts -t "independently refuse"
```

Read-only checks of the live records (network required, no keys): `pnpm ledger:check --network hsk-mainnet` (recorded output: [`ledger-check-mainnet.txt`](../proof/live-2026-12-02/ledger-check-mainnet.txt)), `pnpm ledger:check --network hsk-testnet`, and the `pnpm settlement:check …` line in [`docs/release/JUDGE_GUIDE.md`](../release/JUDGE_GUIDE.md). To verify the published mainnet bundle with full assurance, use the `LEDGER_NETWORK=hsk-mainnet pnpm proof:verify …` command in the [2 Dec live evidence](../proof/live-2026-12-02/README.md#verify-it-yourself).

## Known limits (stated, not hidden)

- One operator runs both fictional institutions on one host (separate processes and keys).
- The receiving institution's veto is shown by tests, not by a live run; live S2 is the paying side's deny-list refusal.
- The testnet ComplianceLedger is not source-verified on Blockscout (both mainnet contracts are).
- The in-browser verifier runs the 16 bundle-only checks (partial assurance); `pnpm proof:verify` adds 3 trust-anchor and 12 public-RPC checks for 31/31, full assurance.
- Custody is process separation, not HSM or MPC.
- Issued token authorizations cannot be recalled.
- The ledger cannot read the settlement chain.
- No external security review and no customer validation.

Details are in [README § scope](../../README.md#security-and-honest-scope).

**Windows note** (checked 2 Dec):
- `pnpm site:build` fails under cmd. Run it from Git Bash or WSL, or use `cd apps/web && VITE_STATIC=1 pnpm exec vite build --outDir dist-site --base ./`.
- With `core.autocrlf=true`, `pnpm evidence:check` reports SHA-256 mismatches on `docs/release/AI_SCENARIOS_*.json`, because Git converted the line endings. The committed files match the manifest. Clone with `git -c core.autocrlf=false clone …`.
