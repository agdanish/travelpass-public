import { type ApprovalKind, signAuthority } from "@travelpass/core";
import type { FlowData } from "@travelpass/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authorityKey } from "../../services/node/src/authorization";
import { startSandbox } from "./harness";

let sb: Awaited<ReturnType<typeof startSandbox>>;
let restore: (() => Promise<unknown>) | undefined;
let originalMandate: typeof sb.rt.procurementMandate;
let originalNow: typeof sb.rt.now;
beforeAll(async () => {
  sb = await startSandbox(8612);
}, 120_000);
beforeEach(() => {
  originalMandate = sb.rt.procurementMandate;
  originalNow = sb.rt.now;
  sb.rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");
});
afterEach(async () => {
  vi.restoreAllMocks();
  sb.rt.procurementMandate = originalMandate;
  sb.rt.now = originalNow;
  await restore?.();
  restore = undefined;
});
afterAll(async () => {
  await sb?.stop();
});

async function atApproval(kind: ApprovalKind, change: () => Promise<void>) {
  const request = sb.rt.approvals.request.bind(sb.rt.approvals);
  vi.spyOn(sb.rt.approvals, "request").mockImplementation((flowId, state, actualKind, shown) =>
    request(flowId, state, actualKind, shown).then(async (approval) => {
      if (actualKind === kind) await change();
      return approval;
    }),
  );
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  return sb.rt.store.getFlow(flowId) as NonNullable<ReturnType<typeof sb.rt.store.getFlow>> & { data: FlowData };
}

describe("authorization at the controlled signing and submission boundaries", () => {
  it("a preparation for another payment request is refused before signing", async () => {
    const original = sb.rt.hsp.preparePayment.bind(sb.rt.hsp);
    vi.spyOn(sb.rt.hsp, "preparePayment").mockImplementation(async (input) => ({
      ...(await original(input)),
      paymentRequestId: "different-payment-request",
    }));
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("VOIDED");
    expect(sb.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
  });
  for (const unavailable of ["transport", "empty", "error-envelope"] as const) {
    it(`unavailable fee estimate (${unavailable}) prevents controlled signing and frees only unsigned capacity`, async () => {
      const fee = vi.spyOn(sb.rt.hsp, "estimateFee");
      if (unavailable === "transport") fee.mockRejectedValue(new Error("fee service unavailable"));
      else if (unavailable === "empty") fee.mockResolvedValue(null);
      else fee.mockResolvedValue({ error: { code: "UPSTREAM_UNAVAILABLE", message: "fee unavailable" } });
      const { flowId } = sb.services.runner.start("S1");
      await sb.services.runner.done(flowId);
      const flow = sb.rt.store.getFlow(flowId)!;
      expect(flow.state).toBe("VOIDED");
      expect(flow.reason).toBe("FEE_UNAVAILABLE");
      expect(sb.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
      expect(sb.rt.store.hspCalls(flowId).map((c) => c.tool)).not.toContain("submit_payment");
      expect(sb.rt.store.reservation(flowId)?.status).toBe("released");
    });
  }
  it("daily capacity includes the exact quoted fee, not only the nominal order price", async () => {
    sb.rt.procurementMandate = await signAuthority(sb.rt.accounts.principalMirae, {
      ...originalMandate.authority,
      dailyBudgetUsd: "0.50",
    });
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    const f = sb.rt.store.getFlow(flowId)!;
    expect(f.state).toBe("VOIDED");
    expect(sb.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
  });
  it("a lost submission response retains capacity and can be reconciled without paying twice", async () => {
    const submit = sb.rt.hsp.submitPayment.bind(sb.rt.hsp);
    const spy = vi.spyOn(sb.rt.hsp, "submitPayment").mockImplementation(async (args) => {
      await submit(args);
      throw new Error("response lost after gateway accepted payment");
    });
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("FAILED");
    expect(sb.rt.store.reservation(flowId)?.status).toBe("submitted");
    let recovered = false;
    for (let i = 0; i < 30; i++) {
      const response = await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { check: { ok: boolean }; action: string };
      if (body.check.ok) {
        recovered = true;
        expect(body.action).toContain("do not pay again");
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(recovered).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(sb.rt.store.reservation(flowId)?.status).toBe("submitted");
  });
  for (const lostResponse of [false, true]) {
    it(`diagnoses an ${lostResponse ? "uncertain" : "absent"} anchor without another payment or ledger write`, async () => {
      const institution = sb.services.nodes["HANGANG-KR"];
      const settle = institution.settle.bind(institution);
      const anchor = vi.spyOn(institution, "settle").mockImplementation(async (...args) => {
        if (lostResponse) await settle(...args);
        throw new Error(lostResponse ? "anchor response lost" : "ledger unavailable before write");
      });
      const submit = vi.spyOn(sb.rt.hsp, "submitPayment");
      const { flowId } = sb.services.runner.start("S1");
      await sb.services.runner.done(flowId);
      expect(sb.rt.store.getFlow(flowId)?.state).toBe("FAILED");
      expect(sb.rt.store.reservation(flowId)?.status).toBe("settled");
      for (let i = 0; i < 2; i++) {
        const response = await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`);
        expect(response.status).toBe(200);
        const body = (await response.json()) as {
          check: { ok: boolean };
          recovery: string;
          ledger: { status: string; recordMatches: boolean; matchingAnchor: boolean };
          action: string;
        };
        expect(body.check.ok).toBe(true);
        expect(body.recovery).toBe(lostResponse ? "anchor-confirmed" : "anchor-missing");
        expect(body.ledger).toEqual({
          status: lostResponse ? "Settled" : "Cleared",
          recordMatches: true,
          matchingAnchor: lostResponse,
        });
        expect(body.action).toContain("do not pay again");
      }
      expect(submit).toHaveBeenCalledTimes(1);
      expect(anchor).toHaveBeenCalledTimes(1);
    });
  }
  it("refuses reconciliation when the persisted exact preparation is modified", async () => {
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    const row = sb.rt.store.getFlow(flowId)!;
    const data = row.data as FlowData;
    data.publicPreparation!.tokenTotalRaw = "1";
    sb.rt.store.upsertFlow({ ...row, data });
    const response = await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`);
    expect(response.status).toBe(409);
  });
  it("flags a conflicting settled anchor instead of treating it as recovery", async () => {
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("DONE");
    const getRecord = sb.rt.ledger.ledger.getRecord.bind(sb.rt.ledger.ledger);
    vi.spyOn(sb.rt.ledger.ledger, "getRecord").mockImplementation(async (id) => ({
      ...(await getRecord(id)),
      tokenTotalRaw: 1n,
    }));
    const response = await fetch(`${sb.baseUrl}/api/flows/${flowId}/reconcile?fromBlock=0`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { recovery: string; ledger: { matchingAnchor: boolean }; action: string };
    expect(body.recovery).toBe("ledger-conflict");
    expect(body.ledger.matchingAnchor).toBe(false);
    expect(body.action).toContain("do not pay again");
  });
  it("a self-signed impostor cannot claim the configured customer's principal reference", async () => {
    sb.rt.procurementMandate = await signAuthority(sb.rt.accounts.attacker, {
      ...originalMandate.authority,
      principalSigner: sb.rt.address("attacker"),
    });
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    const f = sb.rt.store.getFlow(flowId)!;
    expect(f.state).toBe("REFUSED");
    expect(sb.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
    expect(sb.rt.store.hspCalls(flowId).map((c) => c.tool)).not.toContain("finalize_payment");
  });
  for (const stage of ["pre-sign", "pre-submit"] as const) {
    for (const who of ["payer", "payee"] as const) {
      it(`${who} frozen during ${stage} stops the next controlled action`, async () => {
        const role = who === "payer" ? "agentProcurement" : "agentKowloon";
        const node = sb.services.nodes[who === "payer" ? "HANGANG-KR" : "HARBOUR-HK"];
        const address = sb.rt.address(role);
        restore = () => node.setAgentStatus(address, "Active", "");
        const f = await atApproval(stage, async () => {
          await node.setAgentStatus(address, "Frozen", "SECURITY_TEST");
        });
        expect(f.state, f.data.error).toBe("VOIDED");
        expect(f.reason).toBe("AGENT_FROZEN");
        const tools = sb.rt.store.hspCalls(f.id).map((c) => c.tool);
        expect(tools).not.toContain(stage === "pre-sign" ? "finalize_payment" : "submit_payment");
        if (stage === "pre-sign") expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
      });
    }
  }

  it("a principal mandate that expires during approval is refused before signing", async () => {
    const start = Date.now();
    sb.rt.procurementMandate = await signAuthority(sb.rt.accounts.principalMirae, {
      ...originalMandate.authority,
      expiresAt: new Date(start + 30_000).toISOString(),
    });
    const f = await atApproval("pre-sign", async () => {
      sb.rt.now = () => new Date(start + 60_000);
    });
    expect(f.state, f.data.error).toBe("VOIDED");
    expect(f.reason).toBe("AUTHORITY_INVALID");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
  });

  it("exact prepared signing data cannot change while a human approves", async () => {
    const prepare = sb.rt.hsp.preparePayment.bind(sb.rt.hsp);
    let prepared: Awaited<ReturnType<typeof prepare>>;
    vi.spyOn(sb.rt.hsp, "preparePayment").mockImplementation(async (i) => {
      prepared = await prepare(i);
      return prepared;
    });
    const f = await atApproval("pre-sign", async () => {
      prepared.eip712.message.to = sb.rt.address("attacker");
    });
    expect(f.state, f.data.error).toBe("VOIDED");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("finalize_payment");
  });

  for (const stage of ["pre-sign", "pre-submit"] as const) {
    it(`principal authority withdrawal during ${stage} prevents the controlled action`, async () => {
      const f = await atApproval(stage, async () => {
        sb.rt.store.revokeAuthority(authorityKey(sb.rt.procurementMandate));
      });
      expect(f.state, f.data.error).toBe("VOIDED");
      expect(f.reason).toBe("AUTHORITY_INVALID");
      expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain(
        stage === "pre-sign" ? "finalize_payment" : "submit_payment",
      );
      expect(sb.rt.store.reservation(f.id)?.status).toBe(stage === "pre-sign" ? "released" : "signed");
    });

    for (const institution of ["HANGANG-KR", "HARBOUR-HK"] as const) {
      it(`${institution} suspended during ${stage} prevents the controlled action`, async () => {
        const registry = sb.rt.ledger.registry;
        const wallet = sb.rt.ledger.wallets.deployer;
        if (!wallet) throw new Error("missing sandbox deployer");
        restore = () => registry.setInstitutionStatus(wallet, institution, "Active", "");
        const f = await atApproval(stage, async () => {
          await registry.setInstitutionStatus(wallet, institution, "Suspended", "SECURITY_TEST");
        });
        expect(f.state, f.data.error).toBe("VOIDED");
        expect(f.reason).toBe("INSTITUTION_INACTIVE");
        expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain(
          stage === "pre-sign" ? "finalize_payment" : "submit_payment",
        );
      });
    }
  }

  it("a declined submission cannot free an already-signed authorization's budget", async () => {
    const request = sb.rt.approvals.request.bind(sb.rt.approvals);
    vi.spyOn(sb.rt.approvals, "request").mockImplementation((id, state, kind, shown) =>
      request(id, state, kind, shown).then((a) => (kind === "pre-submit" ? { ...a, status: "declined" } : a)),
    );
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("VOIDED");
    expect(sb.rt.store.reservation(flowId)?.status).toBe("signed");
    expect(sb.rt.store.hspCalls(flowId).map((c) => c.tool)).not.toContain("submit_payment");
  });

  it("concurrent purchases cannot oversubscribe the principal's daily budget", async () => {
    sb.rt.store.db.exec("DELETE FROM authorization_reservations;");
    sb.rt.procurementMandate = await signAuthority(sb.rt.accounts.principalMirae, {
      ...originalMandate.authority,
      dailyBudgetUsd: "0.75",
    });
    const first = sb.services.runner.start("S1").flowId;
    const second = sb.services.runner.start("S1").flowId;
    await Promise.all([sb.services.runner.done(first), sb.services.runner.done(second)]);
    expect([first, second].map((id) => sb.rt.store.getFlow(id)?.state).sort()).toEqual(["DONE", "REFUSED"]);
    expect(
      [first, second].flatMap((id) => sb.rt.store.hspCalls(id)).filter((c) => c.tool === "submit_payment"),
    ).toHaveLength(1);
    const completed = [first, second].map((id) => sb.rt.store.getFlow(id)).find((flow) => flow?.state === "DONE");
    if (!completed) throw new Error("No completed flow to reconcile against the budget");
    const debit = (completed.data as FlowData).prepared?.tokenTotalRaw;
    if (!debit) throw new Error("Completed flow lacks exact quoted debit");
    expect(BigInt(debit)).toBeGreaterThan(500_000n);
    expect(sb.rt.store.budgetUsed(sb.rt.address("agentProcurement"), sb.rt.now())).toBe(BigInt(debit));
  });

  it("a missing or invalid institutional consent prevents signing", async () => {
    const node = sb.services.nodes["HANGANG-KR"];
    const clear = node.clear.bind(node);
    vi.spyOn(node, "clear").mockImplementation(async (input) => {
      const consent = await clear(input);
      return consent.ok ? { ...consent, originatorSignature: consent.beneficiarySignature } : consent;
    });
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    expect(sb.rt.store.getFlow(flowId)?.state).toBe("VOIDED");
    expect(sb.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
  });

  it("an expired already-signed quote is never replaced or submitted", async () => {
    const prepare = sb.rt.hsp.preparePayment.bind(sb.rt.hsp);
    let expires: Date;
    const spy = vi.spyOn(sb.rt.hsp, "preparePayment").mockImplementation(async (input) => {
      const p = await prepare(input);
      expires = p.quoteExpiresAt;
      return p;
    });
    const f = await atApproval("pre-submit", async () => {
      sb.rt.now = () => new Date(expires.getTime() + 1);
    });
    expect(f.state, f.data.error).toBe("VOIDED");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(sb.rt.store.reservation(f.id)?.status).toBe("signed");
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("submit_payment");
  });

  it("an HTTP retry with the same idempotency key creates only one payment flow", async () => {
    const request = () =>
      fetch(`${sb.baseUrl}/api/flows`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "security-retry-1" },
        body: JSON.stringify({ scenario: "S1" }),
      });
    const [a, b] = await Promise.all([request(), request()]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    const first = (await a.json()) as { flowId: string };
    expect(await b.json()).toEqual(first);
    await sb.services.runner.done(first.flowId);
    expect(sb.rt.store.hspCalls(first.flowId).filter((c) => c.tool === "submit_payment")).toHaveLength(1);
    const view = (await (await fetch(`${sb.baseUrl}/api/flows/${first.flowId}`)).json()) as { hspCalls: unknown[] };
    expect(JSON.stringify(view.hspCalls)).not.toMatch(/paymentPayload|paymentMandateJson|signature|payment_payload/);
    const conflict = await fetch(`${sb.baseUrl}/api/flows`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "security-retry-1" },
      body: JSON.stringify({ scenario: "S2" }),
    });
    expect(conflict.status).toBe(409);
  });
});

describe("credential-free sandbox exposure", () => {
  it("refuses a rebinding Host header (DNS rebinding) while local names work", async () => {
    const { request } = await import("node:http");
    const statusFor = (host: string) =>
      new Promise<number>((resolve, reject) => {
        const url = new URL("/api/world", sb.baseUrl);
        const r = request(url, { headers: { host } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        r.on("error", reject);
        r.end();
      });
    expect(await statusFor("attacker.example:4000")).toBe(421);
    expect(await statusFor(new URL(sb.baseUrl).host)).toBe(200);
    expect(await statusFor("localhost")).toBe(200);
  });
});
