import { recordIdFor } from "@travelpass/core";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  coordinatorCancellation,
  decisionDigest,
  decisionKind,
  type InstitutionDecision,
  registryRefusal,
  signDecision,
  verifyFlowProvenance,
  verifyInstitutionDecision,
} from "../src/decision-provenance";

const institution = privateKeyToAccount(generatePrivateKey());
const coordinator = privateKeyToAccount(generatePrivateKey());
const LEDGER = "0x00000000000000000000000000000000000000aa";
const flowId = "flow-1";
const recordId = recordIdFor(flowId);

const sign = (over: Partial<Parameters<typeof signDecision>[1]> = {}, by = institution) =>
  signDecision(by, {
    chainId: 31337,
    ledger: LEDGER,
    institution: "HANGANG-KR",
    jurisdiction: "KR",
    policyVersion: "v1",
    policyHash: `0x${"11".repeat(32)}`,
    responsibleSigner: by.address,
    reasonCode: "PAYEE_MISMATCH",
    recordId,
    flowId,
    termsHash: `0x${"22".repeat(32)}`,
    evidenceHash: null,
    basis: "vendor-signed-order",
    decidedAt: "2026-11-29T00:00:00.000Z",
    ...over,
  });
const expected = (over: Record<string, unknown> = {}) => ({
  chainId: 31337,
  ledger: LEDGER,
  recordId,
  flowId,
  institution: "HANGANG-KR",
  reasonCode: "PAYEE_MISMATCH",
  registeredSigner: institution.address,
  ...over,
});

describe("institution decision provenance (F8)", () => {
  it("verifies an institution-signed decision bound to its record, flow and anchored ledger record", async () => {
    const d = await sign();
    const record = {
      status: "Refused",
      closedBy: "HANGANG-KR",
      reasonCode: "PAYEE_MISMATCH",
      evidenceHash: decisionDigest(d),
    };
    expect((await verifyInstitutionDecision(d, expected({ record }))).ok).toBe(true);
    expect(decisionKind(d)).toBe("institutional-refusal");
  });

  it("rejects a fabricated coordinator decision, a wrong institution, another flow, an altered reason or anchor", async () => {
    const forged = await sign({}, coordinator);
    expect((await verifyInstitutionDecision(forged, expected())).ok).toBe(false);
    const d = await sign();
    expect((await verifyInstitutionDecision(d, expected({ institution: "HARBOUR-HK" }))).ok).toBe(false);
    expect((await verifyInstitutionDecision(d, expected({ registeredSigner: coordinator.address }))).ok).toBe(false);
    // Replay against another (or unrelated) flow.
    const other = recordIdFor("flow-2");
    expect((await verifyInstitutionDecision(d, expected({ recordId: other, flowId: "flow-2" }))).ok).toBe(false);
    // Altered reason after signing.
    const altered: InstitutionDecision = { ...d, reasonCode: "DENYLIST_BENEFICIARY" };
    expect((await verifyInstitutionDecision(altered, expected({ reasonCode: "DENYLIST_BENEFICIARY" }))).ok).toBe(false);
    // An anchored record that does not commit to this decision.
    const record = {
      status: "Refused",
      closedBy: "HANGANG-KR",
      reasonCode: "PAYEE_MISMATCH",
      evidenceHash: `0x${"00".repeat(32)}` as Hex,
    };
    expect((await verifyInstitutionDecision(d, expected({ record }))).ok).toBe(false);
    // A decision can never be signed for a record id that is not derived from its flow.
    await expect(sign({ recordId: recordIdFor("unrelated") })).rejects.toThrow(/not derived/);
  });

  it("derives registry refusals with regulator attribution for the deny list and regulator holds", () => {
    const base = { status: "Active", denyReason: "", active: true } as const;
    expect(registryRefusal(base, "Active", false)).toBeNull();
    expect(registryRefusal({ ...base, active: false, denyReason: "SANCTIONS" }, "Active", false)).toEqual({
      code: "DENYLIST_BENEFICIARY",
      basis: "regulator:deny-list",
    });
    expect(registryRefusal({ ...base, active: false, status: "Frozen" }, "Active", true)?.basis).toBe("regulator:hold");
    expect(registryRefusal({ ...base, active: false, status: "Frozen" }, "Active", false)?.basis).toBe(
      "registry:agent-status",
    );
    expect(registryRefusal({ ...base, active: false }, "Suspended", false)?.code).toBe("INSTITUTION_INACTIVE");
  });

  it("flow provenance: a coordinator cancellation must not be anchored as an institutional refusal", async () => {
    const deps = (status: string, evidenceHash: Hex = `0x${"00".repeat(32)}`) => ({
      chainId: 31337,
      ledger: LEDGER,
      signerOf: async () => institution.address,
      getRecord: async () => ({ status, closedBy: "HANGANG-KR", reasonCode: "PAYEE_MISMATCH", evidenceHash }),
    });
    const cancel = coordinatorCancellation("AMOUNT_MISMATCH");
    expect((await verifyFlowProvenance(deps("None"), { id: flowId, recordId, provenance: cancel })).ok).toBe(true);
    expect((await verifyFlowProvenance(deps("Refused"), { id: flowId, recordId, provenance: cancel })).ok).toBe(false);
    const d = await sign();
    const inst = { kind: "institutional-refusal" as const, institution: "HANGANG-KR", decision: d, anchored: true };
    expect(
      (await verifyFlowProvenance(deps("Refused", decisionDigest(d)), { id: flowId, recordId, provenance: inst })).ok,
    ).toBe(true);
    // Mislabelled as a regulator intervention, or relabelled without a decision: not verified.
    const mislabelled = { ...inst, kind: "regulator-intervention" as const };
    expect(
      (
        await verifyFlowProvenance(deps("Refused", decisionDigest(d)), {
          id: flowId,
          recordId,
          provenance: mislabelled,
        })
      ).ok,
    ).toBe(false);
    expect(
      (await verifyFlowProvenance(deps("Refused"), { id: flowId, recordId, provenance: { ...inst, decision: null } }))
        .ok,
    ).toBe(false);
  });
});
