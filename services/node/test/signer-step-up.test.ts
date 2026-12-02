import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentAuthority,
  hashAuthority,
  type StepUp,
  type StepUpApproval,
  signAuthority,
  signStepUpApproval,
  stepUpTypedData,
} from "@travelpass/core";
import { type Address, type Hex, keccak256, stringToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { authorizeSignerStepUp, SignerRefused, SignerStore } from "../src/payer-signer";

/** F2: the isolated payer signer independently authenticates a step-up and keeps its nonce single-use on disk. */
const key = (label: string) => keccak256(stringToBytes(`signer-step-up/${label}`));
const principal = privateKeyToAccount(key("principal"));
const coordinator = privateKeyToAccount(key("coordinator"));
const payer = privateKeyToAccount(key("payer")).address;
const payee = privateKeyToAccount(key("payee")).address;
const other = privateKeyToAccount(key("other")).address;
const token = "0x5FbDB2315678afecb367f032d93F642f64180aa3" as Address;
const chainId = 31337;
const NOW = new Date("2026-11-27T10:00:00Z");
const recordId = key("record");
const trust = { principalSigner: principal.address, settlementChainId: chainId, token };
const terms: AgentAuthority = {
  v: 1,
  mandateId: "m-1",
  principalRef: key("ref"),
  principalSigner: principal.address,
  agent: payer,
  purposes: ["data-feed"],
  maxPerPaymentUsd: "1.00",
  dailyBudgetUsd: "25.00",
  assets: [{ chainId, token }],
  allowedJurisdictions: ["KR", "HK"],
  humanPresence: "required",
  validFrom: "2026-11-20T00:00:00.000Z",
  expiresAt: "2026-12-31T00:00:00.000Z",
};
const approval = (over: Partial<StepUpApproval> = {}): StepUpApproval => ({
  mandateHash: hashAuthority(terms),
  recordId,
  amountUsd6: "2000000",
  payer,
  payee,
  token,
  settlementChainId: chainId,
  expiresAt: String(Math.floor(NOW.getTime() / 1000) + 600),
  nonce: key("nonce-1"),
  ...over,
});
async function setup() {
  const authority = await signAuthority(principal, terms);
  const stepUp = async (over: Partial<StepUpApproval> = {}, by = principal): Promise<StepUp> => {
    const a = approval(over);
    return {
      approvalId: "ap",
      amountUsd: (Number(a.amountUsd6) / 1e6).toFixed(2),
      decidedAt: NOW.toISOString(),
      decidedBy: "principal",
      principalApproval:
        by === principal
          ? await signStepUpApproval(principal, authority, a)
          : { approval: a, signature: (await by.signTypedData(stepUpTypedData(a))) as Hex },
    };
  };
  const file = join(mkdtempSync(join(tmpdir(), "tp-signer-stepup-")), "signer.db");
  return { authority, stepUp, file, store: new SignerStore(file) };
}
const codeOf = async (p: Promise<void>) => {
  try {
    await p;
    return "accepted";
  } catch (error) {
    return error instanceof SignerRefused ? error.code : String(error);
  }
};

describe("payer signer step-up verification (F2)", () => {
  it("accepts the principal-signed step-up for the exact payment and re-accepts the same approval", async () => {
    const { authority, stepUp, store } = await setup();
    const s = await stepUp();
    const base = { trust, store, authority, stepUp: s, recordId, payer, payee, amountUsd6: 2_000_000n, now: NOW };
    expect(await codeOf(authorizeSignerStepUp(base))).toBe("accepted");
    // approval-required, then signed: the same approval is presented twice.
    expect(await codeOf(authorizeSignerStepUp(base))).toBe("accepted");
    // Within the per-payment limit and without a step-up the check does not apply (S1 path unchanged).
    expect(await codeOf(authorizeSignerStepUp({ ...base, stepUp: null, amountUsd6: 500_000n }))).toBe("accepted");
  });

  it("refuses a coordinator-fabricated step-up: unsigned, signed by another key, or missing above the limit", async () => {
    const { authority, stepUp, store } = await setup();
    const base = { trust, store, authority, recordId, payer, payee, amountUsd6: 2_000_000n, now: NOW };
    const { principalApproval: _p, ...unsigned } = await stepUp();
    expect(await codeOf(authorizeSignerStepUp({ ...base, stepUp: unsigned }))).toBe("AUTHORITY_INVALID");
    expect(await codeOf(authorizeSignerStepUp({ ...base, stepUp: await stepUp({}, coordinator) }))).toBe(
      "AUTHORITY_INVALID",
    );
    expect(await codeOf(authorizeSignerStepUp({ ...base, stepUp: null }))).toBe("AUTHORITY_INVALID");
    // A mandate (and step-up) from a principal the signer does not pin is refused even if self-consistent.
    const rogueTerms = { ...terms, principalSigner: coordinator.address };
    const rogue = await signAuthority(coordinator, rogueTerms);
    const rogueStep: StepUp = {
      ...(await stepUp()),
      principalApproval: await signStepUpApproval(
        coordinator,
        rogue,
        approval({ mandateHash: hashAuthority(rogueTerms) }),
      ),
    };
    expect(await codeOf(authorizeSignerStepUp({ ...base, authority: rogue, stepUp: rogueStep }))).toBe(
      "AUTHORITY_INVALID",
    );
  });

  it("refuses expired, different payee/amount/token/chain/record and a modified scope", async () => {
    const { authority, stepUp, store } = await setup();
    const base = { trust, store, authority, recordId, payer, payee, amountUsd6: 2_000_000n, now: NOW };
    const cases: [string, Parameters<typeof authorizeSignerStepUp>[0], string][] = [
      [
        "expired",
        { ...base, stepUp: await stepUp({ expiresAt: String(NOW.getTime() / 1000 - 1) }) },
        "AUTHORITY_INVALID",
      ],
      ["payee", { ...base, payee: other, stepUp: await stepUp() }, "AUTHORITY_INVALID"],
      ["amount", { ...base, amountUsd6: 2_000_001n, stepUp: await stepUp() }, "BUDGET_EXCEEDED"],
      ["token", { ...base, trust: { ...trust, token: other }, stepUp: await stepUp() }, "AUTHORITY_INVALID"],
      ["chain", { ...base, trust: { ...trust, settlementChainId: 1 }, stepUp: await stepUp() }, "AUTHORITY_INVALID"],
      ["record", { ...base, recordId: key("other-record"), stepUp: await stepUp() }, "AUTHORITY_INVALID"],
    ];
    for (const [name, input, code] of cases) expect(await codeOf(authorizeSignerStepUp(input)), name).toBe(code);
    const widened = await stepUp();
    widened.principalApproval!.approval.amountUsd6 = "5000000";
    widened.amountUsd = "5.00";
    expect(await codeOf(authorizeSignerStepUp({ ...base, amountUsd6: 5_000_000n, stepUp: widened }))).toBe(
      "AUTHORITY_INVALID",
    );
  });

  it("refuses a reused step-up nonce, durably across a signer restart", async () => {
    const { authority, stepUp, store, file } = await setup();
    const base = { trust, store, authority, recordId, payer, payee, amountUsd6: 2_000_000n, now: NOW };
    expect(await codeOf(authorizeSignerStepUp({ ...base, stepUp: await stepUp() }))).toBe("accepted");
    // Same nonce, different (validly signed) approval: another record, or a higher limit.
    const otherRecord = key("record-2");
    const restarted = new SignerStore(file);
    expect(
      await codeOf(
        authorizeSignerStepUp({
          ...base,
          store: restarted,
          recordId: otherRecord,
          stepUp: await stepUp({ recordId: otherRecord }),
        }),
      ),
    ).toBe("REPLAY");
    expect(
      await codeOf(
        authorizeSignerStepUp({ ...base, store: restarted, stepUp: await stepUp({ amountUsd6: "3000000" }) }),
      ),
    ).toBe("REPLAY");
    // A fresh nonce for the other record is accepted.
    expect(
      await codeOf(
        authorizeSignerStepUp({
          ...base,
          store: restarted,
          recordId: otherRecord,
          stepUp: await stepUp({ recordId: otherRecord, nonce: key("nonce-2") }),
        }),
      ),
    ).toBe("accepted");
  });
});
