import { signPaymentConsent } from "@travelpass/core";
import type { FlowData } from "@travelpass/node";
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";
import { authorityKey } from "../../services/node/src/authorization";

let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await sb?.stop();
  sb = undefined;
});

describe("paired mock HSP preparation with adversarial changes", () => {
  for (const attack of ["recipient", "amount", "network", "revocation", "clearance-expired"] as const) {
    it(`rejects ${attack} changed after approval of the original terms`, async () => {
      sb = await startIsolatedSandbox({ maxPaymentUsd: "1.00" });
      const current = sb;
      const prepare = current.rt.hsp.preparePayment.bind(current.rt.hsp);
      let original: Awaited<ReturnType<typeof prepare>> | undefined;
      vi.spyOn(current.rt.hsp, "preparePayment").mockImplementation(async (input) => {
        original = await prepare(input);
        // The default simulated quote expires before the ten-minute clearance. Extend only this
        // mock quote so the test can isolate clearance expiry while the token signature is valid.
        if (attack === "clearance-expired") original.quoteExpiresAt = new Date(Date.now() + 20 * 60_000);
        return original;
      });
      const request = current.rt.approvals.request.bind(current.rt.approvals);
      vi.spyOn(current.rt.approvals, "request").mockImplementation((flowId, state, kind, shown) =>
        request(flowId, state, kind, shown).then((approval) => {
          if (kind === "pre-sign") {
            if (!original) throw new Error("no prepared baseline");
            if (attack === "recipient") original.eip712.message.to = current.rt.address("attacker");
            if (attack === "amount") original.eip712.message.value = String(BigInt(original.tokenTotalRaw) + 1n);
            if (attack === "network") original.eip712.domain.chainId = 1;
            if (attack === "revocation") current.rt.store.revokeAuthority(authorityKey(current.rt.procurementMandate));
            if (attack === "clearance-expired") {
              const future = Date.now() + 11 * 60_000;
              current.rt.now = () => new Date(future);
            }
          }
          return approval;
        }),
      );
      const { flowId } = current.services.runner.start("S1");
      await current.services.runner.done(flowId);
      const row = current.rt.store.getFlow(flowId)!;
      const data = row.data as FlowData;
      const calls = current.rt.store.hspCalls(flowId).map((call) => call.tool);
      const events = current.rt.store.events(flowId);
      expect(data.order?.usd).toBe("0.50");
      expect(data.prepared?.tokenTotalRaw).toBe("501650");
      expect(calls).toContain("prepare_payment");
      expect(calls).toContain("estimate_fee");
      expect(events.some((e) => e.state === "AWAITING_SIGN_APPROVAL")).toBe(true);
      expect(row.state, data.error).toBe("VOIDED");
      if (attack === "clearance-expired") expect(row.reason).toBe("EXPIRED");
      expect(events.some((e) => e.state === "SIGNED")).toBe(false);
      expect(calls).not.toContain("finalize_payment");
      expect(calls).not.toContain("submit_payment");
      console.log("Adversarial comparison:", JSON.stringify({ attack, state: row.state, reason: row.reason }));
    }, 180_000);
  }
  it("rejects receiving consent signed by the wrong institution identity", async () => {
    sb = await startIsolatedSandbox({ maxPaymentUsd: "1.00" });
    const current = sb;
    const receiver = current.services.nodes["HARBOUR-HK"];
    const consent = receiver.consentPayment.bind(receiver);
    vi.spyOn(receiver, "consentPayment").mockImplementation(async (...args) => {
      const issued = await consent(...args);
      return signPaymentConsent(
        current.rt.accounts.attacker,
        issued,
        current.rt.ledger.chainId,
        current.rt.ledger.deployment.ledger as Address,
      );
    });
    const { flowId } = current.services.runner.start("S1");
    await current.services.runner.done(flowId);
    const row = current.rt.store.getFlow(flowId)!;
    const data = row.data as FlowData;
    const calls = current.rt.store.hspCalls(flowId).map((c) => c.tool);
    const events = current.rt.store.events(flowId);
    expect(data.order?.usd).toBe("0.50");
    expect(data.prepared?.tokenTotalRaw).toBe("501650");
    expect(calls).toContain("prepare_payment");
    expect(row.state, data.error).toBe("VOIDED");
    expect(row.reason).toBe("TRAVEL_RULE_INVALID");
    expect(events.some((e) => e.state === "SIGNED" || e.state === "AWAITING_SIGN_APPROVAL")).toBe(false);
    expect(calls).not.toContain("finalize_payment");
    expect(calls).not.toContain("submit_payment");
  }, 180_000);
  it("compares a successful mock payment against payment followed by an unavailable ledger anchor", async () => {
    sb = await startIsolatedSandbox({ maxPaymentUsd: "1.00" });
    const current = sb;
    const institution = current.services.nodes["HANGANG-KR"];
    const settle = institution.settle.bind(institution);
    let failAnchor = false;
    const anchor = vi.spyOn(institution, "settle").mockImplementation((...args) => {
      if (failAnchor) throw new Error("simulated audit-chain failure before anchor write");
      return settle(...args);
    });
    const submit = vi.spyOn(current.rt.hsp, "submitPayment");
    const baseline = current.services.runner.start("S1").flowId;
    await current.services.runner.done(baseline);
    const baselineRow = current.rt.store.getFlow(baseline)!;
    expect(baselineRow.state, (baselineRow.data as FlowData).error).toBe("DONE");
    failAnchor = true;
    const failure = current.services.runner.start("S1").flowId;
    await current.services.runner.done(failure);
    const failedRow = current.rt.store.getFlow(failure)!;
    const failedData = failedRow.data as FlowData;
    expect(failedData.order?.usd).toBe((baselineRow.data as FlowData).order?.usd);
    expect(failedData.prepared?.tokenTotalRaw).toBe((baselineRow.data as FlowData).prepared?.tokenTotalRaw);
    expect(failedRow.state).toBe("FAILED");
    expect(failedData.verification?.ok).toBe(true);
    expect(current.rt.store.reservation(failure)?.status).toBe("settled");
    const response = await fetch(`${current.baseUrl}/api/flows/${failure}/reconcile?fromBlock=0`);
    expect(response.status).toBe(200);
    const result = (await response.json()) as { recovery: string; check: { ok: boolean }; action: string };
    expect(result.check.ok).toBe(true);
    expect(result.recovery).toBe("anchor-missing");
    expect(result.action).toContain("do not pay again");
    expect(submit).toHaveBeenCalledTimes(2);
    expect(anchor).toHaveBeenCalledTimes(2);
    console.log("Mock anchor comparison:", JSON.stringify({ baseline: baselineRow.state, failure: result.recovery }));
  }, 180_000);
  it("rejects the receiving institution's consent replayed from an earlier exact preparation", async () => {
    sb = await startIsolatedSandbox({ maxPaymentUsd: "1.00" });
    const current = sb;
    const receiver = current.services.nodes["HARBOUR-HK"];
    const consent = receiver.consentPayment.bind(receiver);
    let historical: Awaited<ReturnType<typeof consent>> | undefined;
    let replay = false;
    vi.spyOn(receiver, "consentPayment").mockImplementation(async (...args) => {
      if (replay) {
        if (!historical) throw new Error("no historical consent");
        return historical;
      }
      historical = await consent(...args);
      return historical;
    });
    const request = current.rt.approvals.request.bind(current.rt.approvals);
    vi.spyOn(current.rt.approvals, "request").mockImplementation((flowId, state, kind, shown) => {
      const pending = request(flowId, state, kind, shown);
      if (kind === "pre-sign") {
        const approval = current.rt.store.approvals({ flowId, status: "pending" }).find((a) => a.kind === kind);
        if (!approval) throw new Error("pre-sign approval was not persisted");
        current.rt.approvals.decide(approval.id, "declined", "comparison harness: stop before signing");
      }
      return pending;
    });
    const first = current.services.runner.start("S1").flowId;
    await current.services.runner.done(first);
    expect(current.rt.store.getFlow(first)?.reason).toBe("USER_DECLINED");
    replay = true;
    const second = current.services.runner.start("S1").flowId;
    await current.services.runner.done(second);
    const row = current.rt.store.getFlow(second)!;
    const data = row.data as FlowData;
    const calls = current.rt.store.hspCalls(second).map((c) => c.tool);
    const events = current.rt.store.events(second);
    expect(data.order?.usd).toBe("0.50");
    expect(data.prepared?.tokenTotalRaw).toBe("501650");
    expect(calls).toContain("prepare_payment");
    expect(row.state, data.error).toBe("VOIDED");
    expect(events.some((e) => e.state === "SIGNED" || e.state === "AWAITING_SIGN_APPROVAL")).toBe(false);
    expect(calls).not.toContain("finalize_payment");
    expect(calls).not.toContain("submit_payment");
    console.log("Adversarial comparison:", JSON.stringify({ attack: "historical-consent-replay", reason: row.reason }));
  }, 180_000);
});

describe("controlled mock HSP preparation with and without receiving policy veto", () => {
  it("compares equivalent terms while stopping the permitted case before signing", async () => {
    const results: Array<{
      policyLimit: string;
      sku: string | undefined;
      nominalUsd: string | undefined;
      tokenTotalRaw: string | undefined;
      preparationReceived: boolean;
      feeEstimated: boolean;
      approvalReached: boolean;
      state: string;
      reason: string | null;
    }> = [];
    for (const policyLimit of ["1.00", "0.40"]) {
      sb = await startIsolatedSandbox({ maxPaymentUsd: policyLimit });
      const current = sb;
      const request = current.rt.approvals.request.bind(current.rt.approvals);
      vi.spyOn(current.rt.approvals, "request").mockImplementation((flowId, state, kind, shown) => {
        const pending = request(flowId, state, kind, shown);
        if (kind === "pre-sign") {
          const approval = current.rt.store.approvals({ flowId, status: "pending" }).find((a) => a.kind === kind);
          if (!approval) throw new Error("pre-sign approval was not persisted");
          current.rt.approvals.decide(approval.id, "declined", "comparison harness: stop before signing");
        }
        return pending;
      });
      const { flowId } = current.services.runner.start("S1");
      await current.services.runner.done(flowId);
      const row = current.rt.store.getFlow(flowId)!;
      const flow = row.data as FlowData;
      const calls = current.rt.store.hspCalls(flowId).map((call) => call.tool);
      const events = current.rt.store.events(flowId);
      results.push({
        policyLimit,
        sku: flow.selected?.sku,
        nominalUsd: flow.order?.usd,
        tokenTotalRaw: flow.prepared?.tokenTotalRaw,
        preparationReceived: calls.includes("prepare_payment"),
        feeEstimated: calls.includes("estimate_fee"),
        approvalReached: events.some((e) => e.state === "AWAITING_SIGN_APPROVAL"),
        state: row.state,
        reason: row.reason,
      });
      expect(events.some((e) => e.state === "SIGNED")).toBe(false);
      expect(calls).not.toContain("finalize_payment");
      expect(calls).not.toContain("submit_payment");
      await current.stop();
      sb = undefined;
    }
    const [permitted, veto] = results;
    expect(permitted?.sku).toBe(veto?.sku);
    expect(permitted?.sku).toBe("ev-battery-q4-2026");
    expect(permitted?.nominalUsd).toBe(veto?.nominalUsd);
    expect(permitted?.nominalUsd).toBe("0.50");
    expect(permitted?.tokenTotalRaw).toBe(veto?.tokenTotalRaw);
    expect(BigInt(permitted?.tokenTotalRaw ?? "0")).toBeGreaterThan(0n);
    expect(permitted?.preparationReceived && veto?.preparationReceived).toBe(true);
    expect(permitted?.feeEstimated && veto?.feeEstimated).toBe(true);
    expect(permitted?.approvalReached).toBe(true);
    expect(permitted?.state).toBe("VOIDED");
    expect(permitted?.reason).toBe("USER_DECLINED");
    expect(veto?.approvalReached).toBe(false);
    expect(veto?.state).toBe("VOIDED");
    expect(veto?.reason).toBe("TRAVEL_RULE_INVALID");
    console.log("Controlled comparison (mock rail; no token signatures/submissions):", JSON.stringify(results));
  }, 180_000);
});
