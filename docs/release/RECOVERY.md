# Read-only cross-chain recovery diagnosis

An HSP submission or HSK ledger-write response can be lost after the corresponding transaction is mined. Never create a replacement order or resubmit a payment merely because a response or UI status is missing. A signed authorization may still settle, and the reservation remains held until its outcome is known.

The authenticated approver endpoint `GET /api/flows/<flow-id>/reconcile?fromBlock=<settlement-chain-start-block>` performs read-only checks using the already-persisted preparation, authorization and order. It does not sign, submit, settle, change the flow, release a reservation or deliver goods. The block parameter is optional; without a transaction hash the default scan covers only the latest 2,000 settlement-chain blocks. Choose an earlier known block when necessary; a scan that does not find the transaction is not proof that payment cannot settle.

It checks the preparation commitment, payer, recipient, token, network, authorization nonce and exact raw debit, then checks the token's authorization state and the same successful receipt's transfer and authorization events. It independently reads the HSK ledger record and compares its parties, asset, chain and payment reference. For an already-settled record, it additionally compares the exact transaction hash, token amount and approvals hash.

| `recovery` | Interpretation and action |
| --- | --- |
| `payment-unresolved` | The exact transfer is not established. Preserve the authorization and investigate; do not pay again. |
| `anchor-missing` | The transfer was observed and the corresponding ledger record remains Cleared. An owner must independently inspect both chains and determine whether an explicitly authorized ledger recovery transaction is appropriate. The endpoint does not perform it. |
| `anchor-confirmed` | Exact payment and matching settled ledger anchor were observed, including when the anchor write response was lost. Investigate delivery without repeating the payment or anchor. |
| `ledger-mismatch` or `ledger-conflict` | The clearance or settlement differs from persisted payment evidence. Escalate; never automatically write or pay again. |

RPC results and chain reorganizations remain trust and finality limitations; this diagnosis does not establish economic finality, HSP attribution or delivery. A failed RPC, altered persisted preparation, inaccessible flow, or incompatible older record returns an error rather than a recovery recommendation. Local tests use Anvil and the mock HSP only.

## Owner-gated anchor recovery (T60)

`anchor-missing` now has a recovery command: `POST /api/flows/<flow-id>/recover-anchor` (approver credential), wrapped by `pnpm anchor:recover`. It never pays, signs a payment, creates an order or resubmits.

| Step | Control |
|---|---|
| Diagnosis | A fresh `reconcileFlow` run must return `anchor-missing`. The persisted exact preparation must still match its signed binding, the receipt must show the exact payer, payee, token, raw amount and EIP-3009 nonce, and the record must still be Cleared with matching parties, asset, chain and payment reference. Any other state is refused. `anchor-confirmed` returns `already-anchored`. |
| Dry run (default) | Returns the exact plan: record, settlement tx, raw amount, authorization nonce, approvals hash and both institutions. It writes nothing. |
| Confirmation | Execution needs the approver API credential, `execute: true`, `confirmRecordId`, and `confirmPlanHash` equal to a current dry run's `planHash`. The plan hash binds the exact tx, raw amount, nonce, approvals and institutions that were reviewed (T70). The CLI also requires an interactive `yes`, and the mainnet guard (`CONFIRM_MAINNET=yes`) applies. This is an operational gate, not a cryptographic owner approval; the local sandbox skips the API credential. Execution is refused while the flow is still running in this process (T69). |
| One authorization, one record | The command refuses if the ledger already shows the nonce in `settledAuthorization`. The contract enforces the same rule. |
| Institutional consent | The receiving institution re-verifies the receipt against its **own** consent record and countersigns. A forged receipt is refused before any countersignature. |
| Single writer | An atomic SQLite claim with a fencing token lets only one recovery proceed. A concurrent call gets `in-progress` (HTTP 423). A crashed claimant's claim can be taken over after a 15-minute lease. A failure before any ledger write releases the claim. After an uncertain write the claim stays held until the lease expires, so no second blind write is sent. A late loser can never release a newer claim or overwrite `anchored` (T69). |
| Uncertain submission | If the `settle()` response is lost, the ledger is re-read. The recovery is marked anchored only when the exact anchor is present, and it never writes a second time. |

Evidence: [anchor-recovery.test.ts](../../test/integration/anchor-recovery.test.ts), 9/9. It covers the dry run with no write; refusal of a missing or wrong confirmation; exactly one write with an idempotent repeat; three concurrent executions giving one write; a lost `settle()` response; a live claim blocking a second writer and an expired claim taken over; a forged receipt (another payment's tx hash) refused before any countersignature; a receiving-institution refusal followed by a successful retry; and refusal for unpaid, already-settled and tampered flows. No live or mainnet recovery has been exercised.

## Cross-chain failure-recovery matrix (directive §10)

Each case is a local failure-injection test on anvil with the mock HSP. Every case ends without a duplicate payment.

| Failure | Behaviour | Evidence |
|---|---|---|
| HSP settlement succeeds, HSK anchoring fails | The flow fails with the payment verified, and the reservation stays settled. `reconcile` reports `anchor-missing`, and the owner-gated `recover-anchor` writes exactly one countersigned `settle()`. | [anchor-recovery.test.ts](../../test/integration/anchor-recovery.test.ts) |
| Application crashes immediately after submission | Simulated in one OS process: the first coordinator stops right after submission (a hung promise with its server closed), and a second coordinator starts on the same durable store. It finds the flow non-terminal, reconciles the payment on-chain by authorization nonce, and recovers the anchor. Submission happened once. | [recovery-matrix.test.ts](../../test/integration/recovery-matrix.test.ts) |
| Submission outcome unknown (response lost) | Capacity stays reserved and `reconcile` finds the payment. There is no second submission. | [security.test.ts](../../test/integration/security.test.ts) |
| RPC unavailable | `reconcile` and `recover-anchor` return 409 ("do not submit a replacement payment") and write nothing. Recovery succeeds once the RPC returns. | recovery-matrix |
| Payment confirmation arrives more than once | A repeated confirmation to the completed vendor task is rejected, because the A2A task is terminal. There is no new payment and no new ledger record. | recovery-matrix |
| Proof generation fails after settlement | The export returns 409, the flow stays DONE, and a later export succeeds and verifies. | recovery-matrix |
| Institution service restarts during approval | A receiving institution that restarts on its durable store while the payer approves completes the flow. One that is down when its consent is needed stops the flow before the payer signs. | recovery-matrix |
| Gateway confirmation changes or remains pending | A gateway `payment-failed` while the exact payment is on-chain no longer voids the clearance: the flow fails with `HSP_STATUS_CONFLICT`, the record stays Cleared, and the anchor is recovered. A pending payment is polled; "Pending confirmation" fires after 10 minutes. After 60 minutes of a stalled status, the poller returns `unresolved`, never success (unit test, T70). The flow then fails as `HSP_UNRESOLVED` with its ids kept; that flow branch is not exercised end to end. | recovery-matrix; [hsp.test.ts](../../packages/hsp/test/hsp.test.ts) |

The remaining residual risk is an authorization that the gateway executes after TravelPass has voided a record for an unused authorization. `reconcile` then reports `ledger-conflict` for escalation. No live failure has been exercised.
