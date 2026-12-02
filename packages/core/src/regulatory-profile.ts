import { z } from "zod";

/** An intentionally narrow, dated reference model, not a legal decision or payment control. */
export const RegulatoryProfileInputSchema = z
  .object({
    asOf: z.iso.date(),
    jurisdiction: z.enum(["KR", "HK", "other", "unknown"]),
    institution: z.enum(["kr-registered-vasp", "hk-licensed-stablecoin-issuer", "other", "unknown"]),
    counterparty: z.enum(["kr-registered-vasp", "institution", "other", "unknown"]),
    transfer: z.enum(["virtual-asset", "own-issued-stablecoin-on-behalf", "other", "unknown"]),
    amountKrw: z
      .string()
      .regex(/^(0|[1-9]\d{0,29})$/)
      .optional(),
    fictional: z.boolean(),
    prototypeZeroThreshold: z.boolean().optional(),
  })
  .strict();
export type RegulatoryProfileInput = z.infer<typeof RegulatoryProfileInputSchema>;
export type ReferenceRelevance = "candidate" | "not-established" | "unknown";

const KR_SOURCE = "https://www.fsc.go.kr/eng/pr010101/87500";
const HK_SOURCE =
  "https://www.hkma.gov.hk/media/eng/doc/key-functions/banking-stability/aml-cft/Guideline_on_Anti-Money_Laundering_and_Counter-Financing_of_Terrorism_For_Licensed_Stablecoin_Issuers_eng.pdf";

/**
 * Candidate = submitted facts resemble this source's described scope, not a legal ruling.
 * not-established = this limited model cannot establish this particular source's scope,
 * not a finding that other legal obligations do not apply. No output authorizes a payment.
 */
export function regulatoryProfile(raw: RegulatoryProfileInput) {
  const input = RegulatoryProfileInputSchema.parse(raw);
  const reviewed = input.asOf >= "2026-08-11" && input.asOf <= "2026-11-27";
  let relevance: ReferenceRelevance = "unknown";
  let detail = "Unknown or outside the dated source review; obtain specialist review.";
  if (reviewed && !input.fictional && input.jurisdiction === "KR") {
    if (input.institution === "unknown" || input.counterparty === "unknown" || input.transfer === "unknown") {
      detail = "Institutional status, counterparty and transfer classification must be established.";
    } else if (
      input.institution !== "kr-registered-vasp" ||
      input.counterparty !== "kr-registered-vasp" ||
      input.transfer !== "virtual-asset"
    ) {
      relevance = "not-established";
      detail = "These facts do not establish the narrow domestic registered-VASP scenario; other rules may apply.";
    } else if (input.amountKrw === undefined) {
      detail = "A reliable KRW valuation is required for the historical threshold reference.";
    } else if (BigInt(input.amountKrw) >= 1_000_000n) {
      relevance = "candidate";
      detail =
        "Submitted facts resemble the FSC-described KRW 1 million-or-more domestic registered-VASP scenario; verify legal scope and all facts.";
    } else {
      relevance = "not-established";
      detail = "Below the described historical threshold; this is not an exemption from other obligations.";
    }
  } else if (reviewed && !input.fictional && input.jurisdiction === "HK") {
    if (input.institution === "unknown" || input.counterparty === "unknown" || input.transfer === "unknown") {
      detail =
        "Institutional role and transfer facts are insufficient to assess this narrowly described HKMA guidance.";
    } else if (
      input.institution === "hk-licensed-stablecoin-issuer" &&
      input.counterparty === "institution" &&
      input.transfer === "own-issued-stablecoin-on-behalf"
    ) {
      relevance = "candidate";
      detail =
        "Submitted facts resemble the HKMA guidance for a licensed issuer's covered stablecoin transfer; verify its precise scope.";
    } else {
      relevance = "not-established";
      detail = "This narrow licensed-issuer guidance is not established by these facts; other HK rules may apply.";
    }
  }
  return {
    enforcement: false as const,
    scope:
      "Advisory source mapping only; not legal applicability, compliance certification, authorization or screening.",
    legal: {
      category: "legal-source-reference" as const,
      relevance,
      detail,
      sources: input.jurisdiction === "KR" ? [KR_SOURCE] : input.jurisdiction === "HK" ? [HK_SOURCE] : [],
    },
    future: {
      category: "approved-future-source-reference" as const,
      relevance: reviewed && input.jurisdiction === "KR" ? ("announced-future" as const) : ("unknown" as const),
      detail:
        reviewed && input.jurisdiction === "KR"
          ? "FSC describes expansion between registered VASPs and commencement six months after promulgation; the exact effective date and subsequent amendments require primary-source confirmation."
          : "No future change is assessed for this jurisdiction or date.",
      sources: input.jurisdiction === "KR" ? [KR_SOURCE] : [],
    },
    prototype: {
      category: "prototype-policy" as const,
      enabled: input.prototypeZeroThreshold === true,
      detail:
        "A zero-threshold prototype policy is a product assumption, not a statement of current law or institutional licensing.",
    },
  };
}
