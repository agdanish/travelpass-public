# Dated regulatory source profile (advisory)

This is a deterministic **source-mapping aid**, not a legal determination, compliance certification, payment approval or automated control. It covers only the narrow described cases and only the reviewed date interval **11 August through 27 November 2026**; other dates return unknown pending a source refresh. It never determines whether a particular business is licensed, whether an asset is a virtual asset under local law, or whether facts supplied by an operator are true. `candidate` means the supplied facts resemble a cited description, not that the rule applies. `not-established` is not an exemption from other duties. Fictional actors remain unknown for legal applicability. The fixed zero-threshold policy is a prototype choice, not a claim about current law.

## Sources and distinctions

- The [Korean Financial Services Commission (11 August 2026)](https://www.fsc.go.kr/eng/pr010101/87500) describes an existing KRW 1,000,000 threshold for transfers between registered VASPs and the approved expansion to all amounts. Its statement says the latter rules become effective **six months after promulgation**; this model does not assume an exact effective date, nor treat the approved change as already in force. It models the narrow domestic registered-VASP example only. Overseas counterparties, valuation methodology, exceptions, reporting and other obligations require separate assessment.
- The [Hong Kong Monetary Authority AML/CFT guideline for licensed stablecoin issuers, August 2025, Chapter 6](https://www.hkma.gov.hk/media/eng/doc/key-functions/banking-stability/aml-cft/Guideline_on_Anti-Money_Laundering_and_Counter-Financing_of_Terrorism_For_Licensed_Stablecoin_Issuers_eng.pdf) describes a particular issuer/transfer context. The model does not infer that a custody firm is a licensed issuer, or that USDC or an HSP workflow falls within that guidance. Other financial-institution and virtual-asset rules are outside this limited classifier.
- [HKMA's explanatory materials](https://www.hkma.gov.hk/media/chi/doc/key-functions/banking-stability/aml-cft/seminar_20231122_1.pdf) discuss HK$8,000 for an **occasional-transaction CDD** threshold; it is not presented here as a universal Travel Rule exemption.

## Reproduce

```sh
pnpm exec tsx scripts/regulatory-profile.ts docs/release/examples/regulatory-profile.json
pnpm exec vitest run --project unit packages/core/test/regulatory-profile.test.ts
```

The supplied sample represents fictional entities. Expected output has `enforcement: false`, legal relevance `unknown`, an FSC future source reference and an enabled **prototype-policy**, not a legal decision. Supply only non-confidential, independently confirmed, minimal classifications. The code is not connected to payment screening or consent; no profile output changes a verdict. The source snapshot must be reviewed before use on any later date.

## Versioned institution policy profiles (applied, T67)

The dated source profile above is advisory. An institution's **own commercial policy**, by contrast, is enforced, and it can now be a versioned profile. Each version can carry `effectiveFrom` / `effectiveUntil`, an `institutionType`, `allowedJurisdictions`, a payment ceiling, fee and slippage limits, and `allowedPurposes`. At each consent decision the institution worker selects the **single version in force** (`selectEffectivePolicy`). A gap or an overlap fails closed. The worker applies that version's purpose, amount and jurisdiction rules, and binds that version's hash into its transaction consent and decision record.

Evidence:

- [policy-versions.test.ts (unit)](../../packages/config/test/policy-versions.test.ts) covers the boundaries, gaps, overlaps, duplicate versions and empty windows.
- [policy-versions.test.ts (integration)](../../test/integration/policy-versions.test.ts) runs a separate receiving-institution process. A superseded strict version no longer applies, and the consent binds the hash of the version in force. A relaxation that is not yet effective does not apply early, and a purpose outside the version in force is refused before signing.

Supported IVMS101 fields are mapped precisely in [IVMS101_FIELD_MAP.md](./IVMS101_FIELD_MAP.md). These are product policies for fictional institutions, not legal determinations.
