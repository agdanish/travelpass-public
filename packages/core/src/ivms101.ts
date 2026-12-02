import { z } from "zod";
import { SignedAgentAuthoritySchema, StepUpSchema } from "./authority";

/**
 * SDD §6.3 - IVMS101 subset + Korean profile. Field names follow IVMS101; this is NOT a certified
 * implementation. Schemas validate shape; `checkTravelRuleComplete` reports which required values are missing.
 */
export const LegalPersonSchema = z.object({
  name: z.object({
    nameIdentifier: z.array(
      z.object({ legalPersonName: z.string(), legalPersonNameIdentifierType: z.literal("LEGL") }),
    ),
  }),
  geographicAddress: z
    .array(
      z.object({
        addressType: z.literal("GEOG"),
        streetName: z.string().optional(),
        buildingNumber: z.string().optional(),
        postCode: z.string().optional(),
        townName: z.string(),
        country: z.string(),
      }),
    )
    .optional(),
  nationalIdentification: z
    .object({
      nationalIdentifier: z.string(),
      nationalIdentifierType: z.enum(["RAID", "LEIX", "TXID"]),
      countryOfIssue: z.string().optional(),
    })
    .optional(),
  customerIdentification: z.string().optional(),
  countryOfRegistration: z.string(),
});
export type LegalPerson = z.infer<typeof LegalPersonSchema>;

const KrProfileSchema = z.object({ representativeName: z.string() });

export const OriginatorPartSchema = z.object({
  originator: z.object({
    originatorPersons: z.array(z.object({ legalPerson: LegalPersonSchema })),
    accountNumber: z.array(z.string()),
  }),
  originatingVASP: z.object({ originatingVASP: z.object({ legalPerson: LegalPersonSchema }) }),
  krProfile: KrProfileSchema.optional(),
  authority: SignedAgentAuthoritySchema,
  /** One-time step-up approval (S5), folded into authorityHash. */
  stepUp: StepUpSchema.nullable().optional(),
  transfer: z.object({
    amountUsd6: z.string().regex(/^\d+$/),
    asset: z.string(),
    settlementChainId: z.number().int(),
    purpose: z.string(),
  }),
});
export type OriginatorPart = z.infer<typeof OriginatorPartSchema>;

export const BeneficiaryPartSchema = z.object({
  beneficiary: z.object({
    beneficiaryPersons: z.array(z.object({ legalPerson: LegalPersonSchema })),
    accountNumber: z.array(z.string()),
  }),
  beneficiaryVASP: z.object({ beneficiaryVASP: z.object({ legalPerson: LegalPersonSchema }) }),
  krProfile: KrProfileSchema.optional(),
});
export type BeneficiaryPart = z.infer<typeof BeneficiaryPartSchema>;

const filled = (s: string | undefined | null) => typeof s === "string" && s.trim().length > 0;

function personGaps(p: LegalPerson | undefined, prefix: string): string[] {
  if (!p) return [`${prefix}: missing`];
  const gaps: string[] = [];
  if (!p.name.nameIdentifier.some((n) => filled(n.legalPersonName))) gaps.push(`${prefix}.legalPersonName`);
  if (!filled(p.countryOfRegistration)) gaps.push(`${prefix}.countryOfRegistration`);
  const hasId = filled(p.nationalIdentification?.nationalIdentifier);
  const hasAddr = (p.geographicAddress ?? []).some((a) => filled(a.townName) && filled(a.country));
  if (!hasId && !hasAddr) gaps.push(`${prefix}.nationalIdentification|geographicAddress`);
  return gaps;
}

/**
 * Completeness (TRAVEL_RULE_INCOMPLETE): legal name, country of registration, one wallet account number,
 * VASP legal name, and a national identifier or an address. KR profile: corporate representative name
 * whenever an institution in the transfer is Korean.
 */
export function checkTravelRuleComplete(
  part: { kind: "originator"; data: OriginatorPart } | { kind: "beneficiary"; data: BeneficiaryPart },
  opts: { krProfileRequired: boolean },
): { complete: boolean; missing: string[] } {
  const missing: string[] = [];
  if (part.kind === "originator") {
    const parsed = OriginatorPartSchema.safeParse(part.data);
    if (!parsed.success) return { complete: false, missing: ["originator part is malformed"] };
    const d = parsed.data;
    missing.push(...personGaps(d.originator.originatorPersons[0]?.legalPerson, "originator"));
    if (!d.originator.accountNumber.some((a) => /^0x[0-9a-fA-F]{40}$/.test(a)))
      missing.push("originator.accountNumber");
    if (!d.originatingVASP.originatingVASP.legalPerson.name.nameIdentifier.some((n) => filled(n.legalPersonName))) {
      missing.push("originatingVASP.legalPersonName");
    }
    if (opts.krProfileRequired && !filled(d.krProfile?.representativeName))
      missing.push("krProfile.representativeName");
  } else {
    const parsed = BeneficiaryPartSchema.safeParse(part.data);
    if (!parsed.success) return { complete: false, missing: ["beneficiary part is malformed"] };
    const d = parsed.data;
    missing.push(...personGaps(d.beneficiary.beneficiaryPersons[0]?.legalPerson, "beneficiary"));
    if (!d.beneficiary.accountNumber.some((a) => /^0x[0-9a-fA-F]{40}$/.test(a))) {
      missing.push("beneficiary.accountNumber");
    }
    if (!d.beneficiaryVASP.beneficiaryVASP.legalPerson.name.nameIdentifier.some((n) => filled(n.legalPersonName))) {
      missing.push("beneficiaryVASP.legalPersonName");
    }
    if (opts.krProfileRequired && !filled(d.krProfile?.representativeName))
      missing.push("krProfile.representativeName");
  }
  return { complete: missing.length === 0, missing };
}

export function legalName(p: LegalPerson | undefined): string {
  return p?.name.nameIdentifier.find((n) => filled(n.legalPersonName))?.legalPersonName ?? "";
}
