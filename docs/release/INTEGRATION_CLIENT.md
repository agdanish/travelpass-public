# External developer integration: prototype example

The example in [integration-client.ts](../../scripts/integration-client.ts) consumes the existing HTTP API from a separate Node process. It is a demonstration client, **not** a production SDK, custody adapter or evidence that a bank has integrated TravelPass. It can submit **structured payment intents against the registered vendor catalogue** (below). It cannot pay an arbitrary payee or amount. Fictional institutions and the mock rail remain fictional and simulated.

## Local reproducible setup

Use Node >=22.12, the pinned pnpm version, and Foundry/anvil; install dependencies with `pnpm install --frozen-lockfile`. Run `pnpm demo` in one terminal. In another terminal, from the repository root:

```sh
pnpm exec tsx scripts/integration-client.ts health
pnpm exec tsx scripts/integration-client.ts start-sandbox S1 example-s1-001
pnpm exec tsx scripts/integration-client.ts flow <flow-id>
pnpm exec tsx scripts/integration-client.ts proof <flow-id>
pnpm exec tsx scripts/integration-client.ts reconcile <flow-id>
```

The first response should identify `mode: sandbox` and `hspMode: mock`. The second returns a flow ID, not a completed payment. A human must handle interactive approvals; this client never approves them. A proof can be unavailable while the flow has not generated one. Reconciliation may be unavailable; that is not permission to retry payment. To target a different server set `TRAVELPASS_URL`; an actual non-sandbox approver token, if needed for read-only reconciliation, is supplied only through `TRAVELPASS_APPROVER_TOKEN` in a protected environment. The client accepts HTTPS, or HTTP on loopback only, refuses redirects and URL-embedded credentials, and times out after 10 seconds.

The start command first checks the server-reported health mode and refuses non-mock mode. This is a convenience check, not an authenticated guarantee against a compromised server or configuration changes after the check: run it only against an operator-controlled local sandbox. It does not authorize any real payment or mainnet action. Never point credentials at an untrusted server.

## Actual contract and limitations

| Operation | Actual endpoint | Access and behavior |
|---|---|---|
| Health | `GET /health` | Public. Mode is a server assertion. |
| Start scenario | `POST /api/flows` | Approver bearer credential except sandbox bypass; JSON `scenario` is restricted to S1, S2, S3, S5, S5b. An optional `goal` of at most 200 characters is advisory text, **not** a payment instruction. Unknown fields including amount and recipient are rejected with HTTP 400, not silently ignored. This is not an arbitrary institution-supplied payment intent. The client only calls it after a mock-mode health check. |
| Idempotency | `Idempotency-Key` on flow creation | Same key and request returns the prior result; reuse with changed scenario/goal returns 409. Client requires a key; retain it durably across recovery. Timeouts leave outcome uncertain: do not create a replacement key or payment. |
| Payment intent | `POST /api/v1/payment-intents` | **Integrator** bearer (`INTEGRATOR_TOKEN`), except the sandbox bypass. It is separate from the approver credential: the integrator token is refused for human approvals, scenario flows and authority withdrawal, and the approver token is refused here. Startup refuses identical role tokens. On a live network, a missing `INTEGRATOR_TOKEN` disables this endpoint (fail closed). Client: `TRAVELPASS_INTEGRATOR_TOKEN`. `Idempotency-Key` is **required**. The body is exactly `{vendor, sku, purpose, maxUsd, reference}`; any other field, including a payee or amount, is rejected with 400, and an unregistered vendor or SKU with 422. The vendor's own quote and HSP order set the price. TravelPass refuses with `AMOUNT_MISMATCH` above `maxUsd`, and every clearance, consent, signer and human-approval control still applies. Reusing a key with a changed body returns 409. Client: `integration-client.ts intent <vendor> <sku> <purpose> <maxUsd> <reference> <key>`. Test: `test/integration/payment-intent.test.ts` 3/3. |
| Intent decision | `GET /api/v1/payment-intents/:id` | Normalised `decision` (`pending`, `settled`, `refused` or `failed`), `terminal`, `reasonCode` and `reasonDetail` (from the terminal event), `clearanceTx`, `payment.txHash`, plus `proofUrl` and `reconcileUrl`. 404 for an unknown or non-intent ID. |
| Decision and refusal | `GET /api/flows/:id` | Public prototype response contains flow state, events and approval details. A refusal must be read from the actual response; creating a flow does not prove approval or settlement. |
| Settlement reconciliation | `GET /api/flows/:id/reconcile` | Approver bearer required except sandbox bypass; read-only evidence. HTTP 409 means evidence unavailable, not payment failure. |
| Proof retrieval | `GET /api/proof/bundles/:flowId` | Public; 404 means missing flow and 409 means a proof with transaction consent is unavailable. Retrieval does **not** independently verify it. |

The client reports non-2xx status, refuses redirects and does not automatically retry. Server/network timeout or disconnect is an uncertain outcome. The example deliberately does not expose approval, signing or submission methods. The public prototype read routes are not suitable for unrestricted production deployment or confidential customer data; add institution-grade authentication, authorization, transport, isolation, rate limiting and security review before exposure.

## Independent proof verification

Save an actual returned sanitized bundle to a protected file, then run `pnpm proof:verify --file <bundle.json>`. Offline verification establishes consistency, not trusted chain state. For independently anchored verification, use the additional trusted chain, deployment, principal and RPC inputs documented in [proof guidance](../PROOF.md); do not trust anchors supplied only by the proof producer. Missing or failed checks must be reported as such.

The verifier's `ok` means its listed checks passed, **not** that all delegated-authority conditions have been independently verified. Both offline and RPC results explicitly return `completeAuthorityVerification: false`. Historical v2 bundles do not bind purpose or jurisdiction. New v3 bundles include purpose and jurisdictions committed by each institution in transaction consent; the RPC verifier compares the latter with the trusted historical registry. This demonstrates what the institutions signed, not independent proof that the commercial purpose or jurisdiction is factually true. New **v4** bundles (T57, produced only by ledgers that include T53) also carry the receiving institution's EIP-712 settlement countersignature. The offline check `settlement-countersignature` recovers it to the beneficiary institution's signer over the exact record, settlement transaction, raw amount, EIP-3009 nonce, approvals hash, chain and asset. The RPC check `ledger-countersigned-settlement` confirms that the trusted ledger consumed that nonce and stores the same approvals hash. v2 and v3 bundles keep all their checks unchanged and list a `settlement-countersignature` limitation instead. No version independently proves cumulative budget or authenticates the recorded step-up as principal approval.

Version 3 publishes the transaction purpose and two institution jurisdictions; treat those fields as disclosed to anyone receiving the bundle. Deploy the coordinator and **both** institution workers from compatible versions together: the updated coordinator rejects older, unscoped institutional consent rather than silently falling back. Historical v2 proofs remain readable and explicitly partial.

## Integration boundaries

Current prototype services and tests do not establish production custody/HSM integration, enterprise identity onboarding, real screening/Travel Rule vendor integration, independent administration, data residency, retention/deletion, monitoring, dispute handling or regulatory reporting. Those require separate institutional design and review. See [institution security](../security/INSTITUTIONS.md), [traceability](TRACEABILITY.md) and the [commercial pilot](PILOT_VALIDATION.md).

Supporting arbitrary payment intents requires a separately designed and tested onboarding and authorization path: bind the authenticated customer and delegated agent to the submitted amount, asset, recipient, purpose and institution; resolve each against independently verified identity and policy; and carry those same values through both institutional consents, HSP preparation, budget reservation, signing, settlement and proof. The current runner instead selects its mandate, payer and vendors from the fictional scenario. Merely accepting more JSON fields would not implement that path.

Regression: `pnpm exec vitest run --project unit scripts/test/integration-client.test.ts` exercises the actual Express HTTP routes with an in-memory test runtime, including a separate client process, auth, idempotency conflict, live-mode refusal and error handling. This is not a live HSP settlement or production integration test.

An end-to-end local integration regression runs with `pnpm exec vitest run --project integration test/integration/external-client.test.ts` (Foundry/anvil on PATH). A separate client process starts the S1 scenario against the real node, repeats the idempotency key, reads the completed flow and fictional delivered content, retrieves its proof bundle, and checks its offline cryptographic consistency. This uses anvil, mock HSP and automatic sandbox approvals; it neither tests live HSP nor demonstrates an outside institution's adoption. The independent verifier's trust inputs and on-chain checks remain necessary for independently anchored evidence.

## Integration boundaries (directive §11): what exists versus what an institution would supply

| Area | Implemented in this prototype | Institution-supplied / proposed (not built) |
|---|---|---|
| Institutional custody | Isolated payer-signer process with its own credential file, trust roots, owner approval and atomic budget (`payer-signer.ts`) | HSM/MPC custody (e.g. an existing custody signer) behind the same `/sign` contract. Not integrated. |
| External signer infrastructure | `PayerSigner` interface: `LocalPayerSigner` (sandbox) and `RemotePayerSigner`. The remote signer uses mutually authenticated, replay-resistant transport (T56): signed requests and responses with pinned keys, loopback HTTP by default, HTTPS required for a remote host. | A run across two real hosts, and custody administered by the institution (HSM or MPC). |
| Compliance screening | Deterministic screening against **fictional** lists (`packages/core/src/screening.ts`) | Commercial AML/sanctions provider adapter. None is integrated. |
| Customer verification (KYC) | Fictional principal identities; principal-signed mandate verified against a configured signer | The institution's KYC system issues and attests principal identities. Not integrated. |
| Operational monitoring | Flow events, SSE stream, signer `/health`, `/audit`, `/issued` | Export to the institution's SIEM or metrics. Not built. |
| Data residency | Identity plaintext stays off-chain, encrypted per counterparty (X25519 + XChaCha20-Poly1305); the chain holds hashes only | Deployment region and storage controls are an operator decision. |
| Key management | Per-role credential files; offline bootstrap; signer-rotation test (historical proof remains verifiable, retired key refused) | HSM-backed keys, rotation ceremonies, separate administrators. |
| Retention | Local SQLite stores; regulator access log | Retention schedule and deletion policy are an institution decision. |
| Incident response | Fail-closed refusals; signer halts on off-path spending; regulator freeze that institutions cannot lift; reconciliation without repayment | Runbooks, escalation and notification duties belong to the institution. |
| Transaction disputes | Explicit dispute record when delivery fails after settlement; no automatic refund | Off-chain dispute resolution between the parties. |
| Regulatory reporting | Integrity-gated regulator disclosure of a single selected record, with an access log | Filing into regulator systems (e.g. STR/CTR). Not built; no legal-compliance claim. |
