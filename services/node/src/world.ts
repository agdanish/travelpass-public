import type { EvmRole, X25519Role } from "@travelpass/config";
import type {
  BeneficiaryPart,
  LegalPerson,
  OriginatorPart,
  SignedAgentAuthority,
  StepUp,
  WatchlistEntry,
} from "@travelpass/core";
import { type Hex, keccak256, stringToBytes } from "viem";

/**
 * SDD §1.4 demo world. EVERY entity here is fictional and labelled as such on every screen.
 */
export type InstitutionId = "HANGANG-KR" | "HARBOUR-HK";
export type AgentId = "procurement" | "kowloon" | "shadow" | "busan";
export type PrincipalId = "MIRAE" | "BUSAN" | "KOWLOON" | "SHADOW";

export type InstitutionDef = {
  id: InstitutionId;
  name: string;
  legalName: string;
  jurisdiction: "KR" | "HK";
  keyRole: EvmRole;
  kid: X25519Role;
  riskTier: "LOW" | "MEDIUM" | "HIGH";
  lei: string;
  town: string;
};

export type PrincipalDef = {
  id: PrincipalId;
  legalName: string;
  koreanName?: string;
  country: "KR" | "HK";
  representative: string;
  nationalId: string;
  town: string;
  customerRef: string;
  institutionId: InstitutionId;
  keyRole: EvmRole;
};

export type Offer = {
  sku: string;
  label: string;
  labelKo: string;
  usd: string;
  purpose: "dataset" | "data-feed";
  description: string;
  /** Optional procurement metadata (autonomy matrix market conditions); absent in the base demo world. */
  category?: string;
  /** Vendor-declared quality; untrusted by the buyer, never used for authorization. */
  quality?: { coveragePct: number; freshnessDays: number };
  /** Vendor-private negotiation floor; never included in quotes. */
  negotiation?: { floorUsd: string };
};

export type AgentDef = {
  id: AgentId;
  name: string;
  keyRole: EvmRole;
  institutionId: InstitutionId;
  principalId: PrincipalId;
  role: "payer" | "vendor";
  offers: Offer[];
};

export const INSTITUTIONS: Record<InstitutionId, InstitutionDef> = {
  "HANGANG-KR": {
    id: "HANGANG-KR",
    name: "Hangang Custody (fictional)",
    legalName: "Hangang Custody Co., Ltd. (fictional)",
    jurisdiction: "KR",
    keyRole: "instHangang",
    kid: "HANGANG",
    riskTier: "LOW",
    lei: "DEMO00HANGANGKR0001",
    town: "Seoul",
  },
  "HARBOUR-HK": {
    id: "HARBOUR-HK",
    name: "Harbourline Securities (fictional)",
    legalName: "Harbourline Securities Limited (fictional)",
    jurisdiction: "HK",
    keyRole: "instHarbour",
    kid: "HARBOUR",
    riskTier: "LOW",
    lei: "DEMO00HARBOURHK0002",
    town: "Hong Kong",
  },
};

export const PRINCIPALS: Record<PrincipalId, PrincipalDef> = {
  MIRAE: {
    id: "MIRAE",
    legalName: "Mirae Robotics Co., Ltd. (fictional)",
    koreanName: "미래로보틱스 주식회사 (가상)",
    country: "KR",
    representative: "Kim Ji-ho (fictional)",
    nationalId: "110111-0000001",
    town: "Seoul",
    customerRef: "HANGANG-CUST-0001",
    institutionId: "HANGANG-KR",
    keyRole: "principalMirae",
  },
  BUSAN: {
    id: "BUSAN",
    legalName: "Busan Port Analytics Co. (fictional)",
    koreanName: "부산항애널리틱스 (가상)",
    country: "KR",
    representative: "Park Min-seo (fictional)",
    nationalId: "180111-0000002",
    town: "Busan",
    customerRef: "HANGANG-CUST-0002",
    institutionId: "HANGANG-KR",
    keyRole: "principalBusan",
  },
  KOWLOON: {
    id: "KOWLOON",
    legalName: "Kowloon Data Labs Ltd. (fictional)",
    country: "HK",
    representative: "Chan Wai-man (fictional)",
    nationalId: "HK-BR-00000003",
    town: "Kowloon",
    customerRef: "HARBOUR-CUST-0001",
    institutionId: "HARBOUR-HK",
    keyRole: "principalKowloon",
  },
  SHADOW: {
    id: "SHADOW",
    legalName: "Shadow Data Trading LLC (fictional)",
    country: "HK",
    representative: "J. Doe (fictional)",
    nationalId: "HK-BR-00000004",
    town: "Hong Kong",
    customerRef: "HARBOUR-CUST-0002",
    institutionId: "HARBOUR-HK",
    keyRole: "principalShadow",
  },
};

/** Catalogue category of the EV datasets: what an autonomous (PROCURE) request can ask for. */
export const EV_CATEGORY = "ev-battery-supply-chain";

const EV_DATASET = {
  sku: "ev-battery-q4-2026",
  label: "Asia EV battery supply-chain dataset (Q4 2026)",
  labelKo: "아시아 EV 배터리 공급망 데이터셋 (2026년 4분기)",
  purpose: "dataset" as const,
  description: "Fictional sample dataset for the TravelPass demo",
  category: EV_CATEGORY,
};

export const AGENTS: Record<AgentId, AgentDef> = {
  procurement: {
    id: "procurement",
    name: "Mirae Procurement Agent (fictional)",
    keyRole: "agentProcurement",
    institutionId: "HANGANG-KR",
    principalId: "MIRAE",
    role: "payer",
    offers: [],
  },
  kowloon: {
    id: "kowloon",
    name: "Kowloon Data Labs agent (fictional)",
    keyRole: "agentKowloon",
    institutionId: "HARBOUR-HK",
    principalId: "KOWLOON",
    role: "vendor",
    // Vendor-declared quality (advisory filters only; never used for authorization). Same values as the market the
    // AI scenario evidence was evaluated on (scripts/lib/autonomy-matrix.ts baseMarket).
    offers: [{ ...EV_DATASET, usd: "0.50", quality: { coveragePct: 92, freshnessDays: 14 } }],
  },
  shadow: {
    id: "shadow",
    name: "Shadow Data Trading agent (fictional)",
    keyRole: "agentShadow",
    institutionId: "HARBOUR-HK",
    principalId: "SHADOW",
    role: "vendor",
    offers: [{ ...EV_DATASET, usd: "0.20", quality: { coveragePct: 99, freshnessDays: 1 } }],
  },
  busan: {
    id: "busan",
    name: "Busan Port Analytics agent (fictional)",
    keyRole: "agentBusan",
    institutionId: "HANGANG-KR",
    principalId: "BUSAN",
    role: "vendor",
    offers: [
      {
        ...EV_DATASET,
        sku: "ev-battery-q4-2026-kr",
        label: "Korea-sourced EV battery supply-chain dataset (Q4 2026)",
        labelKo: "한국 출처 EV 배터리 공급망 데이터셋 (2026년 4분기)",
        usd: "0.40",
        quality: { coveragePct: 74, freshnessDays: 60 },
      },
      {
        sku: "busan-congestion-monthly",
        label: "Busan port congestion feed (monthly)",
        labelKo: "부산항 혼잡도 피드 (월간)",
        usd: "2.00",
        purpose: "data-feed",
        description: "Fictional monthly feed",
      },
      {
        sku: "busan-congestion-slice",
        label: "Busan port congestion - hourly slice",
        labelKo: "부산항 혼잡도 - 시간별 조각",
        usd: "0.30",
        purpose: "data-feed",
        description: "Fictional hourly slice",
      },
    ],
  },
};

export const WATCHLIST: WatchlistEntry[] = [
  {
    id: "WL-0007",
    name: "Shadow Data Trading",
    list: "Demo watch-list (fictional)",
    note: "fictional entry for scenario S2",
  },
];
export const BLOCKED_JURISDICTIONS = ["KP", "IR", "MM"] as const;
export const INSTITUTION_AGENT_LIMIT_USD = "1000";
export const DENY_REASON_SHADOW = "SANCTIONS_DEMO";

export const principalRef = (p: PrincipalDef): Hex =>
  keccak256(stringToBytes(`${p.institutionId}:customer:${p.customerRef}`));

export function legalPerson(p: PrincipalDef): LegalPerson {
  return {
    name: { nameIdentifier: [{ legalPersonName: p.legalName, legalPersonNameIdentifierType: "LEGL" }] },
    geographicAddress: [{ addressType: "GEOG", townName: p.town, country: p.country }],
    nationalIdentification: {
      nationalIdentifier: p.nationalId,
      nationalIdentifierType: p.country === "KR" ? "RAID" : "TXID",
      countryOfIssue: p.country,
    },
    customerIdentification: p.customerRef,
    countryOfRegistration: p.country,
  };
}

export function vaspPerson(i: InstitutionDef): LegalPerson {
  return {
    name: { nameIdentifier: [{ legalPersonName: i.legalName, legalPersonNameIdentifierType: "LEGL" }] },
    geographicAddress: [{ addressType: "GEOG", townName: i.town, country: i.jurisdiction }],
    nationalIdentification: { nationalIdentifier: i.lei, nationalIdentifierType: "LEIX" },
    countryOfRegistration: i.jurisdiction,
  };
}

export function originatorPart(o: {
  principal: PrincipalDef;
  institution: InstitutionDef;
  agentAddress: Hex;
  authority: SignedAgentAuthority;
  stepUp: StepUp | null;
  amountUsd6: bigint;
  asset: Hex;
  settlementChainId: number;
  purpose: string;
}): OriginatorPart {
  return {
    originator: { originatorPersons: [{ legalPerson: legalPerson(o.principal) }], accountNumber: [o.agentAddress] },
    originatingVASP: { originatingVASP: { legalPerson: vaspPerson(o.institution) } },
    krProfile: { representativeName: o.principal.representative },
    authority: o.authority,
    stepUp: o.stepUp,
    transfer: {
      amountUsd6: o.amountUsd6.toString(),
      asset: o.asset,
      settlementChainId: o.settlementChainId,
      purpose: o.purpose,
    },
  };
}

export function beneficiaryPart(o: {
  principal: PrincipalDef;
  institution: InstitutionDef;
  agentAddress: Hex;
}): BeneficiaryPart {
  return {
    beneficiary: { beneficiaryPersons: [{ legalPerson: legalPerson(o.principal) }], accountNumber: [o.agentAddress] },
    beneficiaryVASP: { beneficiaryVASP: { legalPerson: vaspPerson(o.institution) } },
    krProfile: { representativeName: o.principal.representative },
  };
}

export const agentUrl = (base: string, id: AgentId) => `${base.replace(/\/$/, "")}/a2a/agents/${id}`;
export const institutionUrl = (base: string, id: InstitutionId) => `${base.replace(/\/$/, "")}/a2a/institutions/${id}`;
