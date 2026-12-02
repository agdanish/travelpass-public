---
marp: true
theme: default
paginate: true
style: |
  section { background: #0a1020; color: #e2e8f0; font-family: Inter, "Pretendard", system-ui, sans-serif; }
  h1, h2 { color: #fff; } strong { color: #2dd4bf; } a { color: #2dd4bf; }
  table { font-size: 0.7em; } th { background: #131e36; color: #94a3b8; } td { background: #0f182c; }
  footer { color: #64748b; font-size: 0.5em; }
footer: "TravelPass · HSK Chain Horizon Hackathon Seoul · Track 2 · all entities in the demo are fictional"
---

# TravelPass
## The Know-Your-Agent Travel Rule for HSP

**HSP moves the money. TravelPass records authority and consent.**

---

## One Purchase, Two Institutional Decisions

- A fictional Korean procurement agent buys a Hong Kong EV-battery dataset
- Sending institution: did its client authorize this agent and amount?
- Receiving institution: do we accept this sender, evidence and exact transaction?
- HSP executes the payment; a wallet signature alone does not answer both institutions' questions

---

## TravelPass in one sentence

When an AI agent for a client of one licensed institution pays an agent for a client of another, TravelPass carries the **principal's signed mandate** with the **Travel Rule data** between the two institutions, screens both sides, gets the **human's approval**, pays through **HashKey HSP**, and anchors every decision on **HSK Chain**.

The wire slip **plus** the signatory list - exchanged in seconds, before money moves.

---

## Six Know-Your-Agent questions → six answers (local tests unless a live run is named)

| Question | Answer | Demo |
|---|---|---|
| Who is the principal? | IVMS101 exchanged between institutions | S1 |
| What may the agent do? | Principal-signed mandate inside the envelope, verified by both | S1 · S5 |
| Whose instruction? | `authorityHash` + `approvalsHash` on HSK | Proof |
| Who owns the sanctions hit? | Both screen before signing; refusal anchored (live on HSK mainnet, 2 Dec) | S2 |
| What will it game? | STRUCTURING at machine speed | S5b |
| How to take it back? | Recheck freezes before controlled signing/submission; issued signatures remain a limit | S4 |

---

## How it works

1. Vendor agent creates the **HSP order** (its registered `pay_to`) and sends terms over **A2A**
2. Hangang (KR) ⇄ Harbourline (HK): **IVMS101 + signed mandate**, encrypted for counterparty + regulator
3. Both screen → both **co-sign EIP-712** → `ComplianceLedger.attest()` on **HSK**
4. HSP `prepare` → **10 checks + exact-payment consent from each institution** → **approve** → sign → `finalize` → **approve** → fresh authorization check → `submit`
5. Poll every 15 s → **TravelPass verifies on-chain itself** → `settle()` on HSK → delivery

*The AI proposes. Deterministic code decides. A human approves.*

---

## Evidence You Can Challenge

- **Historical v1:** 20 smoke payments + six scenario settlements through HSP QA; HSK testnet records, Sepolia settlement
- **Current v2 sandbox:** separate institution processes, exact-payment signatures and receiving-side policy veto before wallet signing
- **S2** deny-listed cheapest vendor → refused before the payer signs; refusal recorded on HSK mainnet (2 Dec)
- **S3/security tests:** recipient substitution, payer freeze/revocation and tampered consent are refused
- **Portable proof:** browser signature checks plus independent RPC verification; a modified bundle fails

---

## Why it is real

- HSP Agentic Payment MCP - **all 8 tools implemented, 7 exercised live**, official guide, two human approvals, `merchant_name` attribution
- Contracts on **HSK mainnet 177** since 2 Dec (Registry `0xa4fc…38c9`, Ledger `0x5442…e53d`, both source-verified on hsk.blockscout.com) and on HSK testnet 133 (testnet Ledger not source-verified). Mainnet S1 settled 500101 raw HSP QA test USDC on Sepolia; clearance and countersigned settlement on 177; S2 refused on 177
- Exact current tests, commits and limitations: `docs/release/VALIDATION.md`; historical receipts are not v2 live validation
- Identity plaintext excluded from chain; selected-record regulator API fails closed, but shared key has broader access
- Common prototype administrator; separate processes do not establish independent legal entities

---

## Who runs it · business

- Potential buyer: institutional compliance/custody teams adding agent payments
- Integration thesis: existing KYC/Travel Rule network + custody signer + HSP + inspectable consent evidence
- Pricing, customer demand and production costs remain unvalidated

**Ask:** pilot with one KR and one HK institution on HSK Chain.
