# Live evidence, 2 December 2026

Everything here comes from real runs on the OCI VM. The approval-gated deployment controller drove the runs, and each payment, contract deployment and refusal needed the owner's typed approval. Each claim below can be checked on public chains with no account and no key.

**Networks.** Payments are HashKey HSP QA payments in test USDC on Sepolia (chain 11155111). The bilateral clearance, the receiving institution's countersigned settlement and the refusal records are written to the TravelPass ledger on HSK Chain mainnet (177) and HSK Chain testnet (133). HSK mainnet records clearance and settlement; it does not move the USDC, which HSP settles on Sepolia.

## Contracts on HSK mainnet (chain 177)

| Contract | Address | Deploy transaction |
|---|---|---|
| TravelPassRegistry | `0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9` | `0xf8584113678c6161a406742b8c8852b787ae901ca72ac87575528c77e026a540` (block 30927369) |
| ComplianceLedger | `0x5442BB241037057Ea47B2D5f1512413857C1e53d` | `0x1a0236db0ea7a09131ef016423f01574980ad3df30b972181ecb64ac158fbf5a` (block 30927371) |

Record: [`deployments/177.json`](../../../deployments/177.json), built from source commit `b02322b`. Both contracts are source-verified on Blockscout (TravelPassRegistry 09:00:54 UTC, ComplianceLedger 09:30:57 UTC, 2 Dec 2026).

## Runs

| Scenario | Network | Flow | Outcome | Transactions |
|---|---|---|---|---|
| S1, AI-driven procurement (Gemini `gemini-3.5-flash-lite`) | HSK mainnet 177 + Sepolia | `01a23605-e480-7960-ba43-575f27384c99` | DONE, HSP `payment-safe`, 500101 raw USDC | clearance `0xc853d60c…9a16` (177), settlement `0xf659bbb2…f829` (Sepolia), countersigned settle `0x07cca599…58ac` (177) |
| S2, deny-listed beneficiary | HSK mainnet 177 | `01a2360b-51c3-72f6-b8c9-bbc6813505f8` | REFUSED `DENYLIST_BENEFICIARY` before the payer signed | refusal `0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7` (177) |
| S3, manipulated payee | HSK mainnet 177 | `01a2361e-cae2-78fa-be89-9965b354d273` | REFUSED `PAYEE_MISMATCH` before the payer signed | none (coordinator cancellation) |
| S1 | HSK testnet 133 + Sepolia | `01a235cf-9ae0-7910-bc84-7da705cf4484` | DONE, 500101 raw USDC | clearance `0xed4cbc68…a50d`, settlement `0xad399260…8892`, settle `0xaba71eb1…b2f3` |
| AI-driven procurement | HSK testnet 133 + Sepolia | `01a235df-635e-777f-91d7-279462df695e` | DONE, HSP `payment-safe`, 500051 raw USDC | clearance `0x9c293960…fd65`, settlement `0x1a9b91d4…e32c`, settle `0x5a480dd9…ac35` |
| S2 | HSK testnet 133 | `01a235d7-78ad-716b-b593-fd9749af7da2` | REFUSED `DENYLIST_BENEFICIARY` | refusal `0x3ea829eef9745078c5d1ab4d630027846f71dbb7f8fd8bcce032e910221b8267` (133) |
| S3 | HSK testnet 133 | `01a235db-5bcd-7a51-aee2-ded20e1c257b` | REFUSED `PAYEE_MISMATCH` | none (coordinator cancellation) |

Full hashes and the controller's recorded checks: [`RUNS.json`](./RUNS.json).

**No duplicate payment.** In the two days to 2 Dec 09:40 UTC, the payer `0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5` sent exactly three USDC transfers on Sepolia: the three settlements above (500101, 500051 and 500101 raw). Its balance did not change across S2 and S3. The mainnet payer signer's spending audit shows 1 matched debit, 0 unexplained and 0 outstanding ([`spending-audit-mainnet.json`](./spending-audit-mainnet.json)).

## Portable proofs

| File | SHA-256 | Result |
|---|---|---|
| [`mainnet-s1-ai-bundle.json`](./mainnet-s1-ai-bundle.json) | `42488cf416fda2c4edc0c2050e36b364f2a018ab52f86832c9af9329a8e64975` | v4, full assurance, 31/31 |
| [`testnet-s1-bundle.json`](./testnet-s1-bundle.json) | `b0a7c6e14c55ee671a915dc86a7b0b4e5868d9d6e3ef30bdc15c5fc53f259eea` | v4, full assurance, 31/31 |
| [`testnet-ai-bundle.json`](./testnet-ai-bundle.json) | `d23096ed5b71581a77ac55d333a3c8475778d8f96beaa13c4ccf10f5355183cb` | v4, full assurance, 31/31 |

The mainnet and testnet S1 bundles were each verified three times, with the same result every time:
1. on the VM right after the run;
2. on the VM from a separate clean clone of the pinned commit;
3. on a different machine and network, using only public RPCs and trust anchors checked against the deploy receipts.

The testnet AI-driven bundle was verified twice, in steps 1 and 3, with the same result.

The bundles contain no reusable authorization. They carry the EIP-712 message, but its nonce is already consumed on Sepolia and recorded on HSK. Travel Rule and screening data appear only as hashes.

### Verify it yourself

```bash
pnpm install --frozen-lockfile
LEDGER_NETWORK=hsk-mainnet pnpm proof:verify \
  --file docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json \
  --principal-signer 0x4bFf6A10E51d47F90138D3427E9a438e9b550D41 \
  --owner-approver 0xe8EB3d5f48A31eEbC5421e6EebedB1dcb3263521
```

A recorded run of exactly these commands from a machine other than the operator's VM (an ephemeral cloud container with no TravelPass key, 2 Dec 2026): [`verify-separate-machine-2026-12-02.txt`](./verify-separate-machine-2026-12-02.txt), 31/31 checks with full assurance for all three bundles.

For the testnet bundles, use `LEDGER_NETWORK=hsk-testnet`. The verifier reads HSK and Sepolia through public RPCs. It trusts only `deployments/<chain>.json`, never addresses taken from the bundle. Change any byte of a bundle and it fails.

## Model run

[`ai-procure-mainnet.json`](./ai-procure-mainnet.json) and [`ai-procure-testnet.json`](./ai-procure-testnet.json) record what the model did:
- the natural-language objective;
- the model's provider response id and the SHA-256 of its raw answer;
- the bounded structured result after strict validation;
- the scoring of every candidate.

In both runs the model turned the objective into bounded fields (coverage, freshness, priority) and TravelPass's deterministic ranker picked the vendor Kowloon from them. That is the same supplier the default weights pick for this objective, so these runs show the model driving a live payment through every guard; they do not show it changing the outcome. The controlled scenario runs in [`docs/release/AI_SCENARIOS_GEMINI_RUN.json`](../../release/AI_SCENARIOS_GEMINI_RUN.json) show the model's priorities changing the supplier.

## Limits stated plainly

- **Shared administration.** Both institutions, the payer signer and the vendor signer run as separate processes with separate keys on one VM, administered by one operator.
- **S2 is the paying side's refusal.** It applies the registry deny list. The receiving institution's veto is shown by tests, not by a live run.
- **S3 left no ledger record.** It is a coordinator cancellation, so this folder is its artifact.
- **What the HSP calls were.** For each refusal, the controller recorded HSP calls because the vendor creates its HSP order before the registry and payee checks. No signature, HSP payment preparation or settlement followed.
