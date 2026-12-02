import { ANVIL_ID } from "@travelpass/config";
import { describe, expect, it } from "vitest";
import { institutionIdToBytes32 } from "../src/attestation";
import { canonicalHash } from "../src/canonical";
import { recoverPaymentConsentSigner, signPaymentConsent } from "../src/consent";
import { nominalAuthorityLimitCheck } from "../src/proof";
import { acct, attacker } from "./fixtures";

describe("transaction-bound institutional consent", () => {
  const signer = acct("institution-consent");
  const consent = {
    recordId: canonicalHash("record"),
    preparationHash: canonicalHash("complete exact HSP preparation"),
    signingDigest: canonicalHash("EIP-712 payment"),
    authorityHash: canonicalHash("principal mandate"),
    attestationDigest: canonicalHash("bilateral clearance"),
    institutionId: institutionIdToBytes32("HANGANG-KR"),
    policyHash: canonicalHash("kr-policy-v1"),
    expiresAt: "2000000000",
  };
  it("authenticates the institution and every transaction field", async () => {
    const signed = await signPaymentConsent(signer, consent, ANVIL_ID, signer.address);
    expect(await recoverPaymentConsentSigner(signed, ANVIL_ID, signer.address)).toBe(signer.address);
    for (const field of [
      "recordId",
      "preparationHash",
      "signingDigest",
      "authorityHash",
      "attestationDigest",
      "policyHash",
    ] as const) {
      expect(
        await recoverPaymentConsentSigner({ ...signed, [field]: canonicalHash("mutation") }, ANVIL_ID, signer.address),
      ).not.toBe(signer.address);
    }
    expect(await recoverPaymentConsentSigner(signed, ANVIL_ID, attacker.address)).not.toBe(signer.address);
  });
  it("binds the versioned authority scope and cannot downgrade its signature", async () => {
    const signed = await signPaymentConsent(
      signer,
      { ...consent, version: 2, scopeHash: canonicalHash("purpose and jurisdictions") },
      ANVIL_ID,
      signer.address,
    );
    if (!("version" in signed)) throw new Error("expected v2 consent");
    expect(await recoverPaymentConsentSigner(signed, ANVIL_ID, signer.address)).toBe(signer.address);
    expect(
      await recoverPaymentConsentSigner({ ...signed, scopeHash: canonicalHash("other") }, ANVIL_ID, signer.address),
    ).not.toBe(signer.address);
    const { version: _version, scopeHash: _scope, ...legacy } = signed;
    expect(await recoverPaymentConsentSigner(legacy, ANVIL_ID, signer.address)).not.toBe(signer.address);
  });
  it("refuses a nominal over-limit payment without sufficient recorded step-up", () => {
    const limits = { maxPerPaymentUsd: "1.00", dailyBudgetUsd: "3.00" };
    expect(nominalAuthorityLimitCheck(1_000_000n, limits, null)).toBe(true);
    expect(nominalAuthorityLimitCheck(2_000_000n, limits, null)).toBe(false);
    const step = {
      approvalId: "step",
      amountUsd: "2.00",
      decidedAt: "2026-11-27T00:00:00.000Z",
      decidedBy: "operator",
    };
    expect(nominalAuthorityLimitCheck(2_000_000n, limits, step)).toBe(true); // mathematical sufficiency only, not authentication
    expect(nominalAuthorityLimitCheck(4_000_000n, limits, { ...step, amountUsd: "4.00" })).toBe(false);
  });
});
