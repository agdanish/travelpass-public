# IVMS101 field map (precise supported subset)

TravelPass exchanges an encrypted Travel Rule envelope ([ivms101.ts](../../packages/core/src/ivms101.ts)) between the two institutions. The table below is **generated from the live zod schemas** by `pnpm ivms101:map --write`. A unit test ([ivms101-map.test.ts](../../scripts/test/ivms101-map.test.ts)) fails if the table and the code drift apart.

**Conformance statement.** This is **partial compatibility, not IVMS101 conformance.** Field names follow IVMS101 for the subset below, per the design specification. They have not been validated against the IVMS101 specification text or a conformance tool, and no certification is claimed.

What the subset covers:

- **Legal persons only.** Natural persons are not modelled.
- **Name:** `legalPersonName` with identifier type `LEGL` only.
- **Address:** `addressType` `GEOG` only, with the fields listed.
- **National identification:** types `RAID`, `LEIX` or `TXID` only.

The `transfer` block, the Korean `krProfile.representativeName` and the delegated `authority` / `stepUp` are TravelPass extensions, not IVMS101.

Completeness rule (`checkTravelRuleComplete`): legal name, country of registration, one account number, the VASP's legal name, and a national identifier or an address. When an institution in the transfer is Korean, the corporate representative's name is also required (Korean profile). This is a product rule for the fictional demo. It is not a statement of the legal minimum for any jurisdiction ([regulatory profile](./REGULATORY_PROFILE.md)).

<!-- generated:ivms101-fields:start -->
### Originator part

| Field path | Type | Required | Origin |
|---|---|---|---|
| `originator.originatorPersons[].legalPerson.name.nameIdentifier[].legalPersonName` | string | yes | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.name.nameIdentifier[].legalPersonNameIdentifierType` | literal "LEGL" | yes | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.geographicAddress[].addressType` | literal "GEOG" | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.geographicAddress[].streetName` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.geographicAddress[].buildingNumber` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.geographicAddress[].postCode` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.geographicAddress[].townName` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.geographicAddress[].country` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.nationalIdentification.nationalIdentifier` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.nationalIdentification.nationalIdentifierType` | enum RAID / LEIX / TXID | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.nationalIdentification.countryOfIssue` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.customerIdentification` | string | no | IVMS101-named field (subset) |
| `originator.originatorPersons[].legalPerson.countryOfRegistration` | string | yes | IVMS101-named field (subset) |
| `originator.accountNumber[]` | string | yes | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.name.nameIdentifier[].legalPersonName` | string | yes | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.name.nameIdentifier[].legalPersonNameIdentifierType` | literal "LEGL" | yes | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.geographicAddress[].addressType` | literal "GEOG" | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.geographicAddress[].streetName` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.geographicAddress[].buildingNumber` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.geographicAddress[].postCode` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.geographicAddress[].townName` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.geographicAddress[].country` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.nationalIdentification.nationalIdentifier` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.nationalIdentification.nationalIdentifierType` | enum RAID / LEIX / TXID | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.nationalIdentification.countryOfIssue` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.customerIdentification` | string | no | IVMS101-named field (subset) |
| `originatingVASP.originatingVASP.legalPerson.countryOfRegistration` | string | yes | IVMS101-named field (subset) |
| `krProfile.representativeName` | string | no | TravelPass Korean profile extension |
| `authority` | TravelPass authority (not IVMS101) | yes | TravelPass delegated authority (not IVMS101) |
| `stepUp` | TravelPass authority (not IVMS101) | no | TravelPass delegated authority (not IVMS101) |
| `transfer.amountUsd6` | string | yes | TravelPass transfer context (not IVMS101) |
| `transfer.asset` | string | yes | TravelPass transfer context (not IVMS101) |
| `transfer.settlementChainId` | number | yes | TravelPass transfer context (not IVMS101) |
| `transfer.purpose` | string | yes | TravelPass transfer context (not IVMS101) |

### Beneficiary part

| Field path | Type | Required | Origin |
|---|---|---|---|
| `beneficiary.beneficiaryPersons[].legalPerson.name.nameIdentifier[].legalPersonName` | string | yes | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.name.nameIdentifier[].legalPersonNameIdentifierType` | literal "LEGL" | yes | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.geographicAddress[].addressType` | literal "GEOG" | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.geographicAddress[].streetName` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.geographicAddress[].buildingNumber` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.geographicAddress[].postCode` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.geographicAddress[].townName` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.geographicAddress[].country` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.nationalIdentification.nationalIdentifier` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.nationalIdentification.nationalIdentifierType` | enum RAID / LEIX / TXID | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.nationalIdentification.countryOfIssue` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.customerIdentification` | string | no | IVMS101-named field (subset) |
| `beneficiary.beneficiaryPersons[].legalPerson.countryOfRegistration` | string | yes | IVMS101-named field (subset) |
| `beneficiary.accountNumber[]` | string | yes | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.name.nameIdentifier[].legalPersonName` | string | yes | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.name.nameIdentifier[].legalPersonNameIdentifierType` | literal "LEGL" | yes | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.geographicAddress[].addressType` | literal "GEOG" | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.geographicAddress[].streetName` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.geographicAddress[].buildingNumber` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.geographicAddress[].postCode` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.geographicAddress[].townName` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.geographicAddress[].country` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.nationalIdentification.nationalIdentifier` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.nationalIdentification.nationalIdentifierType` | enum RAID / LEIX / TXID | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.nationalIdentification.countryOfIssue` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.customerIdentification` | string | no | IVMS101-named field (subset) |
| `beneficiaryVASP.beneficiaryVASP.legalPerson.countryOfRegistration` | string | yes | IVMS101-named field (subset) |
| `krProfile.representativeName` | string | no | TravelPass Korean profile extension |

<!-- generated:ivms101-fields:end -->
