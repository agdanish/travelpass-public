# Judge questions — defensible answers

**What is the actual problem?** A wallet signature proves control of a key. A receiving institution may also need to know whether the payer's client delegated this purchase and whether both institutions accept the exact transaction. Our fictional KR-to-HK dataset purchase demonstrates those separate decisions.

**Is this unique?** Not established. All Agent ID already checks counterparty tiers, AP2 supports delegated mandates and transaction binding, and existing Travel Rule vendors handle institutional exchange. Our focused claim is the HSP/HSK integration of delegation, bilateral consent to the exact preparation, and inspectable settlement-linked evidence. See [sourced comparison](../docs/release/POSITIONING.md).

**Why two services?** The receiver can refuse under its own policy even when the payer's checks pass. Our sandbox runs two OS processes with separate credential files, databases, policies and signing keys; the coordinator holds neither institutional key. They still share a prototype administrator and host.

**Did you really use HSP?** Historical v1 receipts show 20 smoke payments and six scenario settlements through HSP QA. Seven official tools were exercised; estimate_fee is implemented but not demonstrated live. On 2 Dec the current design ran live: S1, S2 and S3 on HSK testnet (commit `5d7882c`) and on HSK mainnet (commit `b02322b`), with HSP QA settling test USDC on Sepolia; later commits have not run live.

**Where does money settle?** Historical QA payments use Ethereum Sepolia test USDC. HSK testnet stores compliance records. Since 2 Dec the contracts are on HSK mainnet (chain 177) and the mainnet S1 clearance, countersigned settlement and S2 refusal are recorded there; the payment itself is HSP QA test USDC on Sepolia, which the organizers accept with mainnet contracts (Q25/Q30). HSK anchors records only; no value moves on it.

**What happens if signing data changes?** Ten verification checks plus both institutions' consent bind the exact preparation and wallet digest. The controlled signer rechecks authority, registration, freezes, signatures and reserved budget after approval waits.

**Can a freeze cancel a payment?** It stops the next controlled signing/submission check. It cannot recall an issued token signature or cancel a broadcast/finalized transfer. Cross-chain status reads are not atomic enforcement.

**Can an attacker invent a mandate?** An arbitrary valid signature is insufficient. Institutions and the controlled signer require the configured customer signer. The impostor-principal regression reproduces and blocks that attack. Enrollment remains institutional configuration, not a production identity directory.

**What if HSP times out after submission?** One-use action claims and persisted IDs prevent automatic resubmission. Capacity remains reserved. Reconciliation checks the existing nonce/receipt without signing, creating an order, resubmitting or pretending the flow completed.

**Can the regulator decrypt only one record?** The API selects a record and denies plaintext on failed integrity/signature checks, logging success and denial. The shared master key can decrypt other available records. Per-record cryptographic key release is not implemented.

**What does the public verifier prove?** Offline checks prove cryptographic consistency. Independent RPC checks additionally compare trusted contracts, enrolled principal, historical signers, ledger and exact settlement logs. Neither proves legal compliance or withheld identity plaintext.

**Is this legally compliant?** No certification or legal opinion is claimed. Korean future changes, current Hong Kong rules, issuer-specific obligations and prototype policies are separated in the [primary-source mapping](../docs/release/POSITIONING.md). Generic agent purchases are not automatically regulated transfers.

**Why not native HSP?** HSP supplies requests, mandates, wallet signing and execution. TravelPass adds institutional identity/policy/delegation evidence and a receiving-side veto. Without that need, native HSP may suffice.

**What does AI control?** A model turns the buyer's objective into six bounded request fields and may word explanations. Deterministic code ranks and selects offers and enforces checks; in the 2 Dec mainnet run it picked the same supplier the default weights pick. Security verdict wording is deterministic so prompt injection cannot turn a refusal into an approval message. AI never approves or signs.

**Who pays?** Buyers and pricing are hypotheses. No interviews or customer commitments establish demand. We want to validate the receiving-institution problem before proposing fees.

**What could beat you?** A smaller project with a clearer buyer, mainnet evidence, accessible links and a convincing demonstration. Our response is reproducible security and precise evidence, not a guaranteed winning claim.