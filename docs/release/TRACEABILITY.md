# Requirement → code → tests → evidence

Status vocabulary: **implemented and tested**, **implemented but unverified**, **partial**, **planned**, **unsupported**. Test results are local unless an exact CI run is cited. Historical HSP receipts do not certify newer source changes.

| Requirement / feature | Status | Code | Test / verification | Evidence / remaining gate |
|---|---|---|---|---|
| Canonical JSON, encrypted envelopes, principal authority and EIP-712 attestations | implemented and tested | `packages/core/src/{canonical,envelope,authority,attestation}.ts` | `packages/core/test/{canonical-envelope,authority-attestation}.test.ts` | Local tests; v1 HSK testnet records |
| Registry roles, co-signed clearance, refusal/freeze/settlement ledger | implemented and tested | `contracts/src/`, `packages/chain/src/contracts.ts` | Foundry and integration parity/scenario tests | `deployments/133.json`; mainnet not recorded |
| Policy, screening, mandate limits, deterministic money and reducer | implemented and tested | `packages/core/src/` | `packages/core/test/screening-policy-flow.test.ts` | Local tests; fictional policy inputs |
| Fresh payer/payee/institution/authority checks before controlled actions | implemented and tested | `services/node/src/authorization.ts`, `flow.ts` | `test/integration/security.test.ts` | New simulated regression tests; fresh live gate pending |
| Atomic daily reservations including full quoted fees, action versions, nonce claims | implemented and tested | `services/node/src/store.ts`, `authorization.ts` | `security-store.test.ts` atomic fee resize/rollback; `security.test.ts` fee-cap refusal and concurrent exact debit | Latest source `2dc9969`; stablecoin face-value accounting and legacy migration limits in `../security/AUTHORIZATION.md` |
| Regulator integrity failures block plaintext | implemented and tested | `services/node/src/regulator.ts`, `app.ts` | `test/integration/privacy.test.ts` | New simulated regressions; fresh live gate pending |
| Cryptographic restriction of regulator master key to one record | unsupported | Existing envelopes wrap the shared regulator key | No such guarantee exists | API record selection only; production key-release design required |
| Independently keyed institution processes and authenticated transport | implemented and tested | `institution-context.ts`, `institution-server.ts`, `institution-auth.ts`, `core/src/consent.ts` | `isolated.test.ts` (5), `institution-auth.test.ts` (3), consent mutations | Real separate OS processes with anvil/mock HSP; common administrator; live worker deployment not verified |
| Genuine HSP adapter, guide-faithful mock, normalizers and reconciliation | implemented and tested | `packages/hsp/src/` | `packages/hsp/test/`, scenario integrations | Historical v1: 20 smoke + 6 scenario settlements; current connectivity/schema gate pending |
| `estimate_fee` schema and pre-sign availability | implemented and tested locally; genuine corrected response pending | `packages/hsp/src/mcp/args.ts`, `flow.ts` | Recorded-schema regression, full MCP flow, merchant/payload rejection and fee-unavailable signing refusal | Fresh owner discovery confirms input names; corrected live fee response must be captured before claiming all eight exercised |
| A2A discovery, terms exchange, delivery, institutional exchange | implemented and tested | `packages/a2a/src/index.ts`, node services | Unit/integration scenarios | A2A v1.0; signed Agent Cards remain planned |
| Advisory AI planner, ranker, explanations and fallbacks | implemented and tested | `packages/ai/` | Unit tests and S2 | AI never authorizes signing, payee, amount or a verdict |
| Control Room, Compliance, Approval Inbox, Registry, receipts and mandate viewer | implemented and tested | `apps/web/src/` | Browser suite and fixture tests | Fictional entities; simulated rail labelled |
| Proof/Verify/Audit views of recorded evidence | implemented and tested | `apps/web/src/pages/`, `docs/PROOF.md` | Static evidence/browser specs | Historical snapshot; new independently verifiable bundle pending |
| Sanitized portable proof bundle and independent cryptographic verifier | implemented and tested | `core/src/proof.ts`, `node/src/proof-bundle.ts`, `proof-verifier.ts`, `scripts/proof-verify.ts` | `proof-bundle.test.ts`, browser `proof-bundle.spec.ts` | Downloadable simulated example + independent anvil RPC checks; fresh live bundle pending |
| Signed Agent Cards, NexaID, live FX, custody/HSM integration | planned | Roadmap only / optional adapters | No production evidence | Not mandatory Track 2 core; no adoption claim |
| Refund/netting/escrow/full unattended production payment service | unsupported | Outside current implemented core | None | Do not imply these are implemented |
| Regulatory mapping and institutional buyer/integration case | partial | `POSITIONING.md`, current README/pitch | FSC/SFC/HKMA and primary protocol/vendor sources reviewed 2026-11-26 | Regulatory mapping and buyer hypothesis documented; commercial demand unvalidated |
| Mainnet deployment and source verification | partial | Deployment and verification scripts | Anvil rehearsals; v1 testnet deployment | Owner-controlled H5; no `177.json` evidence |
| Public judge access, current video and final BUIDL materials | partial | README, site, pitch assets | Anonymous/reviewer link checks | Repo private, public BUIDL 404 at last audit; dashboard/attendance require owner |

## Release rule

Completion requires critical payment/privacy tests without skips, accurate evidence, an accessible repository/demo/proof package, correct Track 2 submission, and the applicable mainnet/demo obligations. Each unresolved gate must state blocker, impact, action, required evidence and owner involvement. Optional integrations and production-scale adoption are not prerequisites for an honest prototype submission.

## Adversarial requirement coverage

| Attack / failure | Enforcement | Executed regression evidence | Boundary |
|---|---|---|---|
| Payer/payee freezes, suspended institution, withdrawn/expired delegation | `authorization.ts` fresh checks at both controlled actions | `security.test.ts`, scenarios S4 | Cannot recall an issued token signature |
| Impostor principal signing a real customer reference | Configured customer signer checked by coordinator and institutions | `security.test.ts` self-signed impostor initially reached DONE, now REFUSED before signing | Customer enrollment configuration is trusted |
| Recipient/amount/domain/type mutation | Exact preparation commitment, VBS field/type schema, institutional consent | `screening-policy-flow.test.ts`, security S3/mutation tests | Unsupported schema fails closed; no reconstruction of HSP objects |
| Missing/forged institutional approval and wrong peer | Registered signer recovery, signed transport, distinct institution consent | `isolated.test.ts`, `institution-auth.test.ts`, `consent.test.ts` | Common host/operator remains privileged |
| Replay, duplicate HTTP request, duplicate controlled action | Durable nonce/action claims and idempotency keys | `security-store.test.ts`, `security.test.ts`, mock HSP duplicate handling | Same coordinated database; not distributed consensus |
| Concurrent spending / restart / midnight | SQLite IMMEDIATE reservations retain uncertain signed capacity | Two DB connections and concurrent-flow regressions | No automatic release without authoritative reconciliation |
| HSP timeout / uncertain submission / expired signed quote | No automatic replacement; read-only nonce/receipt reconciliation | `security.test.ts` lost-response test; HSP pending/status/error tests | Recovery reports evidence without fabricating DONE or re-paying |
| Tampered private evidence / unauthorized disclosure | All integrity and signature checks required before plaintext | `privacy.test.ts` seven cases | Shared regulator key is not cryptographic per-record authorization |
| Tampered portable evidence / false settlement link | Offline signatures + independently selected RPC/contract/principal anchors | `proof-bundle.test.ts`, browser verifier test | Offline consistency alone does not establish chain truth |
| Prompt injection / misleading model verdict | Untrusted data cannot control deterministic selection; security wording deterministic | `ai.test.ts` injection/hostile-output regression | Optional non-security wording remains advisory |
| Unavailable institution | Remote service failure before controlled signing | `isolated.test.ts` stopped counterparty | Availability is sacrificed for safety |
| Unauthorized mainnet signing/writes or wrong network | Guard in transaction/deployment/signing helpers | `mainnet-guard.test.ts`, `signing-guard.test.ts` | Owner must supply confirmation and live approvals |

No critical payment/privacy tests are intentionally skipped. The ordinary browser suite skips 19 fixture/static-only cases because a real sandbox cannot switch its rail or represent the historical static snapshot; those are run through the separate UI/static configuration. Genuine current HSP, public access and mainnet are external release gates, not passed tests.
