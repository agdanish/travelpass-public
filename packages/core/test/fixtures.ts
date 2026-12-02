import { type Address, type Hex, keccak256, stringToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { AgentAuthority } from "../src/authority";
import type { BeneficiaryPart, LegalPerson, OriginatorPart } from "../src/ivms101";

export const key = (label: string): Hex => keccak256(stringToBytes(`test/${label}`));
export const acct = (label: string) => privateKeyToAccount(key(label));

export const principal = acct("principal-mirae");
export const procurement = acct("agent-procurement");
export const kowloon = acct("agent-kowloon");
export const attacker = acct("attacker");

export const SEPOLIA_USDC: Address = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
export const NOW = new Date("2026-11-27T03:00:00.000Z");

export function mandate(over: Partial<AgentAuthority> = {}): AgentAuthority {
  return {
    v: 1,
    mandateId: "mandate-mirae-001",
    principalRef: keccak256(stringToBytes("HANGANG-KR:customer:MIRAE-0001")),
    principalSigner: principal.address,
    agent: procurement.address,
    purposes: ["dataset", "data-feed"],
    maxPerPaymentUsd: "1.00",
    dailyBudgetUsd: "5.00",
    assets: [{ chainId: 11155111, token: SEPOLIA_USDC }],
    allowedJurisdictions: ["KR", "HK"],
    humanPresence: "required",
    validFrom: "2026-11-20T00:00:00.000Z",
    expiresAt: "2026-12-31T00:00:00.000Z",
    ...over,
  };
}

export const legalPerson = (name: string, country: string, over: Partial<LegalPerson> = {}): LegalPerson => ({
  name: { nameIdentifier: [{ legalPersonName: name, legalPersonNameIdentifierType: "LEGL" }] },
  geographicAddress: [{ addressType: "GEOG", townName: "Seoul", country }],
  nationalIdentification: {
    nationalIdentifier: "110111-0000000",
    nationalIdentifierType: "RAID",
    countryOfIssue: country,
  },
  customerIdentification: "MIRAE-0001",
  countryOfRegistration: country,
  ...over,
});

export async function originatorPart(signed: OriginatorPart["authority"]): Promise<OriginatorPart> {
  return {
    originator: {
      originatorPersons: [{ legalPerson: legalPerson("Mirae Robotics Co., Ltd. (fictional)", "KR") }],
      accountNumber: [procurement.address],
    },
    originatingVASP: { originatingVASP: { legalPerson: legalPerson("Hangang Custody (fictional)", "KR") } },
    krProfile: { representativeName: "Kim Ji-ho (fictional)" },
    authority: signed,
    transfer: { amountUsd6: "500000", asset: SEPOLIA_USDC, settlementChainId: 11155111, purpose: "dataset" },
  };
}

export const beneficiaryPart = (): BeneficiaryPart => ({
  beneficiary: {
    beneficiaryPersons: [{ legalPerson: legalPerson("Kowloon Data Labs Ltd. (fictional)", "HK") }],
    accountNumber: [kowloon.address],
  },
  beneficiaryVASP: { beneficiaryVASP: { legalPerson: legalPerson("Harbourline Securities (fictional)", "HK") } },
  krProfile: { representativeName: "Chan Wai-man (fictional)" },
});
