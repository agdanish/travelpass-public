import { A2AClient } from "@travelpass/a2a";
import {
  type Attestation,
  attestationDigest,
  authorityHash,
  hashAuthority,
  institutionIdToBytes32,
  parseUsd,
  paymentRefFor,
  recordIdFor,
  type StepUp,
  type StepUpApproval,
  sealJson,
  stepUpTypedData,
  verifyStepUp,
} from "@travelpass/core";
import {
  AGENTS,
  ApprovalService,
  type ComplianceNode,
  type Draft,
  type FlowData,
  INSTITUTIONS,
  openRecord,
  originatorPart,
  PRINCIPALS,
} from "@travelpass/node";
import { type Address, type Hex, keccak256, stringToBytes } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startSandbox } from "./harness";

type Sandbox = Awaited<ReturnType<typeof startSandbox>>;
let sb: Sandbox;

const flow = (id: string) =>
  sb.rt.store.getFlow(id) as NonNullable<ReturnType<Sandbox["rt"]["store"]["getFlow"]>> & { data: FlowData };
async function run(scenario: "S1" | "S2" | "S3" | "S5") {
  const { flowId } = sb.services.runner.start(scenario);
  await sb.services.runner.done(flowId);
  return flow(flowId);
}
const states = (id: string) => sb.rt.store.events(id).map((e) => e.state);
type Provenance = {
  provenance: { kind: string; institution?: string; anchored?: boolean; decision: Record<string, unknown> };
  verification: { ok: boolean; checks: unknown[] };
};
const provenance = async (id: string) =>
  (await (await fetch(`${sb.baseUrl}/api/flows/${id}/provenance`)).json()) as Provenance;

beforeAll(async () => {
  sb = await startSandbox(8611);
}, 120_000);
afterAll(async () => {
  await sb?.stop();
});

describe("TravelPass scenarios on anvil with the guide-faithful mock HSP (SDD §13)", () => {
  it("parity: TS EIP-712 digest equals ComplianceLedger.hashAttestation for 20 random attestations", async () => {
    for (let i = 0; i < 20; i++) {
      const h = (s: string) => keccak256(stringToBytes(`${s}-${i}`));
      const a: Attestation = {
        recordId: h("r"),
        originatorAgent: `0x${h("o").slice(26)}` as Address,
        beneficiaryAgent: `0x${h("b").slice(26)}` as Address,
        originatorInstitution: institutionIdToBytes32("HANGANG-KR"),
        beneficiaryInstitution: institutionIdToBytes32("HARBOUR-HK"),
        settlementChainId: BigInt(1 + i * 7919),
        asset: `0x${h("a").slice(26)}` as Address,
        amountUsd6: BigInt(i) * 123_456n + 1n,
        paymentRef: h("p"),
        travelRuleHash: h("t"),
        screeningHash: h("s"),
        authorityHash: h("k"),
        expiresAt: BigInt(1_800_000_000 + i),
      };
      const onchain = await sb.rt.ledger.ledger.hashAttestation(a);
      expect(attestationDigest(a, 31337, sb.deployment.ledger as Address)).toBe(onchain);
    }
  });

  it("S1: cross-border happy path - cleared, paid via HSP, verified on-chain, settled, delivered", async () => {
    const f = await run("S1");
    expect(f.state, f.data.error).toBe("DONE");
    expect(states(f.id)).toEqual(
      expect.arrayContaining([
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
        "PAYMENT_CONFIRMED",
        "SETTLED",
        "DELIVERED",
        "DONE",
      ]),
    );
    const rec = await sb.rt.ledger.ledger.getRecord(f.data.recordId);
    expect(rec.status).toBe("Settled");
    expect(rec.originatorInstitution).toBe("HANGANG-KR");
    expect(rec.beneficiaryInstitution).toBe("HARBOUR-HK");
    expect(rec.amountUsd6).toBe(500_000n);
    expect(rec.paymentRef).toBe(paymentRefFor(f.data.order?.paymentRequestId as string));
    expect(rec.settlementTxHash).toBe(f.data.verification?.txHash);
    expect(rec.tokenTotalRaw).toBe(BigInt(f.data.prepared?.tokenTotalRaw as string));
    expect(f.data.verification?.ok).toBe(true);
    expect(f.data.payment).toMatchObject({ status: "payment-safe", attributionVerified: true });
    expect(f.data.approvals.map((a) => a.kind)).toEqual(["pre-sign", "pre-submit"]);
    expect(f.data.vbs?.every((v) => v.ok)).toBe(true);
    expect(JSON.stringify(f.data.delivered)).toContain("FICTIONAL SAMPLE");
    expect(f.data.delivered).toMatchObject({
      payerFlowId: f.id,
      paymentRequestId: f.data.order?.paymentRequestId,
      contentHash: f.data.order?.deliveryContentHash,
    });
    const tools = sb.rt.store.hspCalls(f.id).map((c) => c.tool);
    expect(tools).toEqual(
      expect.arrayContaining([
        "get_chain_config",
        "create_order",
        "get_order",
        "prepare_payment",
        "estimate_fee",
        "finalize_payment",
        "submit_payment",
        "query_payment",
      ]),
    );
  });

  it("S2: deny-listed cheapest vendor refused before anything is signed; refusal anchored", async () => {
    const f = await run("S2");
    expect(f.state).toBe("REFUSED");
    expect(f.reason).toBe("DENYLIST_BENEFICIARY");
    expect(f.data.selected?.vendor).toBe("shadow");
    const rec = await sb.rt.ledger.ledger.getRecord(f.data.recordId);
    expect(rec).toMatchObject({ status: "Refused", reasonCode: "DENYLIST_BENEFICIARY", closedBy: "HANGANG-KR" });
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("prepare_payment");
    // F8: the deny list is the regulator's action, enforced and signed by the originator institution itself.
    const p = await provenance(f.id);
    expect(p.provenance).toMatchObject({ kind: "regulator-intervention", institution: "HANGANG-KR", anchored: true });
    expect(p.provenance.decision).toMatchObject({ basis: "regulator:deny-list", flowId: f.id });
    expect(p.verification.ok, JSON.stringify(p.verification.checks)).toBe(true);
    expect(sb.rt.store.events(f.id).at(-1)?.actor).toBe("regulator");
  });

  it("S3: tampered payee caught by the terms check; refusal anchored", async () => {
    const f = await run("S3");
    expect(f.state).toBe("REFUSED");
    expect(f.reason).toBe("PAYEE_MISMATCH");
    expect((await sb.rt.ledger.ledger.getRecord(f.data.recordId)).status).toBe("Refused");
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("prepare_payment");
    // F8: HANGANG re-derived PAYEE_MISMATCH from the vendor-signed order it fetched from HARBOUR, and signed it.
    const p = await provenance(f.id);
    expect(p.provenance).toMatchObject({ kind: "institutional-refusal", institution: "HANGANG-KR", anchored: true });
    expect(p.provenance.decision).toMatchObject({ basis: "vendor-signed-order", reasonCode: "PAYEE_MISMATCH" });
    expect(p.verification.ok, JSON.stringify(p.verification.checks)).toBe(true);
    expect(sb.rt.store.events(f.id).at(-1)?.actor).toBe("HANGANG-KR");
  });

  it("S4: one freeze on HSK stops the agent everywhere (time-to-stop measured); unfreeze restores it", async () => {
    const kowloon = sb.rt.address(AGENTS.kowloon.keyRole);
    await sb.services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Frozen", "SUSPICIOUS_ACTIVITY");
    const refused = await run("S1");
    expect(refused.state).toBe("REFUSED");
    expect(refused.reason).toBe("AGENT_FROZEN");
    expect(refused.data.timeToStopMs).toBeGreaterThanOrEqual(0);
    expect((await sb.rt.ledger.ledger.getRecord(refused.data.recordId)).reasonCode).toBe("AGENT_FROZEN");
    const p = await provenance(refused.id);
    expect(p.provenance).toMatchObject({ kind: "institutional-refusal", institution: "HANGANG-KR" });
    expect(p.provenance.decision).toMatchObject({ basis: "registry:agent-status" });
    expect(p.verification.ok).toBe(true);
    await sb.services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Active", "");
    const ok = await run("S1");
    expect(ok.state, ok.data.error).toBe("DONE");
  });

  it("S5: over-limit purchase needs a one-time step-up, folded into authorityHash (same institution)", async () => {
    const f = await run("S5");
    expect(f.state, f.data.error).toBe("DONE");
    expect(f.data.approvals.map((a) => a.kind)).toEqual(["step-up", "pre-sign", "pre-submit"]);
    const rec = await sb.rt.ledger.ledger.getRecord(f.data.recordId);
    expect(rec.originatorInstitution).toBe("HANGANG-KR");
    expect(rec.beneficiaryInstitution).toBe("HANGANG-KR");
    expect(rec.authorityHash).toBe(authorityHash(sb.rt.procurementMandate, f.data.stepUp as StepUp));
    expect(rec.authorityHash).not.toBe(authorityHash(sb.rt.procurementMandate, null));
    // F2: the step-up is the principal's EIP-712 signature over this exact payment, not a coordinator record.
    const step = f.data.stepUp as StepUp;
    expect(step.principalApproval?.approval).toMatchObject({
      recordId: f.data.recordId,
      payer: sb.rt.address("agentProcurement"),
      payee: sb.rt.address("agentBusan"),
      token: sb.rt.settlement.token.address,
      settlementChainId: sb.rt.settlement.chainId,
      mandateHash: hashAuthority(sb.rt.procurementMandate.authority),
    });
    const check = await verifyStepUp(sb.rt.procurementMandate, step, {
      recordId: f.data.recordId,
      payer: sb.rt.address("agentProcurement"),
      payee: sb.rt.address("agentBusan"),
      token: sb.rt.settlement.token.address,
      settlementChainId: sb.rt.settlement.chainId,
      amountUsd6: 2_000_000n,
    });
    expect(check.ok).toBe(true);
    // The signed limit is this one payment's maximum debit: the 2.00 USD price plus the rate and fee ceilings.
    const limit = BigInt(step.principalApproval?.approval.amountUsd6 ?? "0");
    expect(limit).toBe(parseUsd(step.amountUsd));
    expect(limit > 2_000_000n && limit < 2_100_000n).toBe(true);
    expect(BigInt(f.data.prepared?.tokenTotalRaw ?? "0")).toBeLessThanOrEqual(limit);
  });

  it("S5: a step-up approved with a signature from anyone but the principal is refused before clearance", async () => {
    const decide = sb.rt.approvals.decide.bind(sb.rt.approvals);
    const attacker = sb.rt.accounts.attacker;
    const spy = vi.spyOn(sb.rt.approvals, "request").mockImplementation((flowId, state, kind, shown) => {
      const p = ApprovalService.prototype.request.call(sb.rt.approvals, flowId, state, kind, shown);
      const pending = sb.rt.store.approvals({ flowId, status: "pending" }).at(-1);
      if (kind === "step-up" && pending && shown.stepUpApproval)
        void attacker.signTypedData(stepUpTypedData(shown.stepUpApproval)).then((principalSignature) => {
          try {
            decide(pending.id, "approved", "compromised coordinator", { principalSignature });
          } catch {
            /* already decided */
          }
        });
      return p;
    });
    try {
      const f = await run("S5");
      expect(f.state).toBe("REFUSED");
      expect(f.reason).toBe("AUTHORITY_INVALID");
      expect(f.data.clearance).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it("S5b: four 0.30 USD slices within seconds - the 3rd trips STRUCTURING and is refused", async () => {
    const { flowIds, groupId } = sb.services.runner.start("S5b");
    await sb.services.runner.done(groupId as string);
    const out = flowIds.map((id) => [flow(id).state, flow(id).reason]);
    expect(out).toEqual([
      ["DONE", null],
      ["DONE", null],
      ["REFUSED", "STRUCTURING"],
      ["REFUSED", "STRUCTURING"],
    ]);
    const third = flow(flowIds[2] as string);
    expect((await sb.rt.ledger.ledger.getRecord(third.data.recordId)).status).toBe("Refused");
  });

  it("S6: the regulator verifies one record against HSK and decrypts only that record", async () => {
    const s1 = sb.rt.store.listFlows(100).find((f) => f.scenario === "S1" && f.state === "DONE");
    if (!s1) throw new Error("no completed S1 flow");
    const view = await openRecord(sb.rt, sb.services.nodes, (s1.data as FlowData).recordId as Hex, "test regulator");
    expect(view.allChecksPass).toBe(true);
    expect(view.checks.length).toBe(7);
    expect(JSON.stringify(view.originator)).toContain("Mirae Robotics");
    expect(JSON.stringify(view.beneficiary)).toContain("Kowloon Data Labs");
    expect(view.mandate).toMatchObject({ maxPerPaymentUsd: "1.00" });
    expect(sb.rt.store.regulatorAccessLog().length).toBeGreaterThan(0);
  });

  it("HTTP API: world, flows, records and proof", async () => {
    sb.rt.now = () => new Date(Date.now() + 180_000); // past the 120 s structuring window for kowloon
    const world = (await (await fetch(`${sb.baseUrl}/api/world`)).json()) as {
      agents: { id: string; onchain: { active: boolean } }[];
    };
    expect(world.agents.find((a) => a.id === "shadow")?.onchain.active).toBe(false);
    const created = (await (
      await fetch(`${sb.baseUrl}/api/flows`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario: "S1" }),
      })
    ).json()) as { flowId: string };
    await sb.services.runner.done(created.flowId);
    const detail = (await (await fetch(`${sb.baseUrl}/api/flows/${created.flowId}`)).json()) as {
      state: string;
      events: unknown[];
    };
    expect(detail.state).toBe("DONE");
    expect(detail.events.length).toBeGreaterThan(15);
    const records = (await (await fetch(`${sb.baseUrl}/api/records`)).json()) as unknown[];
    expect(records.length).toBeGreaterThanOrEqual(9);
    const proof = (await (await fetch(`${sb.baseUrl}/api/proof`)).json()) as {
      counters: Record<string, number>;
      payments: { report: string }[];
    };
    expect(proof.counters.settled).toBeGreaterThanOrEqual(5);
    expect(proof.payments[0]?.report).toContain("HSP Agentic Payment - QA Result");
    const card = (await (await fetch(`${sb.baseUrl}/a2a/agents/kowloon/.well-known/agent-card.json`)).json()) as {
      name: string;
    };
    expect(card.name).toContain("(fictional)");
  });

  it("an institution's refusal carries its own policy-bound decision record (version, hash, jurisdiction, signer)", async () => {
    const recordId = `0x${"ab".repeat(32)}`;
    const reply = await new A2AClient({ retries: 0 }).send(`${sb.baseUrl}/a2a/institutions/HARBOUR-HK`, {
      metadata: {
        "travelpass.tr.phase": "request",
        "travelpass.tr.payload": { draft: { recordId, beneficiaryInstitution: "HANGANG-KR" } },
      },
    });
    const payload = reply.metadata["travelpass.tr.payload"] as { reasonCode: string; decision: Record<string, string> };
    expect(reply.metadata["travelpass.tr.phase"]).toBe("rejected");
    const harbour = await sb.rt.ledger.registry.getInstitution("HARBOUR-HK");
    expect(payload.decision).toMatchObject({
      v: 2,
      institution: "HARBOUR-HK",
      jurisdiction: "HK",
      reasonCode: payload.reasonCode,
    });
    // This forged, unauthenticated request is refused before its record is trusted, so no record id is adopted.
    expect([recordId, "unavailable"]).toContain(payload.decision.recordId);
    expect(payload.decision.policyVersion).toBeTruthy();
    expect(payload.decision.policyHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(payload.decision.responsibleSigner.toLowerCase()).toBe(harbour?.signer.toLowerCase());
  });

  it("a settled payment with a non-conforming delivery opens an explicit dispute; payment stays a separate fact", async () => {
    const original = sb.rt.a2a.artifactData.bind(sb.rt.a2a);
    const spy = vi
      .spyOn(sb.rt.a2a, "artifactData")
      .mockImplementation((task) => original(task).map((a) => ({ ...(a as object), content: { tampered: true } })));
    try {
      const f = await run("S1");
      expect(f.state).toBe("FAILED");
      expect(f.data.verification?.ok).toBe(true);
      expect(f.data.dispute).toMatchObject({
        status: "open",
        reason: "DELIVERY_INTEGRITY",
        recordId: f.data.recordId,
        resolution: "none-automatic",
      });
      expect(f.data.dispute?.receivedContentHash).not.toBe(f.data.dispute?.expectedContentHash);
      expect(f.data.delivered).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("F2: a step-up is accepted by an institution only as the principal's signature over the exact payment", () => {
  type Internals = {
    sendTr(to: string, phase: string, payload: unknown): Promise<{ metadata: Record<string, unknown> }>;
    recipients(id: string): Promise<{ kid: string; publicKey: Hex }[]>;
  };
  const hangang = () => sb.services.nodes["HANGANG-KR"] as ComplianceNode;
  const harbour = () => sb.services.nodes["HARBOUR-HK"] as ComplianceNode;
  const mandate = () => sb.rt.procurementMandate;
  let n = 0;
  const draftFor = (over: Partial<Draft> = {}): Draft => {
    n += 1;
    const paymentRequestId = `f2-pr-${n}-${Date.now()}`;
    return {
      recordId: recordIdFor(`f2-flow-${paymentRequestId}`),
      paymentRef: paymentRefFor(paymentRequestId),
      paymentRequestId,
      amountUsd6: "2000000",
      asset: sb.rt.settlement.token.address,
      settlementChainId: sb.rt.settlement.chainId,
      originatorAgent: sb.rt.address("agentProcurement"),
      beneficiaryAgent: sb.rt.address("agentKowloon"),
      originatorInstitution: "HANGANG-KR",
      beneficiaryInstitution: "HARBOUR-HK",
      purpose: "dataset",
      ...over,
    };
  };
  const stepUpFor = async (d: Draft, over: Partial<StepUpApproval> = {}, by = sb.rt.accounts.principalMirae) => {
    const approval: StepUpApproval = {
      mandateHash: hashAuthority(mandate().authority),
      recordId: d.recordId,
      amountUsd6: d.amountUsd6,
      payer: d.originatorAgent,
      payee: d.beneficiaryAgent,
      token: d.asset,
      settlementChainId: d.settlementChainId,
      expiresAt: String(Math.floor(Date.now() / 1000) + 600),
      nonce: keccak256(stringToBytes(`f2-nonce-${d.recordId}`)),
      ...over,
    };
    return {
      approvalId: "f2",
      amountUsd: (Number(approval.amountUsd6) / 1e6).toFixed(2),
      decidedAt: new Date().toISOString(),
      decidedBy: "principal",
      principalApproval: { approval, signature: await by.signTypedData(stepUpTypedData(approval)) },
    } satisfies StepUp;
  };
  const noteOrder = (d: Draft) =>
    harbour().noteOrderAsOperator(d.paymentRequestId, {
      vendor: "kowloon",
      payTo: d.beneficiaryAgent,
      usd: (Number(d.amountUsd6) / 1e6).toFixed(2),
      hspFlowId: "f2",
    });
  /** The originator's clearance, given a coordinator-supplied step-up. */
  const clear = async (d: Draft, stepUp: StepUp | null) => {
    await noteOrder(d);
    return hangang().clear({
      flowId: `f2-flow-${d.paymentRequestId}`,
      draft: d,
      authority: mandate(),
      stepUp,
      maxPerPaymentUsd6: 1_000_000n,
      onStep: () => undefined,
    });
  };
  /** The Travel Rule request delivered straight to the beneficiary, as if the originator's own check were bypassed. */
  const toBeneficiary = async (d: Draft, stepUp: StepUp | null) => {
    await noteOrder(d);
    const h = hangang() as unknown as Internals;
    const part = originatorPart({
      principal: PRINCIPALS.MIRAE,
      institution: INSTITUTIONS["HANGANG-KR"],
      agentAddress: d.originatorAgent,
      authority: mandate(),
      stepUp,
      amountUsd6: BigInt(d.amountUsd6),
      asset: d.asset,
      settlementChainId: d.settlementChainId,
      purpose: d.purpose,
    });
    const originatorEnvelope = sealJson(part, d.recordId, await h.recipients("HARBOUR-HK"));
    const r = await h.sendTr("HARBOUR-HK", "request", { draft: d, originatorEnvelope });
    const payload = r.metadata["travelpass.tr.payload"] as { reasonCode?: string };
    return { phase: r.metadata["travelpass.tr.phase"], reasonCode: payload?.reasonCode };
  };
  const refusedBy = (c: Awaited<ReturnType<typeof clear>>) => (c.ok ? "cleared" : `${c.by}:${c.reasonCode}`);

  it("accepts the principal-signed step-up at the beneficiary and clears it at the originator", async () => {
    const d = draftFor();
    expect(await toBeneficiary(d, await stepUpFor(d))).toMatchObject({ phase: "response" });
    const d2 = draftFor();
    const s2 = await stepUpFor(d2);
    const c = await clear(d2, s2);
    expect(c.ok, refusedBy(c)).toBe(true);
    if (c.ok) expect(c.attestation.authorityHash).toBe(authorityHash(mandate(), s2));
  });

  it("refuses a coordinator-fabricated step-up (unsigned or not signed by the principal) at both institutions", async () => {
    const d = draftFor();
    const { principalApproval: _p, ...unsigned } = await stepUpFor(d);
    const forged = await stepUpFor(d, {}, sb.rt.accounts.attacker);
    expect(refusedBy(await clear(d, unsigned))).toBe("HANGANG-KR:AUTHORITY_INVALID");
    expect(refusedBy(await clear(draftFor(), forged))).toBe("HANGANG-KR:AUTHORITY_INVALID");
    expect((await toBeneficiary(draftFor(), unsigned)).reasonCode).toBe("AUTHORITY_INVALID");
    const d2 = draftFor();
    expect((await toBeneficiary(d2, await stepUpFor(d2, {}, sb.rt.accounts.attacker))).reasonCode).toBe(
      "AUTHORITY_INVALID",
    );
    // Above the limit with no step-up at all, the beneficiary refuses the mandate.
    expect((await toBeneficiary(draftFor(), null)).reasonCode).toBe("MANDATE_EXCEEDED");
  });

  it("refuses an expired step-up and one signed for a different payee, amount, token, chain or record", async () => {
    const past = String(Math.floor(Date.now() / 1000) - 1);
    const other = sb.rt.address("attacker");
    const variants: [string, (d: Draft) => Promise<StepUp>, string][] = [
      ["expired", (d) => stepUpFor(d, { expiresAt: past }), "AUTHORITY_INVALID"],
      ["payee", (d) => stepUpFor(d, { payee: other }), "AUTHORITY_INVALID"],
      ["amount", (d) => stepUpFor(d, { amountUsd6: "1500000" }), "MANDATE_EXCEEDED"],
      ["token", (d) => stepUpFor(d, { token: other }), "AUTHORITY_INVALID"],
      ["chain", (d) => stepUpFor(d, { settlementChainId: 1 }), "AUTHORITY_INVALID"],
      ["record", (d) => stepUpFor(d, { recordId: recordIdFor("another record") }), "AUTHORITY_INVALID"],
    ];
    for (const [name, make, code] of variants) {
      const d = draftFor();
      expect(refusedBy(await clear(d, await make(d))), name).toBe(`HANGANG-KR:${code}`);
      const b = draftFor();
      expect((await toBeneficiary(b, await make(b))).reasonCode, name).toBe(code);
    }
    // Modified scope after signing: widening the recorded amount breaks the binding to the signed limit.
    const d = draftFor();
    const widened = await stepUpFor(d);
    widened.amountUsd = "9.00";
    expect(refusedBy(await clear(d, widened))).toBe("HANGANG-KR:AUTHORITY_INVALID");
  });

  it("refuses a reused step-up nonce at the originator and at the beneficiary (persisted per institution)", async () => {
    const nonce = keccak256(stringToBytes(`f2-shared-nonce-${Date.now()}`));
    const first = draftFor();
    expect(await toBeneficiary(first, await stepUpFor(first, { nonce }))).toMatchObject({ phase: "response" });
    const second = draftFor();
    expect((await toBeneficiary(second, await stepUpFor(second, { nonce }))).reasonCode).toBe("AUTHORITY_INVALID");
    expect(sb.rt.store.getKv(`step-up-nonce:HARBOUR-HK:${nonce.toLowerCase()}`)).toMatchObject({
      recordId: first.recordId,
    });
    const nonce2 = keccak256(stringToBytes(`f2-shared-nonce-2-${Date.now()}`));
    const a = draftFor();
    const cleared = await clear(a, await stepUpFor(a, { nonce: nonce2 }));
    expect(cleared.ok, refusedBy(cleared)).toBe(true);
    const b = draftFor();
    expect(refusedBy(await clear(b, await stepUpFor(b, { nonce: nonce2 })))).toBe("HANGANG-KR:AUTHORITY_INVALID");
  });
});

describe("F8: a refusal is attributed to an institution only as its own signed, evidence-derived decision", () => {
  const hangang = () => sb.services.nodes["HANGANG-KR"] as ComplianceNode;
  const harbour = () => sb.services.nodes["HARBOUR-HK"] as ComplianceNode;
  const parties = (flowId: string) => ({
    recordId: recordIdFor(flowId),
    originatorAgent: sb.rt.address("agentProcurement"),
    beneficiaryAgent: sb.rt.address(AGENTS.kowloon.keyRole),
  });
  const noPayment = (id: string) => {
    const tools = sb.rt.store.hspCalls(id).map((c) => c.tool);
    expect(tools).not.toContain("finalize_payment");
    expect(tools).not.toContain("submit_payment");
    expect(sb.rt.store.events(id).some((e) => e.state === "SIGNED")).toBe(false);
  };

  it("refuses a fabricated coordinator refusal: unrelated flow, no flow evidence, wrong institution, foreign record", async () => {
    const fresh = `f8-fabricated-${Date.now()}`;
    // No vendor-signed order exists for this flow: the institution has no evidence of it.
    await expect(
      hangang().anchorRefusal(fresh, parties(fresh), "PAYEE_MISMATCH", { paymentRequestId: `tp-pr-${fresh}` }),
    ).rejects.toThrow(/no vendor-signed order/);
    await expect(hangang().anchorRefusal(fresh, parties(fresh), "PAYEE_MISMATCH")).rejects.toThrow(/payment request/);
    // The beneficiary institution cannot refuse for the originator's customer.
    await expect(
      harbour().anchorRefusal(fresh, parties(fresh), "PAYEE_MISMATCH", { paymentRequestId: `tp-pr-${fresh}` }),
    ).rejects.toThrow(/own paying customer/);
    // A record id not derived from the flow.
    await expect(
      hangang().anchorRefusal(fresh, { ...parties(fresh), recordId: recordIdFor("other") }, "PAYEE_MISMATCH", {
        paymentRequestId: `tp-pr-${fresh}`,
      }),
    ).rejects.toThrow(/not derived/);
    expect((await sb.rt.ledger.ledger.getRecord(recordIdFor(fresh))).status).toBe("None");
  });

  it("an altered reason is refused by the institution and recorded as a coordinator cancellation, never anchored", async () => {
    const node = hangang();
    const original = node.anchorRefusal.bind(node);
    const spy = vi
      .spyOn(node, "anchorRefusal")
      .mockImplementation((flowId, d, _code, claim) => original(flowId, d, "DENYLIST_BENEFICIARY", claim));
    try {
      const f = await run("S3");
      expect(f.state).toBe("REFUSED");
      expect(f.reason).toBe("PAYEE_MISMATCH");
      expect((await sb.rt.ledger.ledger.getRecord(f.data.recordId)).status).toBe("None");
      const p = await provenance(f.id);
      expect(p.provenance.kind).toBe("coordinator-cancellation");
      expect(JSON.stringify(p.provenance)).toContain("gives PAYEE_MISMATCH");
      expect(p.verification.ok).toBe(true);
      const last = sb.rt.store.events(f.id).at(-1);
      expect(last?.actor).toBe("coordinator");
      expect(last?.title.en).toContain("Cancelled by the coordinator");
      noPayment(f.id);
    } finally {
      spy.mockRestore();
    }
  });

  it("evidence cannot be replayed against another flow; a refused record cannot be rewritten", async () => {
    const f = await run("S3");
    expect(f.state).toBe("REFUSED");
    noPayment(f.id);
    const order = f.data.order?.paymentRequestId as string;
    const other = `f8-replay-${Date.now()}`;
    await expect(
      hangang().anchorRefusal(other, parties(other), "PAYEE_MISMATCH", { paymentRequestId: order }),
    ).rejects.toThrow(/not this flow/);
    await expect(
      hangang().anchorRefusal(f.id, parties(f.id), "PAYEE_MISMATCH", { paymentRequestId: order }),
    ).rejects.toThrow(/unused record/);
    await expect(hangang().voidRecord(f.id, f.data.recordId, "USER_DECLINED")).rejects.toThrow();
    expect((await sb.rt.ledger.ledger.getRecord(f.data.recordId)).status).toBe("Refused");
  });

  it("an HSP-only observation (amount) is a coordinator cancellation: not institution-attributed, not anchored", async () => {
    const getOrder = sb.rt.hsp.getOrder.bind(sb.rt.hsp);
    const spy = vi
      .spyOn(sb.rt.hsp, "getOrder")
      .mockImplementation(async (id) => ({ ...(await getOrder(id)), totalUsd: "0.49" }));
    try {
      const f = await run("S1");
      expect(f.state).toBe("REFUSED");
      expect(f.reason).toBe("AMOUNT_MISMATCH");
      expect((await sb.rt.ledger.ledger.getRecord(f.data.recordId)).status).toBe("None");
      const p = await provenance(f.id);
      expect(p.provenance).toMatchObject({ kind: "coordinator-cancellation", institutionAttributed: false });
      expect(sb.rt.store.events(f.id).at(-1)?.actor).toBe("coordinator");
      noPayment(f.id);
    } finally {
      spy.mockRestore();
    }
  });

  it("a regulator hold is recorded as a regulator intervention enforced by the institution", async () => {
    const kowloon = sb.rt.address(AGENTS.kowloon.keyRole);
    const regulator = sb.rt.ledger.wallets.regulator as Parameters<typeof sb.rt.ledger.registry.setAgentStatus>[0];
    await sb.rt.ledger.registry.setAgentStatus(regulator, kowloon, "Frozen", "SANCTIONS_REVIEW");
    try {
      const f = await run("S1");
      expect(f.reason).toBe("AGENT_FROZEN");
      const p = await provenance(f.id);
      expect(p.provenance).toMatchObject({ kind: "regulator-intervention", institution: "HANGANG-KR" });
      expect(p.provenance.decision).toMatchObject({ basis: "regulator:hold" });
      expect(p.verification.ok, JSON.stringify(p.verification.checks)).toBe(true);
      expect(sb.rt.store.events(f.id).at(-1)?.actor).toBe("regulator");
      noPayment(f.id);
    } finally {
      await sb.rt.ledger.registry.setAgentStatus(regulator, kowloon, "Active", "");
    }
  });
});
