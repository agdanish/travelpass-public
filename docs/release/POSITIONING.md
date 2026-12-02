# A narrow institutional integration thesis

Reviewed 2026-11-26. All companies and people in the demo are fictional. There are no established customers, interviews, pilots, certifications or revenue. This document states hypotheses and sourced boundaries, not market validation.

## Buyer, problem and why two institutions

Potential buyer: the compliance/payment engineering team at a regulated custodian or VASP enabling client-authorized agent payments. A Korean client's procurement agent buys a Hong Kong supplier's EV-battery dataset. The sending institution must decide whether that client authorized this agent and amount; the receiving institution must decide whether it accepts that sender, customer information and transaction under its own policy. A payer wallet signature alone does not establish the receiving institution's decision.

TravelPass attaches a signed delegation to encrypted identity exchange, records bilateral clearance on HSK, obtains each institution's consent to the exact later HSP preparation, then requires two human approvals and reconciles settlement. In the separate-process sandbox, Harbour can refuse a USD 0.50 purchase under its own USD 0.40 policy before the payer signs. Recipient substitution and payer revocation are additional refusal cases. This demonstrates a protocol reason for two nodes; it does not prove two real institutions want to adopt it.

Integration path: connect approved customer/signer records, a real sanctions/KYC service and an existing Travel Rule transport; replace the prototype payer signer with institutional custody; give institutions separate administration and keys; use HSP-supported networks without rebuilding gateway payloads. Required production work includes distributed authority/budget coordination, controlled per-record regulator key release, retention/deletion governance, independent security review and legal applicability analysis. These are not hidden implemented features.

Commercial hypothesis: institutions may value lower manual reconciliation cost and an evidence trail joining agent authority, counterparty acceptance and actual payment. Alternatives include existing Travel Rule vendors plus custody policies, native payment mandates, or simply requiring a human to initiate purchases. Proposed pricing is unvalidated; no gas-to-fiat estimate or willingness-to-pay claim is established. Next validation: interviews with compliance and custody engineers at one institution in each jurisdiction, testing whether the receiving-side veto/evidence solves a current integration problem and whether an existing vendor can supply it more cheaply.

## Sourced comparison

Public descriptions are not independent audits. “Not established” below means the reviewed source did not prove it, not that a competitor lacks it.

| Alternative | Publicly supported capability | TravelPass's proposed emphasis / constraint |
|---|---|---|
| [All Agent ID](https://github.com/slucifersz/allagentid) | Agent passports, per-payment/daily limits and counterparty-tier requirements; public mainnet claims | Do not say it checks only the payer. TravelPass emphasizes encrypted institutional identity exchange and two institutions consenting to the same HSP preparation. |
| [CareMandate](https://github.com/swiftbotlabs/caremandate) | Visit-conditioned caregiving payments, HSP workflow and published mainnet visit-cycle scripts | A clear end-user story and mainnet evidence are competitive strengths. TravelPass must show why institutional consent adds value rather than merely more screens. |
| Native HSP | Payment request/mandate, exact wallet signing, gateway submission, attribution and reconciliation in the organizer-issued schemas | TravelPass adds institutional policy/identity/delegation evidence around HSP. It must not take credit for gateway gas sponsorship, payment mandates or settlement itself. Current supported fields/networks require fresh discovery on the allowlisted host. |
| [AP2](https://ap2-protocol.org/ap2/agent_authorization/) | Cryptographically verifiable mandates, agent delegation, key binding and selective disclosure; [human-present/absent flows](https://ap2-protocol.org/ap2/flows/) | Delegation and transaction binding are not unique inventions. TravelPass's custom EIP-712 authority is not a claim of full AP2 conformance. |
| [Notabene](https://notabene.id/travel-rule-compliance) | Describes counterparty due diligence, screening, pre-transaction decisions and secure Travel Rule exchange | Existing institutional solutions cover much of the problem. TravelPass is an HSP/HSK prototype integration, not an established replacement or superior compliance service. |
| [TRISA](https://trisa.dev/getting-started/) | Peer-to-peer institutional exchange using IVMS101; directory/certificate integration and storage obligations | TravelPass has not implemented a production TRISA bridge. Existing transport should be reused where possible. |

No defensible evidence establishes global uniqueness or a guaranteed competitive lead. The strongest present differentiation is the demonstrable combination of delegated authority, separate institutional vetoes over an exact HSP transaction and inspectable signed evidence.

## Regulatory applicability: law versus policy

| Category | Primary source and scope | What TravelPass may claim |
|---|---|---|
| Korea: approved future change | [FSC, 11 Aug 2026](https://www.fsc.go.kr/no010101/87499): removes the transfer-data threshold between registered VASPs; most amendments commence six months after promulgation | Expected February 2027; not an obligation already in force on 26 Nov 2026. This is not a mandate for every generic AI-agent purchase. |
| Hong Kong: current institutional transfer rules | [SFC AML/CFT guideline, chapter 12](https://www.sfc.hk/en/Rules-and-standards/Codes-and-guidelines/Guidelines/Guideline-on-Anti-Money-Laundering-and-Counter-Financing-of-Terrorism), especially 12.11–12.12 | Relevant institution-to-institution virtual-asset transfers require information controls; fuller originator fields apply at HKD 8,000. Institution roles and exceptions matter; using software does not itself establish legal compliance. |
| Hong Kong: stablecoin issuance regime | [HKMA regime overview](https://www.hkma.gov.hk/eng/key-functions/international-financial-centre/stablecoin-issuers/) and [licensed-issuer AML guideline](https://www.hkma.gov.hk/media/eng/doc/key-functions/banking-stability/aml-cft/Guideline_on_Anti-Money_Laundering_and_Counter-Financing_of_Terrorism_For_Licensed_Stablecoin_Issuers_eng.pdf) | The issuer regime took effect 1 Aug 2025. Issuer obligations are not automatically obligations for every merchant or agent using a token. TravelPass is not a licensed issuer. |
| Prototype institutional policy | Zero threshold, fictional watch-list, 3 sub-limit payments within 120 seconds, mandate limits and worker policies | Demonstration policy choices, not legal thresholds or validated production sanctions screening. |

This mapping motivates investigation; it is not a legal opinion, certification or representation that HSP QA payments satisfy Korean or Hong Kong obligations.
