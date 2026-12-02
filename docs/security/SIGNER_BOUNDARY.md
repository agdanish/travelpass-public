# Payer signing boundary

## Status (27 Nov 2026, local evidence only)

The **isolated deployment** now has a separately provisioned payer-signer process ([payer-signer.ts](../../services/node/src/payer-signer.ts), [signer-server.ts](../../services/node/src/signer-server.ts), [signer-serve.ts](../../scripts/signer-serve.ts)). When the public descriptor names a `payerSigner` endpoint, the profile writer puts the payer key only in `PAYER-SIGNER/.env.local`. The coordinator profile then excludes `AGENT_PROCUREMENT_PK`, and `resolveKeys` refuses a coordinator profile that contains it. The coordinator holds only a transport identity key, and that key grants no payment authority (see [Signer transport](#signer-transport-mutually-authenticated-t56)).

On every request the signer independently re-derives the authorization from **its own** trust roots: registry, ledger, chain IDs, pinned token, principal signer, owner approver address, raw-unit limits and RPC URLs. It reads all registry and ledger state from one fresh block on its own RPC. It checks:

- the exact EIP-3009 typed data: chain, token, payer, recipient = `pay_to` = cleared beneficiary agent, `value` = `token_total_raw`, window and nonce;
- the on-chain `Cleared` record and both attestation signatures against the currently registered institution signers;
- the principal authority (pinned principal; hash committed in the clearance; mandate limits computed from the signer's own spending history);
- both v2 exact-payment consents (preparation hash, signing digest, authority, attestation and scope);
- the payer balance;
- an **owner pre-sign approval**. This is an EIP-712 signature over the exact digest, recipient and value, made by a key that is not in any coordinator profile. The owner sees the summary the signer derived (`GET /pending`, [`pnpm signer:approve`](../../scripts/signer-approve.ts)), not a view rendered by the coordinator.

The nonce, digest and fee-inclusive daily budget are reserved in one SQLite `BEGIN IMMEDIATE` transaction around the key operation. Issued capacity is never released automatically.

### Daily exposure policy (F6)

The daily cap (`dailyBudgetRaw`) and the mandate's daily limit are checked against **exposure**, not against "signed today" (`SignerStore.exposureRaw`). Amounts are the raw, fee-inclusive EIP-3009 `message.value`. `today` is the UTC calendar day of the signer's clock; each authorization keeps the UTC day on which it was issued. An issued authorization counts towards a new request when either:

- it was issued **today** (or on a later day, if the clock stepped back) and is in any state except `expired-unused`, so `issued`, `used` and any unknown state all count; or
- it was issued on an **earlier day** and is still unreconciled, meaning any state other than `used` or `expired-unused`, whatever its age or `validBefore`.

Consequences:

- An earlier-day authorization that later settles (`used`) counts on its issuance day only, so it is never counted twice. While it is outstanding, it uses up the allowance of every day that follows.
- Midnight releases nothing. Neither does a restart, because the state is held in `signer.db` and read inside the reservation transaction.
- Duplicates and replays never reserve twice: the nonce, digest and record uniqueness rules are unchanged.
- Capacity is released only by reconciliation (`audit`). `used` is recorded for every authorization matched to an on-chain debit. `expired-unused` is recorded only when chain time has passed `validBefore` **and** `authorizationState(payer, nonce)` is `false`. It applies only to a row still `issued` and never overrides `used`. If the RPC is unavailable, the audit throws before any state change, so an expired authorization whose state is unknown stays reserved. An authorization that is used on chain but outside the scanned range stays `issued`, which is conservative.
- No token-level revocation is claimed. `cancelAuthorization` is not used, and a signature that has left the signer remains a bearer authorization until it expires.

Migration: opening an existing `signer.db` adds the `issued.reconciled_at` column and an `(payer, state, day)` index if they are missing, and records `meta.exposure_policy`. The migration is idempotent and runs in one `BEGIN IMMEDIATE` transaction. Existing rows keep their state, so every legacy row still `issued` from an earlier day immediately counts as outstanding exposure. Tests: [signer-exposure.test.ts](../../services/node/test/signer-exposure.test.ts).

Evidence: [signer-boundary.test.ts](../../test/integration/signer-boundary.test.ts) runs 4 OS processes on anvil with the mock HSP and signs every attack with the coordinator's **real** transport identity key.

- Per-field refusals while the legitimate request is live and still `Cleared`. The untouched request returns 202 (`approval-required`). Each variant is refused with HTTP 409 and its own code: recipient → `CLEARANCE_MISMATCH`; amount, nonce, missing or duplicated consent → `CONSENT_INVALID`; chain, token, payer → `PAYLOAD_MISMATCH`; inflated authority → `AUTHORITY_INVALID`.
- Every coordinator-held key (including the principal's) fails to forge an owner approval (403).
- Without the owner's approval nothing is signed.
- The signer's cumulative budget refuses the second payment.
- Signer outage fails closed, with no finalize or submit.
- A replay after the flow ends obtains nothing.
- S1 completes end to end through the signer.
- All 7 earlier isolated-institution tests pass on the 4-process topology.

## Signer transport: mutually authenticated (T56)

The earlier loopback bearer token is gone. [signer-transport.ts](../../services/node/src/signer-transport.ts) implements `travelpass/payer-signer-transport/v1`:

| Property | Mechanism |
|---|---|
| Coordinator authentication | Each `/sign` request carries an EIP-191 signature by the coordinator identity key (`PAYER_SIGNER_CLIENT_KEY`, a dedicated key that is not any role key). The signature covers the signer's pinned identity (audience), method, path, millisecond timestamp, a 32-byte random nonce and the SHA-256 of the exact body bytes. The signer accepts only its pinned `COORDINATOR_IDENTITY_ADDRESS`. |
| Freshness | The signer refuses a timestamp more than ±30 s from its clock (`TRANSPORT_STALE`). |
| Replay | The signer claims each nonce once in its SQLite store (`transport_nonces`), and only after the signature verifies, so unauthenticated traffic cannot fill the cache. The claim survives a signer restart. An entry expires at timestamp + skew; any later replay is already stale. |
| Signer authentication | Every authenticated response carries an EIP-191 signature by the signer's `TRANSPORT_KEY` (not the payer key). It covers the client identity, the request nonce, the HTTP status and the SHA-256 of the exact response body. The coordinator pins `PAYER_SIGNER_TRANSPORT_ADDRESS` and discards any response that does not recover to it (`RESPONSE_UNAUTHENTICATED`). |
| Payload check | The coordinator also requires the returned EIP-3009 authorization to recover to the public payer address over the exact typed data (`SIGNATURE_MISMATCH`). |
| Fail closed | Outage, timeout, TLS failure, unsigned or forged responses, malformed bodies and refusals all raise `PayerSignerRefusedError`. No signature reaches HSP finalize or submit. |
| Cross-host | The default is loopback HTTP. A remote signer must be an exact `https://host:port/` origin; the signer refuses any non-loopback bind without a TLS certificate and key (`--host`, `--tls-cert`, `--tls-key`). A private CA can be pinned on the coordinator with `PAYER_SIGNER_TLS_CA_FILE`. Plain HTTP to a non-loopback host is refused by both the descriptor schema and the client. When the listener is non-loopback, `/pending`, `/issued` and `/audit` answer unauthenticated requests only from loopback; remote readers must present the coordinator envelope. |

Evidence: [signer-transport.test.ts](../../services/node/test/signer-transport.test.ts) has 18 unit and socket tests. They cover replay, stale and future timestamps, an unpinned client, a wrong key presented under the pinned identity, a tampered body, path, method or audience, a durable replay refusal after a restart, response forgery by an unpinned key, a man in the middle rewriting a signed response, an impostor signer, a non-payer authorization, an outage, configuration refusals, and HTTPS with a pinned CA versus an untrusted certificate. The process-level test in [signer-boundary.test.ts](../../test/integration/signer-boundary.test.ts) does the same against the real signer process, including a replay refused after `restartSigner()`.

T64: the remote path is also exercised over the container's non-loopback `eth0` interface. The signer listens on `0.0.0.0` with TLS, and the coordinator pins its CA and transport identity. Signing works; `RemotePayerSigner.read` gets signed replies for `/pending`, `/issued` and `/audit`; an unpinned client's read is refused; and an anonymous remote read returns 401. Limits: this is one machine with two interfaces, not two independently administered hosts. The transport keys sit in the same credential files as before, so they inherit the shared-host limitation in item 1 below. The signer's clock is trusted for freshness.

**Cumulative spending, independently checkable:** [spending-audit.ts](../../services/node/src/spending-audit.ts) reconciles the settlement chain's payer `Transfer` and `AuthorizationUsed` events against the signer's issuance log, which is exported without signatures via `GET /issued`. Before every signature the signer halts with `OFF_PATH_SPEND` if the chain shows any payer debit it did not authorize. It releases reserved capacity only when chain time has passed `validBefore` and `authorizationState` is still false ([spending-audit.test.ts](../../test/integration/spending-audit.test.ts) 3/3). This detects off-path spending by another key holder; it does not prevent it.

**Still not closed, stated precisely:**

1. The processes share one OS user and host. An administrator, or anyone with that user's file access, can read `PAYER-SIGNER/.env.local`. This is credential-file isolation under common prototype administration, not independently administered custody or an HSM.
2. **Resolved locally in `0513290`:** the isolated coordinator no longer holds the principal key. The bootstrap signs the fixed mandate offline, and the runtime verifies its terms and principal signature. The coordinator **does** still hold the regulator's X25519 decryption key and regulator EVM key (needed for the regulator console in this prototype). It can therefore decrypt Travel Rule envelopes addressed to the regulator and write regulator deny-list entries. Neither lets it sign a payment.
3. **Partly addressed for the judge-facing sandbox (T61, T69):** `pnpm demo` and `pnpm start` on anvil sign through a separate payer-signer process, and the coordinator runtime object holds no payer key. The simulated owner device that approves at the signer runs as its own process, so its key never reaches the coordinator. However, the sandbox payer key is a public development key, and the coordinator process derives it and writes it into the signer's file. The sandbox therefore demonstrates the signing interface and process separation, not secret custody. Real key separation is the isolated topology (`pnpm demo:isolated`, `coordinator:serve` + `signer:serve`). The in-process `LocalPayerSigner` is refused outside the local sandbox unless an operator explicitly opts in. The integration test harness (`startSandbox`) still uses it for flow tests.
4. There is a time-of-check/time-of-use race between the signer's registry read and its signature. A signature that has left the signer cannot be recalled. Pre-submit approval remains a coordinator-side control.
5. The signer's private database cannot prove that no other holder of the key has spent from the payer account. That would need an enforceable constrained account.
6. This has not been validated live with HSP. Doing so needs an owner-approved run.

## Original finding (applies to the in-process sandbox mode)

The coordinator's isolated profile contained the procurement agent's payer key. The flow calls `AuthorizationGuard.claim("sign", ...)` before signing, but the coordinator also has direct access to the signing account and can call the underlying signing primitive without the guard. A compromised coordinator can therefore issue an EIP-3009 authorization for a different recipient or amount without either institution's approval. The payer token contract does not consult TravelPass's ledger or institutions. Whether such an authorization can actually settle depends on the token, chain, balance, authorization validity, and a submission path; this is not a claim that a payment occurred.

The negative test [`coordinator-key-boundary.test.ts`](../../packages/hsp/test/coordinator-key-boundary.test.ts) signs synthetic typed data with an attacker-selected recipient and no clearance or consents, using a deterministic test key, with no network or submission. Its success demonstrates the vulnerability; it is **not** a passing security control. Legitimate flow veto and revocation tests do not close this out-of-path bypass.

## Requirements for a credible fix

1. Provision the payer key exclusively to a separately administered signing service or hardware-backed signer. Remove it from the coordinator's profile, environment, runtime account map and process memory; fail closed at startup when external signing is configured but unavailable. Merely starting another process under the same OS user does not establish this boundary against that user or host administrator.
2. Give the signer independently configured trust roots for registry/ledger addresses and RPC, pinned settlement token and chain, institutional identities and policy, and principal authority. The coordinator must not be able to replace those settings or independently modify the signer's software or credentials.
3. On every request, independently validate the exact returned HSP EIP-712 payload and its normalized full debit, payer, recipient, token, chain, nonce, validity window, payment request, clearance, delegated authority, institution status and both currently authorized institution signatures. Require matching exact-payment bilateral consents, including current declared scope. Never fabricate or alter the opaque HSP payload or mandate.
4. Maintain signer-controlled durable atomic reservations and one-use nonce/signing claims. Recheck revocation, budget and freeze immediately before signing; concurrent requests must not exceed the fee-inclusive budget. Conservatively retain capacity when an issued signature or submission has an uncertain outcome, and reconcile against trusted evidence before release. Independent auditability of *all* payer spending additionally requires an authoritative spending history or an enforceable constrained account; a private signer database alone cannot prove absence of off-path signatures or transfers by other key holders.
5. Obtain a fresh human pre-sign approval over the exact digest via a channel the coordinator cannot forge. The existing independent pre-submit approval remains mandatory; an isolated signer alone cannot enforce submission controls if a signature has already left it.
6. Prove refusal of missing, invalid, stale, mismatched or revoked institutional consent; recipient, amount and nonce mutations; concurrent overspend; replay; signer outage; and forged coordinator-side approvals. Include separate-process integration with distinct OS identities or equivalent credential isolation, restart/recovery tests, and a live owner-approved validation only when authorized.

Items 1–4 and 6 above are implemented for the isolated deployment and tested locally. Item 6's "distinct OS identities" and the live validation remain open. This architecture narrows the coordinator-compromise threat only if the key, signer policy, approval channel, storage, RPC trust and administration are genuinely isolated. No software check can revoke an already-issued bearer signature or an already-broadcast/finalized transaction; explain the remaining race between registry observation and signing. This document is a design requirement, not evidence that the isolated signer exists.

## Offline process experiment (not integrated)

[`sandbox-isolated-signer.ts`](../../scripts/sandbox-isolated-signer.ts) is a separate-process experiment, **not** a TravelPass payment-flow signer. It generates a new ephemeral key internally, accepts only chain 31337 typed data, uses static synthetic owner-provided identity/clearance fixtures, and has no network or submission interface. A dedicated inherited pipe models a separate owner channel, not an authenticated human interface. Its separate SQLite store records nonces and cumulative raw debit before signing. The test verifies missing owner approval, a forged coordinator-side approval message, missing counterparty consent, recipient mutation, replay and cumulative-budget refusal, as well as a valid synthetic signature.

This demonstrates a candidate interaction pattern only. It does not independently read a registry, validate clearance on chain, know an HSP fee quote, verify balance, provide durable payer-key continuity, handle submission, isolate same-user processes, or prevent an OS administrator reading or impersonating its channels. The synthetic micro-unit-to-USD conversion is a fixed test assumption. It is superseded by the integrated isolated payer signer above. The experiment is kept for history and is not part of the payment flow. Do not use this experiment with live credentials or represent it as a fix.
