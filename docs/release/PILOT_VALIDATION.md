# Institutional pilot and commercial validation package

Status: **hypothesis only**. No practitioner interview, customer, commitment, integration, procurement approval, pricing acceptance or revenue is claimed. Fictional Korea–Hong Kong entities are demo characters, not licensed partners. The owner controls all outreach; this document does not authorize sending messages.

## Narrow initial hypothesis

An HSP-using institutional payment provider or VASP serving enterprise agents may need a recipient institution's own decision on the same prepared payment before controlled signing, plus an auditable link between principal authority, both institution decisions and actual settlement. This matters only if the institution cannot obtain an equally acceptable outcome more cheaply from HSP, its existing custody/compliance provider, or an existing manual process.

| Question | Working hypothesis, not customer validation |
|---|---|
| Economic buyer | Head of institutional payments, compliance operations or product with budget authority; identify actual decision-maker in discovery. |
| Technical buyer | Custody/payment platform lead and compliance integration engineer; security and legal teams are gatekeepers. |
| Workflow | Enterprise delegates a bounded procurement task; two institutions evaluate a proposed cross-border payment; wallet signs only after policy clearance; HSP submits and a reviewer checks evidence. Fictional scenario, not an assertion that all transfers legally require these steps. |
| Alternatives | Manual approval, existing vendor policies and Travel Rule integrations, Notabene, Fireblocks, native HSP or extension of existing infrastructure. See [threat matrix](./COMPETITIVE_THREATS.md). |
| Proposed missing outcome | A single reviewable record linking delegated authority, each institutional decision, exact prepared payment and settlement. Whether this is genuinely missing or commercially material is unknown. |
| Integration burden | Institutional identity enrollment, custody-controlled signer, trusted peer onboarding, screening/Travel Rule adapters, HSP credentials, network/RPC access and governance. Local prototype workers and mock screening are not production integrations. |
| Adoption barriers | Existing supplier coverage, security assessment, independent operations, KYC/screening, cross-chain recovery, data residency, governance, legal applicability and cost. An institution may reasonably reject additional infrastructure. |
| Potential measurable value | Compare elapsed engineering time, manual decision/reconciliation time, refusal detection and evidence completeness against the institution's own baseline. No savings or latency improvement established. |
| Business model | Hypothesis only: institution-paid integration/support and usage-based platform fee, subject to commercial and regulatory review. No price, willingness to pay or revenue evidence. |

## Honest answer to “why not an incumbent?”

There is no validated reason yet. TravelPass is relevant only if a prospective buyer demonstrates that its existing arrangement cannot satisfy a defined HSP-specific evidence or two-institution authorization requirement at equal or lower total cost. The prototype supplies concrete code for that evaluation, not proof of superior functionality. Integration with established compliance and custody providers may be preferable to replacement. Procurement, governance and independent security review can outweigh any convenience.

## Owner-led discovery questionnaire

Interview one payments/compliance decision-maker and one implementation engineer at each willing institution, if available. Seek permission before recording or identifying a participant; do not ask for customer data, credentials, private keys or live payment authorization. Record exact statements and distinguish observations from interpretations.

1. Describe the last real agent-initiated or automated cross-border payment you reviewed. Who approves it, and what are the failure paths?
2. Which existing custody, HSP, Travel Rule and compliance systems handle it? What manual handoffs and evidence are already available?
3. Can a receiving institution independently refuse before signing? Who technically enforces that refusal, and what happens if it is unavailable?
4. Which exact payment fields, agent authority and policy versions must a later reviewer see bound together? What can existing tools already prove?
5. How are a changed recipient, revoked mandate, unknown submission outcome or successful payment with failed evidence anchoring handled today?
6. How many staff-hours and engineering-days does your team actually spend on this workflow, over what volume and period? What evidence supports the estimate?
7. What custody, screening, data residency, regulatory, reliability and supplier-risk constraints would prevent a pilot?
8. If the controlled prototype works as described, what specific criterion would make it worth integrating instead of extending your existing platform? What would make you reject it?
9. Who could approve a synthetic-data pilot and what operational/security evidence would they require? Would they consider a paid deployment, and under what purchasing process? Do not infer willingness to pay from interest.

## Pilot demonstration protocol

1. Agree a synthetic-only scenario and comparable baseline with the participant. Capture their existing tool configuration and which controls are enabled; do not assert that native HSP or any supplier lacks controls.
2. Run the locally reproducible isolated demonstration as described in [institution operations](../security/INSTITUTIONS.md): the two separately keyed processes are common-admin prototype services and the payment rail is simulated. Show a valid decision, then receiving-institution refusal before controlled signing, recording actual output and any failure.
3. Show the separately documented genuine HSP QA evidence and independent verification available at the time of the meeting; label exact code revision, network, payment status, evidence origin and any mismatched deployment. Never imply the separate-process demonstration and live evidence are the same execution unless independently proved.
4. In a non-submitting controlled environment, repeat recipient mutation and revoked-authority cases; record outcome and source/test reference, not just intended behavior. Ask the participant to test their existing alternative under equivalent conditions if they can safely do so.
5. Record implementation setup time, refusal/decision times, evidence fields successfully checked, unknowns, exceptions and participant's actual verdict. Report observations as a single pilot sample, not a general savings claim. No live payment, funding, institution onboarding or mainnet transaction without separate owner authorization.

## Acceptance and falsification

The hypothesis is supported only if a qualified practitioner confirms a specific unmet workflow need, identifies a realistic owner and integration path, and the comparable demonstration passes their stated criteria. It is weakened or falsified if the current platform meets the same requirement at acceptable cost, if the receiving side will not take responsibility, or if integration/security overhead exceeds demonstrable value. A completed interview is not a customer commitment; a technical evaluation is not a compliance certification.

## Interview record template

- Date and consent: **not yet collected**
- Role/jurisdiction (anonymize): **not yet collected**
- Current workflow and alternatives: **not yet collected**
- Observed pain and supporting evidence: **not yet collected**
- Required security/integration controls: **not yet collected**
- Measured baseline and method: **not yet collected**
- Pilot outcome and limitations: **not yet collected**
- Actual willingness to proceed / purchasing process: **not yet collected**
- Next action and responsible owner: **not yet agreed**
