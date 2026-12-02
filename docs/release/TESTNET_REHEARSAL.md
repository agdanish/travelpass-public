# Isolated-topology rehearsal on HSK testnet (owner runbook)

Purpose: run the separately provisioned topology end to end on a public network before any mainnet step (step 6 of the owner-held mainnet demonstration plan). The topology is the coordinator, two institution workers and the payer signer, with owner approval at the signer.

The rehearsal uses HSK testnet and HSP QA on Ethereum Sepolia. **It creates a new HSP QA payment of about 0.50 testnet USDC. The owner approves it three times:** at the signer (pre-sign), then pre-sign and pre-submit in the coordinator. Nothing here touches chain 177. No AI runs these commands.

**Update, 28 Nov 2026: the owner completed R0–R9.** One HSP QA payment (`payment-safe`, 500051 raw) went through the isolated topology, was anchored and countersigned on the new ledger, and passed the spending audit (1/0). Its v4 proof bundle verified 30/30. Where a browser can't reach the loopback Control Room, `pnpm coordinator:approve` gives the coordinator approvals from the terminal.

**Update, 28 Nov 2026: the owner completed step D.** Current contracts are deployed on chain 133: Registry `0xf74B…1Df5`, Ledger `0xD37f…A069`, countersigned settlement supported, seeded. The superseded `0x5442…e53d` deployment stays archived as the S1 trust anchor, and S1 still verifies 21/21. The paragraph below is the original gate rationale.

**Contract version gate (T58, read-only check 27 Nov 2026).** The current node requires the T53 ledger, whose `settle()` takes the receiving institution's countersignature. The existing testnet ledger `0x5442…e53d` (`deployments/133.json`, commit `d9090db`) predates T53: `SETTLEMENT_TYPEHASH()` reverts. Against that ledger, an HSP payment would succeed and then fail to anchor. The coordinator, and now the payer signer too, therefore **refuse to start** against it. The rehearsal needs a fresh, owner-approved testnet deployment of the current contracts (step D below). This is a testnet contract deployment; it is never done by an agent. The superseded deployment is archived in `deployments/history/`, so historical proof bundles, including the S1 bundle, still verify against their own anchors.

**Funding.** Run step P (`pnpm rehearsal:preflight`) first. It reads every role's balance and compares it with the measured gas for deployment, seeding and one S1, plus oracle-quoted L1 fees, at a 200% buffer. It never relies on a remembered figure. The owner-side figures are in the owner action list.

Prerequisites:

- the allowlisted OCI host;
- the owner's existing testnet source profile `.env.local` with `LEDGER_NETWORK=hsk-testnet`, `HSP_MODE=mcp`, `APPROVAL_MODE=interactive`, `SETTLEMENT_CHAIN_ID=11155111` and `HSP_MCP_URL`;
- institution and regulator wallets with testnet HSK;
- the payer holding Sepolia QA USDC.

Each `R` is a separate terminal. Keep every generated file private. The owner's private runbook (steps C–E) has the exact host command blocks, including low-memory settings. Run them in `~/travelpass-release`; `<source>` below is that checkout, holding a mode-600 copy of the original testnet profile. The original checkout `~/travelpass` is never modified.

| # | Command | Expected |
|---|---|---|
| P | `pnpm rehearsal:preflight --network hsk-testnet --fresh` | read-only: `"ready": true`; exit 0. Exit 2 lists every blocker (`LEDGER_INCOMPATIBLE`, `INSUFFICIENT_FUNDS: <role>`, `WALLET_UNKNOWN`). |
| D | **Owner-approved testnet deployment:** `pnpm deploy:testnet --force`, then `pnpm seed --network hsk-testnet` | the previous `deployments/133.json` is archived to `deployments/history/`. Then `pnpm rehearsal:preflight --network hsk-testnet` (without `--fresh`) must report `ledgerCountersignedSettlement: true` and `ready: true`. Commit the new `deployments/133.json` and the archive. |
| R0 | `pnpm signer:approver-key --out ~/tp-owner/.env.local` | prints `{"ownerApprover":"0x…"}`; the key exists only in that file |
| R1 | `pnpm isolated:descriptor --secrets <source>/.env.local --settlement-chain 11155111 --out ~/tp-world.json` | schema-checked public descriptor with ports 4000/4101/4102/4103 and a `payerSigner` endpoint; contains no key |
| R2 | `pnpm institution:profiles --secrets <source>/.env.local --descriptor ~/tp-world.json --out ~/tp-profiles --owner-approver <R0 address> --signer-max-raw 1100000 --signer-daily-raw 5000000` | creates `coordinator/`, `HANGANG-KR/`, `HARBOUR-HK/` and `PAYER-SIGNER/`. `grep AGENT_PROCUREMENT_PK ~/tp-profiles/coordinator/.env.local` prints nothing. Afterwards retire the source copy per your key policy. |
| R3, R4 | `pnpm institution:serve --institution HANGANG-KR --descriptor ~/tp-world.json --secrets ~/tp-profiles/HANGANG-KR/.env.local --store ~/tp-profiles/HANGANG-KR/institution.db` (same for HARBOUR-HK) | `{"ready":true,…}`; refuses if credentials differ from the on-chain registration |
| R5 | `pnpm signer:serve --secrets ~/tp-profiles/PAYER-SIGNER/.env.local --store ~/tp-profiles/PAYER-SIGNER/signer.db --port 4103` | `{"ready":true,"service":"payer-signer",…}`. It refuses at "ledger capability" against a pre-T53 ledger. `curl http://127.0.0.1:4103/health` shows the payer, limits, `issuedSignatures: 0` and `transport.signerIdentity` / `transport.pinnedCoordinator`, which must match `PAYER_SIGNER_TRANSPORT_ADDRESS` and the coordinator identity in the profiles. |
| R6 | `pnpm coordinator:serve --allowlisted-host --descriptor ~/tp-world.json --secrets ~/tp-profiles/coordinator/.env.local` | `Live coordinator ready`; the process holds no payer key |
| R7 | Start S1 in the Control Room at `http://127.0.0.1:4000/#/app`. When the flow waits at the signer, run `pnpm signer:approve --secrets ~/tp-owner/.env.local --signer http://127.0.0.1:4103/` and check the summary the signer derived (payer, recipient, raw value, chain, institutions) before typing `yes`. Type both coordinator approvals yourself. | flow `DONE` with HSP `payment-safe` or better; SIGNED event shows `signer: isolated-process` |
| R8 | `curl http://127.0.0.1:4103/audit` | `ok: true`, 1 matched debit, 0 unexplained |
| R9 | `curl -sf http://127.0.0.1:4000/api/proof/bundles/<flow-id> -o ~/tp-verify-work/r7-bundle.json`, then `LEDGER_NETWORK=hsk-testnet pnpm proof:verify --file ~/tp-verify-work/r7-bundle.json --principal-signer <address> --owner-approver <R0 address>` ([proof bundles](../security/PROOF_BUNDLES.md)). `proof:export` without `--flow-id` writes no bundle file, and it rewrites tracked public files, so keep it for publication after review. The receipt is read through the primary plus pinned same-chain fallbacks; add `--settlement-rpc-url <trusted archive RPC>` to use your own node. | a **v4** bundle. `settlement-countersignature`, `ledger-countersigned-settlement`, `trusted-owner-approver` and every other check pass; `trustAnchor` names the new deployment; exit code 0 |

**Stop rules:**

- Preflight not ready, or the coordinator or signer refuses at startup: stop before any payment. Never bypass the ledger capability check.

- Any refusal, timeout or uncertain submission: reconcile; never create a replacement payment.
- Do not lower signer limits to pass a refusal.
- If R3/R4 refuse at "registered public identity", the profile keys differ from the testnet registration: stop. Re-registering needs a chain write and separate approval.

**Evidence to keep, after review:**

- the descriptor (it is public);
- `/health` and `/audit` outputs;
- the Sepolia tx hash and the HSK testnet tx hashes with explorer links;
- the proof bundle and its verification result;
- the commit SHA.

Never keep `.env.local` files, the owner key or unused signatures as evidence.

Local equivalent with no network: `pnpm demo:isolated --manual-owner --once`. This is verified locally: the owner approval came from a separate `signer:approve` process, S1 reached DONE, and the audit showed 1 matched debit and 0 unexplained.
