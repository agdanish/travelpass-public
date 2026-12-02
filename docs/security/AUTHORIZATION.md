# Controlled authorization and disclosure boundaries

Updated 2026-11-26. All demo entities are fictional. This is a prototype, not an audited compliance service.

## Controlled signing and submission

Each flow reserves its principal's daily USD budget in SQLite under `BEGIN IMMEDIATE`. At quote binding the reservation is atomically increased to cover the full exact token debit including fees, rounded up to micro-USD at the pinned USD stablecoin's face value and never below the nominal order amount. Revalidation includes that full debit; insufficient capacity prevents signing. Concurrent connections see the same reservation ledger. Pending reservations count across UTC midnight; verified settlements count on their settlement day. Historical v1 velocity falls back to recorded nominal amounts when no reservation exists; it does not retroactively prove exact historical fee accounting. A production migration must reconcile those records. No market-price/peg oracle or fiat-value guarantee is claimed.

The principal's per-purchase order limit and the institution's separate fee/slippage ceilings remain distinct; both human approvals display the exact raw debit. The daily aggregate reservation covers the entire quoted debit. Regression evidence includes a nominal USD 0.50 purchase whose fee would exceed a USD 0.50 daily cap, atomic fee resize/rollback and concurrent debit accounting.

Before either controlled action, the signer checks both agents and both institutions against one fresh, pinned registry block, revalidates the principal-signed authority and its local withdrawal version, checks the clearance and both registered institution signatures, compares the exact approved preparation commitment, and checks current token balance. A durable compare-and-set reservation version and nonce claim prevent repeated controlled signing/submission. An unapproved replacement preparation cannot inherit an approval.

The preparation commitment includes the complete returned EIP-712 object, raw amount, payer/payee, expiry, cart hash and hashes of the exact JSON of HSP's opaque payload/mandate contents. Those HSP values are passed through unchanged on the gateway path. No application-generated payment script, JWT or x402 payment object is introduced.

Only an unsigned reservation can be released automatically. Once signing is claimed, failures, decline, expiry, process restart and unknown gateway outcomes leave the capacity reserved. A signed quote is never replaced automatically. Reconciliation is required before releasing uncertain capacity; there is no automatic signed-reservation refund or replacement payment.

## Limits that no local check removes

- Registry reads and an external token authorization are not an atomic cross-chain transaction. A change after the last observed registry block can race the subsequent action.
- Freezing an agent or withdrawing a local authority stops future actions by this controlled signer. It does not invalidate an already-issued EIP-3009 signature in the token contract, recall a broadcast payment or reverse a finalized transfer.
- Local authority withdrawal and reservations apply to this deployment's shared database. A different operator or database is outside that coordination boundary. Global withdrawal requires shared authenticated propagation or an on-chain revocation mechanism.
- The HSK ledger records institutional attestations. Settlement correctness is checked off chain against the settlement network; the ledger is not a trustless cross-chain bridge.
- Institution administrations, private-key custody, host isolation and RPC integrity remain trust assumptions. Process separation does not imply independent corporate ownership or hardware-backed key custody.

## Regulator disclosure

Before returning plaintext, the service verifies committed envelope/report/authority hashes, the attestation digest and both institutional signatures, then the principal signature. Any failed or unavailable check denies disclosure and records a metadata-only denial. After authenticated decryption, the recovered authority and transaction fields must match the committed record before data is returned. Missing private evidence for a cleared/settled record is an error, not a successful verification.

The API selects one record per request. **The shared regulator private key can decrypt every envelope addressed to it.** This is not cryptographic per-record access control, a warrant system, or selective disclosure that limits a compromised master key. Per-record authorization/key release remains a production requirement; this release deliberately avoids introducing a new unaudited key-management service. Regulator API credentials and the access log are restricted, but database/key holders remain privileged.

## Evidence versions

The November 25 live receipts are genuine historical v1 evidence. They do not prove these later hardening changes ran live. New sandbox tests must remain labelled simulated; fresh owner-approved HSP evidence is a separate release gate.
