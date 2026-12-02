# TravelPass A2A extension - v1

**URI:** `https://github.com/agdanish/travelpass-public/blob/main/docs/spec/a2a-travelpass-v1.md` (`TRAVELPASS_EXT_URI`)
**Status:** prototype (hackathon). A2A protocol v1.0 (`@a2a-js/sdk` 1.3.0), JSON-RPC binding.

TravelPass lets two licensed institutions exchange the **Travel Rule** data and the **principal-signed mandate** of an AI agent (Know-Your-Agent) before the agent pays through HashKey HSP, and anchor the outcome on HSK Chain. Agents never see the counterparty's personal data - only institutions do.

## 1. Agent Card declaration

```json
{
  "uri": "<TRAVELPASS_EXT_URI>",
  "required": true,
  "params": {
    "institutionId": "HARBOUR-HK",
    "agentAddress": "0x…",
    "registry": { "chainId": 177, "address": "0x…" },
    "travelRuleThresholdUsd": "0",
    "kya": true
  }
}
```

Vendor agents also declare the x402 A2A extension (`https://github.com/google-a2a/a2a-x402/v0.1`): payment data is produced by HSP, never by the agent. Clients activate required extensions with the `A2A-Extensions` header.

## 2. Agent ⇄ agent (payer ↔ vendor)

| Step | Direction | Task state | Metadata |
|---|---|---|---|
| Quote | payer → vendor | `completed` | request `travelpass.quoteRequest: { purpose }` → reply `travelpass.offers: [{ sku, label, usd, purpose, jurisdiction }]` (no side effects) |
| Terms | payer → vendor | `input-required` | request `travelpass.intent: { sku, maxUsd, payerFlowId }` → reply `hsp.order: { flowId, paymentRequestId, paymentUrl, merchantName, payTo, usd, cartExpiry, network, chainId, token, coin }`, `x402.payment.status: "payment-required"`, `x402.payment.required` (the cart's `method_data[].data`, passed through), `travelpass.requirements: { beneficiaryInstitutionId, beneficiaryAgent }` |
| Cleared | payer → vendor | `input-required` | `travelpass.status: "tr-cleared"`, `travelpass.recordId`, `travelpass.ledgerTx` |
| Paid | payer → vendor | → `completed` | `x402.payment.status: "payment-submitted"`, `hsp.payment: { flowId, paymentRequestId }`, `travelpass.recordId` |
| Delivered | vendor → payer | `completed` | `x402.payment.status: "payment-completed"`, `x402.payment.receipts: [{ success, transaction, network, payer }]` + artifact. The vendor delivers only if HSP `query_payment` reports `payment-safe`/`payment-finalized` **with** `attribution_verified = true` **and** the HSK record is `Settled` with a matching `paymentRef`. |
| Refused | payer → vendor | `canceled` | `travelpass.status: "refused"`, `travelpass.reasonCode`, `x402.payment.status: "payment-rejected"` |

## 3. Institution ⇄ institution (one A2A task per `recordId`)

Metadata keys: `travelpass.tr.phase`, `travelpass.tr.payload`.

| Phase | From → to | Payload | Task state |
|---|---|---|---|
| `request` | originator → beneficiary | `{ draft, originatorEnvelope }` - draft = `{ recordId, paymentRef, paymentRequestId, amountUsd6, asset, settlementChainId, originatorAgent, beneficiaryAgent, originatorInstitution, beneficiaryInstitution, purpose }` | → `input-required` (`response`) or `failed` (`rejected`) |
| `response` | beneficiary → originator | `{ recordId, beneficiaryEnvelope, beneficiaryScreening }` | |
| `rejected` | beneficiary → originator | `{ recordId, reasonCode, beneficiaryScreening, refuseTx }` - no personal data; the beneficiary anchors its own refusal | |
| `confirm` | originator → beneficiary | `{ recordId, attestation, originatorSignature, originatorScreening }` | → `completed` (`accepted`) |
| `accepted` | beneficiary → originator | `{ recordId, beneficiarySignature }` - only after recomputing every hash and the EIP-712 digest and recovering the originator's registered signer | |
| `abort` | originator → beneficiary | `{ recordId, reasonCode }` | → `canceled` |

Same-institution exchanges run the same steps in-process.

## 4. Envelope (`X25519-HKDF-SHA256/XChaCha20-Poly1305`)

`{ v: 1, alg, recordId, epk, nonce, ct, recipients: [{ kid, wnonce, wk }] }` (base64url). Payload = canonical JSON. A random content key encrypts once (AAD `travelpass/v1|<recordId>`); it is wrapped per recipient with `HKDF-SHA256(X25519(eph, recipientPub), salt = epk‖recipientPub, info = "travelpass/v1/kek")` (AAD `travelpass/v1/wrap|<kid>|<recordId>`). Recipients: counterparty institution, `REGULATOR`, sender. Public keys come from the registry (`Institution.encryptionKey`, `regulatorEncryptionKey`).

Originator part: IVMS101 `originator`, `originatingVASP`, `krProfile.representativeName`, `authority` (signed mandate), optional `stepUp`, `transfer { amountUsd6, asset, settlementChainId, purpose }`. Beneficiary part: IVMS101 `beneficiary`, `beneficiaryVASP`, `krProfile`.

## 5. Signed mandate - `AgentAuthority` (EIP-712, domain `{ name: "TravelPass AgentAuthority", version: "1" }`)

`AgentAuthority(uint8 v,string mandateId,bytes32 principalRef,address principalSigner,address agent,string[] purposes,string maxPerPaymentUsd,string dailyBudgetUsd,Asset[] assets,string[] allowedJurisdictions,string humanPresence,string validFrom,string expiresAt)` with `Asset(uint256 chainId,address token)`. The beneficiary institution checks: signature → `principalSigner`; `agent` = originator agent; purpose, asset, jurisdictions, amount (or a recorded step-up), validity window; and the agent's registry status.

## 6. Attestation (EIP-712, domain `{ name: "TravelPass ComplianceLedger", version: "1", chainId, verifyingContract: ledger }`)

`Attestation(bytes32 recordId,address originatorAgent,address beneficiaryAgent,bytes32 originatorInstitution,bytes32 beneficiaryInstitution,uint256 settlementChainId,address asset,uint256 amountUsd6,bytes32 paymentRef,bytes32 travelRuleHash,bytes32 screeningHash,bytes32 authorityHash,uint64 expiresAt)` - co-signed by both institutions' registered signers and verified on-chain by `ComplianceLedger.attest`.

Commitments: `recordId = keccak256("travelpass:record:" + flowId)`, `paymentRef = keccak256(payment_request_id)`, `travelRuleHash = keccak256(h(originatorEnvelope) ‖ h(beneficiaryEnvelope))`, `screeningHash = keccak256(h(originatorScreening) ‖ h(beneficiaryScreening))`, `authorityHash = h({ authority, signature, stepUp })`, `approvalsHash = h([approvals])`, where `h` = keccak256 of canonical JSON.

## 7. Reason codes

`DENYLIST_ORIGINATOR`, `DENYLIST_BENEFICIARY`, `WATCHLIST_ORIGINATOR`, `WATCHLIST_BENEFICIARY`, `AGENT_NOT_REGISTERED`, `AGENT_FROZEN`, `INSTITUTION_INACTIVE`, `COUNTERPARTY_RISK`, `JURISDICTION_BLOCKED`, `AUTHORITY_INVALID`, `MANDATE_EXCEEDED`, `STRUCTURING`, `PAYEE_MISMATCH`, `AMOUNT_MISMATCH`, `TOKEN_MISMATCH`, `CHAIN_MISMATCH`, `BALANCE_INSUFFICIENT`, `TRAVEL_RULE_INCOMPLETE`, `TRAVEL_RULE_INVALID`, `SCREENING_REVIEW`, `USER_DECLINED`, `HSP_FAILED`, `EXPIRED`, `SUSPICIOUS_ACTIVITY` (stored on-chain as `bytes32` ASCII).
