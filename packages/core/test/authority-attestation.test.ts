import { encodeAbiParameters, keccak256, stringToBytes, zeroAddress } from "viem";
import { describe, expect, it } from "vitest";
import {
  attestationDigest,
  attestationFromJson,
  attestationToJson,
  institutionIdToBytes32,
  ledgerDomain,
  recoverAttestationSigner,
  signAttestation,
} from "../src/attestation";
import {
  type AuthorityCheck,
  checkAuthority,
  hashAuthority,
  recoverAuthoritySigner,
  type StepUp,
  type StepUpApproval,
  signAuthority,
  signStepUpApproval,
  stepUpApprovalDigest,
  stepUpTypedData,
  verifyStepUp,
} from "../src/authority";
import { approvalsHash, authorityHash, paymentRefFor, recordIdFor } from "../src/hashes";
import { checkTravelRuleComplete } from "../src/ivms101";
import { fromBytes32Text, toBytes32Text } from "../src/reasons";
import {
  acct,
  attacker,
  beneficiaryPart,
  kowloon,
  mandate,
  NOW,
  originatorPart,
  principal,
  procurement,
  SEPOLIA_USDC,
} from "./fixtures";

const ctx = {
  originatorAgent: procurement.address,
  purpose: "dataset",
  amountUsd6: 500_000n,
  asset: { chainId: 11155111, token: SEPOLIA_USDC },
  counterpartyJurisdictions: ["KR", "HK"],
  now: NOW,
};

describe("AgentAuthority (EIP-712 mandate)", () => {
  it("is signed by the principal and recovers", async () => {
    const signed = await signAuthority(principal, mandate());
    expect(await recoverAuthoritySigner(signed)).toBe(principal.address);
    expect(hashAuthority(signed.authority)).toMatch(/^0x[0-9a-f]{64}$/);
    await expect(signAuthority(attacker, mandate())).rejects.toThrow(/principal signer/);
  });

  it("F5: signs an owner-approver commitment that cannot be stripped, swapped or added without the principal", async () => {
    const committed = await signAuthority(principal, mandate({ ownerApprover: kowloon.address }));
    expect(await recoverAuthoritySigner(committed)).toBe(principal.address);
    expect((await checkAuthority(committed, ctx)).ok).toBe(true);
    // A distinct EIP-712 type: the commitment changes the mandate hash and the committed authorityHash.
    expect(hashAuthority(committed.authority)).not.toBe(hashAuthority(mandate()));
    expect(authorityHash(committed, null)).not.toBe(authorityHash(await signAuthority(principal, mandate()), null));
    const { ownerApprover: _o, ...stripped } = committed.authority;
    expect((await checkAuthority({ authority: stripped, signature: committed.signature }, ctx)).ok).toBe(false);
    const swapped = {
      authority: { ...committed.authority, ownerApprover: attacker.address },
      signature: committed.signature,
    };
    expect((await checkAuthority(swapped, ctx)).ok).toBe(false);
    const plain = await signAuthority(principal, mandate());
    const added = { authority: { ...plain.authority, ownerApprover: kowloon.address }, signature: plain.signature };
    expect((await checkAuthority(added, ctx)).ok).toBe(false);
  });

  it("passes inside the mandate", async () => {
    const r = await checkAuthority(await signAuthority(principal, mandate()), ctx);
    expect(r).toEqual({ ok: true, detail: "mandate valid; signed by the principal" });
  });

  it("rejects forged, misdirected, expired and out-of-scope use", async () => {
    const signed = await signAuthority(principal, mandate());
    const forged = { authority: { ...signed.authority, maxPerPaymentUsd: "100.00" }, signature: signed.signature };
    const cases: [Parameters<typeof checkAuthority>, string, RegExp][] = [
      [[forged, ctx], "AUTHORITY_INVALID", /principal/],
      [[signed, { ...ctx, originatorAgent: attacker.address }], "AUTHORITY_INVALID", /different agent/],
      [[signed, { ...ctx, now: new Date("2027-01-01T00:00:00Z") }], "AUTHORITY_INVALID", /expired/],
      [[signed, { ...ctx, now: new Date("2026-11-01T00:00:00Z") }], "AUTHORITY_INVALID", /not yet/],
      [[signed, { ...ctx, purpose: "weapons" }], "MANDATE_EXCEEDED", /purpose/],
      [[signed, { ...ctx, asset: { chainId: 84532, token: SEPOLIA_USDC } }], "MANDATE_EXCEEDED", /asset/],
      [[signed, { ...ctx, counterpartyJurisdictions: ["KR", "KP"] }], "MANDATE_EXCEEDED", /KP/],
      [[signed, { ...ctx, amountUsd6: 2_000_000n }], "MANDATE_EXCEEDED", /step-up/],
      [[signed, { ...ctx, spentTodayUsd6: 4_800_000n }], "MANDATE_EXCEEDED", /daily/],
    ];
    for (const [args, code, detail] of cases) {
      const r = await checkAuthority(...args);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe(code);
        expect(r.detail).toMatch(detail);
      }
    }
    const garbage = { authority: signed.authority, signature: `0x${"11".repeat(65)}` as const };
    expect((await checkAuthority(garbage, ctx)).ok).toBe(false);
  });

  it("fails closed at expiry and on invalid clock or budget inputs", async () => {
    const signed = await signAuthority(principal, mandate());
    for (const invalid of [
      { ...ctx, now: new Date(signed.authority.expiresAt) },
      { ...ctx, now: new Date(Number.NaN) },
      { ...ctx, amountUsd6: 0n },
      { ...ctx, amountUsd6: -1n },
      { ...ctx, spentTodayUsd6: -1n },
    ]) {
      expect((await checkAuthority(signed, invalid)).ok).toBe(false);
    }
  });

  describe("principal-signed step-up (F2)", () => {
    const recordId = recordIdFor("flow-step-up");
    const bound = { ...ctx, amountUsd6: 2_000_000n, recordId, beneficiaryAgent: kowloon.address };
    const approvalFor = async (over: Partial<StepUpApproval> = {}): Promise<StepUpApproval> => ({
      mandateHash: hashAuthority(mandate()),
      recordId,
      amountUsd6: "2000000",
      payer: procurement.address,
      payee: kowloon.address,
      token: SEPOLIA_USDC,
      settlementChainId: 11155111,
      expiresAt: String(Math.floor(NOW.getTime() / 1000) + 600),
      nonce: keccak256(stringToBytes("nonce-1")),
      ...over,
    });
    const stepUpWith = async (over: Partial<StepUpApproval> = {}, by = principal): Promise<StepUp> => {
      const signed = await signAuthority(principal, mandate());
      const approval = await approvalFor(over);
      const principalApproval =
        by === principal
          ? await signStepUpApproval(principal, signed, approval)
          : { approval, signature: await by.signTypedData(stepUpTypedData(approval)) };
      return {
        approvalId: "ap-1",
        amountUsd: (Number(approval.amountUsd6) / 1e6).toFixed(2),
        decidedAt: NOW.toISOString(),
        decidedBy: "principal",
        principalApproval,
      };
    };

    it("accepts an over-limit payment with the principal's signature over this exact payment", async () => {
      const signed = await signAuthority(principal, mandate());
      const stepUp = await stepUpWith();
      expect(await checkAuthority(signed, { ...bound, stepUp })).toEqual({
        ok: true,
        detail: "mandate valid with principal-signed step-up",
      });
      expect(authorityHash(signed, stepUp)).not.toBe(authorityHash(signed, null));
      const check = await verifyStepUp(signed, stepUp, {
        recordId,
        payer: procurement.address,
        payee: kowloon.address,
        token: SEPOLIA_USDC,
        settlementChainId: 11155111,
        amountUsd6: 2_000_000n,
      });
      expect(check.ok && check.digest).toBe(stepUpApprovalDigest(stepUp.principalApproval!.approval));
    });

    it("refuses an unsigned (coordinator-fabricated) step-up, and one without the payment binding", async () => {
      const signed = await signAuthority(principal, mandate());
      const fabricated = {
        approvalId: "ap-1",
        amountUsd: "2.00",
        decidedAt: NOW.toISOString(),
        decidedBy: "principal",
      };
      const r = await checkAuthority(signed, { ...bound, stepUp: fabricated });
      expect(r).toMatchObject({ ok: false, code: "AUTHORITY_INVALID" });
      expect(r.detail).toMatch(/not signed by the principal/);
      const { recordId: _r, ...unbound } = bound;
      expect(await checkAuthority(signed, { ...unbound, stepUp: await stepUpWith() })).toMatchObject({
        ok: false,
        detail: expect.stringMatching(/payment binding/),
      });
    });

    it("refuses forged signer, expiry, different payee/payer/token/chain/record/mandate and a lower limit", async () => {
      const signed = await signAuthority(principal, mandate());
      const other = await signAuthority(principal, mandate({ dailyBudgetUsd: "30.00" }));
      const cases: [string, Promise<AuthorityCheck>, string, RegExp][] = [
        [
          "forged",
          checkAuthority(signed, { ...bound, stepUp: await stepUpWith({}, attacker) }),
          "AUTHORITY_INVALID",
          /principal/,
        ],
        [
          "expired",
          checkAuthority(signed, {
            ...bound,
            stepUp: await stepUpWith({ expiresAt: String(Math.floor(NOW.getTime() / 1000)) }),
          }),
          "AUTHORITY_INVALID",
          /expired/,
        ],
        [
          "payee",
          checkAuthority(signed, { ...bound, beneficiaryAgent: attacker.address, stepUp: await stepUpWith() }),
          "AUTHORITY_INVALID",
          /different payment/,
        ],
        [
          "payee signed",
          checkAuthority(signed, { ...bound, stepUp: await stepUpWith({ payee: attacker.address }) }),
          "AUTHORITY_INVALID",
          /different payment/,
        ],
        [
          "token",
          checkAuthority(signed, { ...bound, stepUp: await stepUpWith({ token: zeroAddress }) }),
          "AUTHORITY_INVALID",
          /different payment/,
        ],
        [
          "chain",
          checkAuthority(signed, { ...bound, stepUp: await stepUpWith({ settlementChainId: 84532 }) }),
          "AUTHORITY_INVALID",
          /different payment/,
        ],
        [
          "record",
          checkAuthority(signed, { ...bound, recordId: recordIdFor("other"), stepUp: await stepUpWith() }),
          "AUTHORITY_INVALID",
          /different payment/,
        ],
        [
          "mandate",
          checkAuthority(other, { ...bound, stepUp: await stepUpWith() }),
          "AUTHORITY_INVALID",
          /different mandate/,
        ],
        [
          "amount",
          checkAuthority(signed, { ...bound, amountUsd6: 2_500_000n, stepUp: await stepUpWith() }),
          "MANDATE_EXCEEDED",
          /step-up limit/,
        ],
        [
          "low limit",
          checkAuthority(signed, { ...bound, stepUp: await stepUpWith({ amountUsd6: "1500000" }) }),
          "MANDATE_EXCEEDED",
          /step-up limit/,
        ],
      ];
      for (const [name, pending, code, detail] of cases) {
        const r = await pending;
        expect(r.ok, name).toBe(false);
        if (!r.ok) {
          expect(r.code, name).toBe(code);
          expect(r.detail, name).toMatch(detail);
        }
      }
      // Modified scope after signing: the recorded amount or the signed limit no longer agree with the signature.
      const widened = await stepUpWith();
      widened.principalApproval!.approval.amountUsd6 = "9000000";
      widened.amountUsd = "9.00";
      expect((await checkAuthority(signed, { ...bound, stepUp: widened })).ok).toBe(false);
      const relabelled = await stepUpWith();
      relabelled.amountUsd = "9.00";
      expect(await checkAuthority(signed, { ...bound, stepUp: relabelled })).toMatchObject({
        ok: false,
        detail: expect.stringMatching(/differs from the signed limit/),
      });
      await expect(signStepUpApproval(attacker, signed, await approvalFor())).rejects.toThrow(/principal/);
    });
  });
});

describe("Attestation (EIP-712, ComplianceLedger)", () => {
  const ledger = "0x5FbDB2315678afecb367f032d93F642f64180aa3" as const;
  const a = {
    recordId: recordIdFor("flow-1"),
    originatorAgent: procurement.address,
    beneficiaryAgent: kowloon.address,
    originatorInstitution: institutionIdToBytes32("HANGANG-KR"),
    beneficiaryInstitution: institutionIdToBytes32("HARBOUR-HK"),
    settlementChainId: 11155111n,
    asset: SEPOLIA_USDC,
    amountUsd6: 500_000n,
    paymentRef: paymentRefFor("PR-123"),
    travelRuleHash: keccak256(stringToBytes("tr")),
    screeningHash: keccak256(stringToBytes("scr")),
    authorityHash: keccak256(stringToBytes("auth")),
    expiresAt: 1_800_000_600n,
  };

  it('bytes32 ids equal Solidity bytes32("…")', () => {
    expect(institutionIdToBytes32("HANGANG-KR")).toBe(
      "0x48414e47414e472d4b5200000000000000000000000000000000000000000000",
    );
    expect(fromBytes32Text(toBytes32Text("AGENT_FROZEN"))).toBe("AGENT_FROZEN");
    expect(fromBytes32Text(`0x${"00".repeat(32)}`)).toBe("");
    expect(() => toBytes32Text("x".repeat(33))).toThrow();
  });

  it("digest equals a manual EIP-712 computation", () => {
    const typeHash = keccak256(
      stringToBytes(
        "Attestation(bytes32 recordId,address originatorAgent,address beneficiaryAgent,bytes32 originatorInstitution,bytes32 beneficiaryInstitution,uint256 settlementChainId,address asset,uint256 amountUsd6,bytes32 paymentRef,bytes32 travelRuleHash,bytes32 screeningHash,bytes32 authorityHash,uint64 expiresAt)",
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "address" },
          { type: "address" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint64" },
        ],
        [
          typeHash,
          a.recordId,
          a.originatorAgent,
          a.beneficiaryAgent,
          a.originatorInstitution,
          a.beneficiaryInstitution,
          a.settlementChainId,
          a.asset,
          a.amountUsd6,
          a.paymentRef,
          a.travelRuleHash,
          a.screeningHash,
          a.authorityHash,
          a.expiresAt,
        ],
      ),
    );
    const d = ledgerDomain(31337, ledger);
    const domainSep = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
        [
          keccak256(
            stringToBytes("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
          ),
          keccak256(stringToBytes(d.name)),
          keccak256(stringToBytes(d.version)),
          BigInt(d.chainId),
          d.verifyingContract,
        ],
      ),
    );
    const manual = keccak256(`0x1901${domainSep.slice(2)}${structHash.slice(2)}`);
    expect(attestationDigest(a, 31337, ledger)).toBe(manual);
    expect(attestationDigest(a, 177, ledger)).not.toBe(manual);
  });

  it("signs, recovers and round-trips through JSON", async () => {
    const inst = acct("inst-hangang");
    const sig = await signAttestation(inst, a, 31337, ledger);
    expect(await recoverAttestationSigner(a, sig, 31337, ledger)).toBe(inst.address);
    expect(await recoverAttestationSigner({ ...a, amountUsd6: 1n }, sig, 31337, ledger)).not.toBe(inst.address);
    const json = JSON.parse(JSON.stringify(attestationToJson(a)));
    expect(attestationFromJson(json)).toEqual(a);
    expect(() => attestationFromJson({ ...json, asset: zeroAddress.slice(0, 10) })).toThrow();
  });

  it("commitments are deterministic and order-sensitive", () => {
    expect(recordIdFor("f")).toBe(recordIdFor("f"));
    expect(recordIdFor("f")).not.toBe(recordIdFor("g"));
    const x = {
      approvalId: "1",
      kind: "pre-sign" as const,
      decidedAt: "t",
      decision: "approved" as const,
      shown: { payTo: "a", payer: "b", tokenTotalRaw: "1" },
    };
    const y = { ...x, approvalId: "2", kind: "pre-submit" as const };
    expect(approvalsHash([x, y])).not.toBe(approvalsHash([y, x]));
  });
});

describe("IVMS101 + KR profile completeness", () => {
  it("passes complete parts and reports gaps", async () => {
    const signed = await signAuthority(principal, mandate());
    const o = await originatorPart(signed);
    expect(checkTravelRuleComplete({ kind: "originator", data: o }, { krProfileRequired: true })).toEqual({
      complete: true,
      missing: [],
    });
    expect(
      checkTravelRuleComplete({ kind: "beneficiary", data: beneficiaryPart() }, { krProfileRequired: true }).complete,
    ).toBe(true);

    const noRep = { ...o, krProfile: undefined };
    expect(checkTravelRuleComplete({ kind: "originator", data: noRep }, { krProfileRequired: true }).missing).toEqual([
      "krProfile.representativeName",
    ]);
    expect(checkTravelRuleComplete({ kind: "originator", data: noRep }, { krProfileRequired: false }).complete).toBe(
      true,
    );

    const b = beneficiaryPart();
    const person = b.beneficiary.beneficiaryPersons[0]!.legalPerson;
    const gappy = {
      ...b,
      beneficiary: {
        accountNumber: ["not-a-wallet"],
        beneficiaryPersons: [
          {
            legalPerson: {
              ...person,
              nationalIdentification: undefined,
              geographicAddress: [],
              countryOfRegistration: "",
            },
          },
        ],
      },
    };
    expect(checkTravelRuleComplete({ kind: "beneficiary", data: gappy }, { krProfileRequired: false }).missing).toEqual(
      [
        "beneficiary.countryOfRegistration",
        "beneficiary.nationalIdentification|geographicAddress",
        "beneficiary.accountNumber",
      ],
    );
    expect(
      checkTravelRuleComplete({ kind: "originator", data: { nope: 1 } as never }, { krProfileRequired: false })
        .complete,
    ).toBe(false);
  });
});
