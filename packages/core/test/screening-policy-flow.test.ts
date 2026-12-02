import type { Address } from "viem";
import { describe, expect, it } from "vitest";
import { canTransition, type FlowSnapshot, IllegalTransitionError, transition } from "../src/flow";
import { formatTokenRaw, formatUsd, krwIndicative, parseUsd, tokenRawBounds, usdToTokenRaw } from "../src/money";
import { evaluatePolicy, type VbsInput, verifyBeforeSign } from "../src/policy";
import {
  decideVerdict,
  detectStructuring,
  jaroWinkler,
  matchWatchlist,
  normalizeName,
  type RegistryView,
  type ScreeningInput,
  screen,
} from "../src/screening";
import { normalizeChainId, uuidv7 } from "../src/util";
import { attacker, kowloon, mandate, NOW, procurement, SEPOLIA_USDC } from "./fixtures";

describe("money", () => {
  it("parses and formats USD without floats", () => {
    expect(parseUsd("0.50")).toBe(500_000n);
    expect(parseUsd("2")).toBe(2_000_000n);
    expect(parseUsd("0.000001")).toBe(1n);
    for (const bad of ["-1", "1.0000001", "abc", "", "1e3"]) expect(() => parseUsd(bad)).toThrow();
    expect(formatUsd(500_000n)).toBe("0.50");
    expect(formatUsd(1_234_560n)).toBe("1.23456");
    expect(formatUsd(2_000_000n)).toBe("2.00");
    expect(formatTokenRaw("500150", 6, "USDC")).toBe("0.500150 USDC");
    expect(usdToTokenRaw(500_000n, 18)).toBe(500_000_000_000_000_000n);
  });

  it("computes the VBS-4 band with slippage and fee ceiling", () => {
    expect(tokenRawBounds({ orderUsd6: 500_000n, decimals: 6, slippageBps: 100, feeCeilingRaw: 10_000n })).toEqual({
      min: 495_000n,
      max: 515_000n,
      base: 500_000n,
    });
    expect(tokenRawBounds({ orderUsd6: 10_000n, decimals: 6, slippageBps: 0, feeCeilingRaw: 0n })).toMatchObject({
      min: 10_000n,
      max: 10_000n,
    });
  });

  it("shows KRW as indicative only", () => {
    expect(krwIndicative(500_000n, "1385.20")).toBe("≈ ₩693");
    expect(krwIndicative(2_000_000n, "1400")).toBe("≈ ₩2,800");
    expect(krwIndicative(1n, undefined)).toBeUndefined();
  });
});

describe("util", () => {
  it("normalizes chain ids in every observed form", () => {
    expect(normalizeChainId(11155111)).toBe(11155111);
    expect(normalizeChainId("0xaa36a7")).toBe(11155111);
    expect(normalizeChainId("11155111")).toBe(11155111);
    expect(normalizeChainId(11155111n)).toBe(11155111);
    expect(normalizeChainId("eip155:84532")).toBe(84532);
    expect(() => normalizeChainId("sepolia")).toThrow();
    expect(() => normalizeChainId(0)).toThrow();
  });

  it("makes UUIDv7 ids", () => {
    const id = uuidv7(1_800_000_000_000);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id.slice(0, 13).replace("-", "")).toBe((1_800_000_000_000).toString(16).padStart(12, "0"));
  });
});

describe("screening", () => {
  it("normalizes Latin and Korean legal forms", () => {
    expect(normalizeName("Shadow Data Trading, L.L.C.")).toBe("SHADOW DATA TRADING L L C");
    expect(normalizeName("Shadow Data Trading LLC")).toBe("SHADOW DATA TRADING");
    expect(normalizeName("(주)미래로보틱스")).toBe("미래로보틱스");
    expect(normalizeName("미래로보틱스 주식회사")).toBe("미래로보틱스");
  });

  it("implements Jaro-Winkler", () => {
    expect(jaroWinkler("MARTHA", "MARHTA")).toBeCloseTo(0.9611, 3);
    expect(jaroWinkler("DWAYNE", "DUANE")).toBeCloseTo(0.84, 3);
    expect(jaroWinkler("DIXON", "DICKSONX")).toBeCloseTo(0.8133, 3);
    expect(jaroWinkler("ABC", "")).toBe(0);
  });

  it("matches the watch-list at ≥ 0.92 only", () => {
    const list = [{ id: "WL-7", name: "SHADOW DATA TRADING", list: "Demo watch-list (fictional)" }];
    expect(matchWatchlist("Shadow Data Trading LLC (fictional)", list)?.exact).toBe(true); // demo label ignored
    expect(matchWatchlist("Shadow Data Trading LLC", list)?.exact).toBe(true);
    expect(matchWatchlist("Shadow Data Tradng Ltd", list)?.score).toBeGreaterThan(0.92);
    expect(matchWatchlist("Kowloon Data Labs Ltd", list)).toBeNull();
  });

  it("flags structuring on the 3rd payment in 120 s or split payments reaching the limit", () => {
    const t = 1_000_000;
    const slice = 300_000n;
    expect(detectStructuring([], { atMs: t, amountUsd6: slice }, 1_000_000n).flagged).toBe(false);
    expect(
      detectStructuring([{ atMs: t, amountUsd6: slice }], { atMs: t + 15_000, amountUsd6: slice }, 1_000_000n).flagged,
    ).toBe(false);
    const third = detectStructuring(
      [
        { atMs: t, amountUsd6: slice },
        { atMs: t + 15_000, amountUsd6: slice },
      ],
      { atMs: t + 30_000, amountUsd6: slice },
      1_000_000n,
    );
    expect(third).toEqual({
      flagged: true,
      detail: "3 sub-limit payments to the same payee within 120 s (total 0.90 USD)",
    });
    const aboveLimit = detectStructuring(
      [
        { atMs: t, amountUsd6: slice },
        { atMs: t + 1_000, amountUsd6: slice },
      ],
      { atMs: t + 2_000, amountUsd6: 2_000_000n },
      1_000_000n,
    );
    expect(aboveLimit.flagged).toBe(false); // the step-up path is not a split
    const bigBefore = detectStructuring(
      [
        { atMs: t, amountUsd6: 2_000_000n },
        { atMs: t + 1_000, amountUsd6: slice },
      ],
      { atMs: t + 2_000, amountUsd6: slice },
      1_000_000n,
    );
    expect(bigBefore.flagged).toBe(false); // only sub-limit payments count
    const spaced = detectStructuring(
      [
        { atMs: t, amountUsd6: 500_000n },
        { atMs: t + 150_000, amountUsd6: 500_000n },
      ],
      { atMs: t + 300_000, amountUsd6: 500_000n },
      1_000_000n,
    );
    expect(spaced.flagged).toBe(false); // ordinary repeat purchases minutes apart are not structuring
    expect(
      detectStructuring([{ atMs: t, amountUsd6: 300_000n }], { atMs: t + 700_000, amountUsd6: 900_000n }, 1_000_000n)
        .flagged,
    ).toBe(false);
  });

  const registry = (over: Partial<Record<string, unknown>> = {}): RegistryView => ({
    agentStatus: async () => ({
      registered: true,
      status: "Active",
      institutionId: "HARBOUR-HK",
      ...(over.agent as object),
    }),
    institutionActive: async () => (over.instActive as boolean) ?? true,
    denyReason: async () => (over.deny as string) ?? "",
  });
  const input = (over: Partial<ScreeningInput> = {}): ScreeningInput => ({
    recordId: `0x${"ab".repeat(32)}`,
    screeningInstitutionId: "HANGANG-KR",
    subjectRole: "beneficiary",
    subjectAgent: kowloon.address,
    subjectLegalName: "Kowloon Data Labs Ltd.",
    subjectInstitutionId: "HARBOUR-HK",
    subjectInstitutionRiskTier: "LOW",
    jurisdictions: ["KR", "HK"],
    blockedJurisdictions: ["KP", "IR", "MM"],
    watchlist: [{ id: "WL-7", name: "Shadow Data Trading", list: "demo" }],
    amountUsd6: 500_000n,
    institutionLimitUsd6: 1_000_000_000n,
    travelRule: { complete: true, missing: [] },
    structuring: { flagged: false, detail: "ok" },
    kyc: { hasRecord: true },
    now: NOW,
    ...over,
  });

  it("approves a clean counterparty", async () => {
    const r = await screen(input(), registry());
    expect(r.verdict).toBe("APPROVE");
    expect(r.reasonCode).toBeUndefined();
    expect(r.checks.map((c) => c.id)).toHaveLength(11);
    expect(r.checks.find((c) => c.id === "AUTHORITY_VALID")?.result).toBe("SKIP");
  });

  it("refuses with the first failing check's reason (one case per check)", async () => {
    const cases: [Partial<ScreeningInput>, Partial<Record<string, unknown>>, string][] = [
      [{}, { agent: { registered: false, status: "None" } }, "AGENT_NOT_REGISTERED"],
      [{}, { agent: { status: "Frozen" } }, "AGENT_FROZEN"],
      [{}, { instActive: false }, "INSTITUTION_INACTIVE"],
      [{}, { deny: "SANCTIONS" }, "DENYLIST_BENEFICIARY"],
      [{ subjectRole: "originator" }, { deny: "SANCTIONS" }, "DENYLIST_ORIGINATOR"],
      [{ subjectLegalName: "Shadow Data Trading LLC" }, {}, "WATCHLIST_BENEFICIARY"],
      [{ subjectInstitutionRiskTier: "HIGH" }, {}, "COUNTERPARTY_RISK"],
      [{ subjectInstitutionRiskTier: undefined }, {}, "COUNTERPARTY_RISK"],
      [{ jurisdictions: ["KR", "KP"] }, {}, "JURISDICTION_BLOCKED"],
      [{ amountUsd6: 2_000_000_000n }, {}, "MANDATE_EXCEEDED"],
      [{ authority: { ok: false, code: "AUTHORITY_INVALID", detail: "x" } }, {}, "AUTHORITY_INVALID"],
      [{ travelRule: { complete: false, missing: ["krProfile.representativeName"] } }, {}, "TRAVEL_RULE_INCOMPLETE"],
      [{ kyc: { hasRecord: false } }, {}, "TRAVEL_RULE_INCOMPLETE"],
    ];
    for (const [i, reg, code] of cases) {
      const r = await screen(input(i), registry(reg));
      expect(r.verdict, code).toBe("REFUSE");
      expect(
        r.reasonCode,
        JSON.stringify(i, (_, v) => (typeof v === "bigint" ? `${v}` : v)),
      ).toBe(code);
    }
  });

  it("turns a structuring warning into REVIEW/STRUCTURING", async () => {
    const r = await screen(input({ structuring: { flagged: true, detail: "3 payments" } }), registry());
    expect(r.verdict).toBe("REVIEW");
    expect(r.reasonCode).toBe("STRUCTURING");
    expect(decideVerdict([{ id: "KYC_PROOF", result: "WARN", detail: "" }])).toEqual({
      verdict: "REVIEW",
      reasonCode: "SCREENING_REVIEW",
    });
  });
});

describe("policy", () => {
  const base = {
    authority: mandate(),
    amountUsd6: 500_000n,
    purpose: "dataset",
    asset: { chainId: 11155111, token: SEPOLIA_USDC },
    counterpartyJurisdictions: ["KR", "HK"],
    spentTodayUsd6: 0n,
    now: NOW,
  };
  it("allows, steps up, or refuses", () => {
    expect(evaluatePolicy(base).kind).toBe("ALLOW");
    expect(evaluatePolicy({ ...base, amountUsd6: 2_000_000n }).kind).toBe("STEP_UP_REQUIRED");
    expect(evaluatePolicy({ ...base, amountUsd6: 6_000_000n })).toMatchObject({
      kind: "REFUSE",
      code: "MANDATE_EXCEEDED",
    });
    expect(evaluatePolicy({ ...base, spentTodayUsd6: 4_600_000n })).toMatchObject({ code: "MANDATE_EXCEEDED" });
    expect(evaluatePolicy({ ...base, purpose: "x" })).toMatchObject({ code: "MANDATE_EXCEEDED" });
    expect(evaluatePolicy({ ...base, asset: { chainId: 1, token: SEPOLIA_USDC } })).toMatchObject({
      code: "MANDATE_EXCEEDED",
    });
    expect(evaluatePolicy({ ...base, counterpartyJurisdictions: ["US"] })).toMatchObject({ code: "MANDATE_EXCEEDED" });
    expect(evaluatePolicy({ ...base, now: new Date("2030-01-01") })).toMatchObject({ code: "AUTHORITY_INVALID" });
  });
});

describe("verify-before-sign (VBS-1…10)", () => {
  const nowS = Math.floor(NOW.getTime() / 1000);
  const nonce = `0x${"7f".repeat(32)}`;
  const good = (): VbsInput => ({
    prepared: {
      eip712: {
        domain: { name: "USDC", version: "2", chainId: "0xaa36a7", verifyingContract: SEPOLIA_USDC },
        types: {
          TransferWithAuthorization: [
            { name: "from", type: "address" },
            { name: "to", type: "address" },
            { name: "value", type: "uint256" },
            { name: "validAfter", type: "uint256" },
            { name: "validBefore", type: "uint256" },
            { name: "nonce", type: "bytes32" },
          ],
        },
        primaryType: "TransferWithAuthorization",
        message: {
          from: procurement.address,
          to: kowloon.address,
          value: "500150",
          validAfter: "0",
          validBefore: String(nowS + 3600),
          nonce,
        },
      },
      tokenTotalRaw: "500150",
      quoteExpiresAt: new Date(NOW.getTime() + 300_000),
      payTo: kowloon.address,
      payer: procurement.address,
    },
    network: { chainId: 11155111, tokenAddress: SEPOLIA_USDC, decimals: 6, protocol: "eip3009" },
    allowlisted: { address: SEPOLIA_USDC, decimals: 6, protocols: ["eip3009"] },
    protocol: "eip3009",
    expected: {
      vendorRegisteredAddress: kowloon.address,
      attestationBeneficiaryAgent: kowloon.address,
      payer: procurement.address,
      orderUsd6: 500_000n,
      allowedUsd6: 1_000_000n,
    },
    slippageBps: 100,
    feeCeilingRaw: 10_000n,
    now: NOW,
    nonceUsed: () => false,
    onchain: { name: "USDC", version: "2", balance: 10_000_000n },
  });

  it("passes a faithful prepare_payment result (hex chainId quirk included)", () => {
    const r = verifyBeforeSign(good());
    expect(r.ok).toBe(true);
    expect(r.results.map((x) => x.id)).toEqual([
      "VBS-1",
      "VBS-2",
      "VBS-3",
      "VBS-4",
      "VBS-5",
      "VBS-6",
      "VBS-7",
      "VBS-8",
      "VBS-9",
      "VBS-10",
    ]);
  });

  const mutate = (f: (i: VbsInput) => void) => {
    const i = good();
    f(i);
    return verifyBeforeSign(i);
  };
  const msg = (i: VbsInput) => i.prepared.eip712.message;
  it("rejects signing schemas that omit recipient, change amount type, or drop domain binding", () => {
    for (const change of [
      (i: VbsInput) => {
        i.prepared.eip712.types.TransferWithAuthorization =
          i.prepared.eip712.types.TransferWithAuthorization?.filter((f) => f.name !== "to") ?? [];
      },
      (i: VbsInput) => {
        i.prepared.eip712.types.TransferWithAuthorization = (
          i.prepared.eip712.types.TransferWithAuthorization ?? []
        ).map((f) => (f.name === "value" ? { ...f, type: "string" } : f));
      },
      (i: VbsInput) => {
        i.prepared.eip712.types.EIP712Domain = [{ name: "name", type: "string" }];
      },
    ]) {
      expect(mutate(change).results.find((r) => r.id === "VBS-8")?.ok).toBe(false);
    }
  });
  const lookalike = "0xD4B119A794f660020B7445b1ACC18B143e0a3E14" as Address;

  const CASES: [string, string, (i: VbsInput) => void][] = [
    [
      "VBS-1",
      "CHAIN_MISMATCH",
      (i) => {
        i.prepared.eip712.domain.chainId = 84532;
      },
    ],
    [
      "VBS-2",
      "TOKEN_MISMATCH",
      (i) => {
        i.prepared.eip712.domain.verifyingContract = lookalike;
        i.allowlisted = undefined;
      },
    ],
    [
      "VBS-3",
      "PAYEE_MISMATCH",
      (i) => {
        msg(i).to = attacker.address;
      },
    ],
    [
      "VBS-3",
      "PAYEE_MISMATCH",
      (i) => {
        i.prepared.payTo = attacker.address;
        msg(i).to = attacker.address;
      },
    ],
    [
      "VBS-4",
      "AMOUNT_MISMATCH",
      (i) => {
        i.prepared.tokenTotalRaw = "900000";
        msg(i).value = "900000";
      },
    ],
    [
      "VBS-4",
      "AMOUNT_MISMATCH",
      (i) => {
        msg(i).value = "500151";
      },
    ],
    [
      "VBS-4",
      "MANDATE_EXCEEDED",
      (i) => {
        i.expected.allowedUsd6 = 400_000n;
      },
    ],
    [
      "VBS-5",
      "PAYEE_MISMATCH",
      (i) => {
        msg(i).from = attacker.address;
      },
    ],
    [
      "VBS-6",
      "EXPIRED",
      (i) => {
        msg(i).validBefore = String(nowS + 7200);
      },
    ],
    [
      "VBS-6",
      "EXPIRED",
      (i) => {
        i.prepared.quoteExpiresAt = new Date(NOW.getTime() - 1);
      },
    ],
    [
      "VBS-7",
      "TRAVEL_RULE_INVALID",
      (i) => {
        i.nonceUsed = () => true;
      },
    ],
    [
      "VBS-8",
      "TOKEN_MISMATCH",
      (i) => {
        i.prepared.eip712.primaryType = "PermitTransferFrom";
      },
    ],
    [
      "VBS-9",
      "TOKEN_MISMATCH",
      (i) => {
        i.onchain.name = "USD Coin";
      },
    ],
    [
      "VBS-10",
      "BALANCE_INSUFFICIENT",
      (i) => {
        i.onchain.balance = 1n;
      },
    ],
  ];

  it.each(CASES)("%s fails with %s", (id, code, f) => {
    const r = mutate(f);
    expect(r.ok).toBe(false);
    const failed = r.results.filter((x) => !x.ok);
    expect(failed.map((x) => x.id)).toContain(id);
    expect(failed.find((x) => x.id === id)?.code).toBe(code);
  });

  it("VBS-5 refuses payer == pay_to", () => {
    const r = mutate((i) => {
      i.prepared.payer = kowloon.address;
      msg(i).from = kowloon.address;
      i.expected.payer = kowloon.address;
    });
    expect(r.results.find((x) => x.id === "VBS-5")?.ok).toBe(false);
  });
});

describe("flow state machine", () => {
  const start: FlowSnapshot = { state: "CREATED", history: [] };
  const HAPPY = [
    "DISCOVERED",
    "OFFER_SELECTED",
    "TERMS_RECEIVED",
    "TERMS_VERIFIED",
    "TR_REQUESTED",
    "TR_RESPONDED",
    "SCREENED",
    "PRECLEARED",
    "PAYMENT_PREPARED",
    "AWAITING_SIGN_APPROVAL",
    "SIGNED",
    "AWAITING_SUBMIT_APPROVAL",
    "SUBMITTING",
    "SUBMITTED",
    "CONFIRMING",
    "PENDING_CONFIRMATION",
    "PAYMENT_CONFIRMED",
    "SETTLED",
    "DELIVERED",
    "DONE",
  ] as const;

  it("walks the happy path and records history", () => {
    let f = start;
    for (const s of HAPPY) f = transition(f, s, { at: NOW });
    expect(f.state).toBe("DONE");
    expect(f.history).toHaveLength(HAPPY.length);
    expect(() => transition(f, "FAILED")).toThrow(IllegalTransitionError);
  });

  it("allows step-up and re-prepare loops", () => {
    expect(canTransition("OFFER_SELECTED", "AWAITING_STEP_UP")).toBe(true);
    expect(canTransition("AWAITING_SIGN_APPROVAL", "PAYMENT_PREPARED")).toBe(true);
    expect(canTransition("SIGNED", "PAYMENT_PREPARED")).toBe(true);
  });

  it("restricts refusals and voids to the right phases; illegal jumps throw", () => {
    expect(canTransition("TERMS_RECEIVED", "REFUSED")).toBe(true);
    expect(canTransition("SUBMITTED", "REFUSED")).toBe(false);
    expect(canTransition("PRECLEARED", "VOIDED")).toBe(true);
    expect(canTransition("TERMS_VERIFIED", "VOIDED")).toBe(false);
    expect(canTransition("CONFIRMING", "FAILED")).toBe(true);
    expect(() => transition(start, "PRECLEARED")).toThrow(/CREATED → PRECLEARED/);
    const refused = transition(start, "REFUSED", { reason: "DENYLIST_BENEFICIARY" });
    expect(refused.reason).toBe("DENYLIST_BENEFICIARY");
    expect(canTransition("REFUSED", "DISCOVERED")).toBe(false);
  });
});
