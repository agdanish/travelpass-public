import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { A2AClient } from "@travelpass/a2a";
import { canonicalHash, recordIdFor, recoverPaymentConsentSigner } from "@travelpass/core";
import type { FlowData } from "@travelpass/node";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";
import { rotateInstitutionOperatorToken } from "../../scripts/lib/rotate";
import { vendorOrderDigest } from "../../services/node/src/institution";
import { loadInstitutionOperator } from "../../services/node/src/institution-operator";
import { toJson } from "../../services/node/src/store";
import type { InstitutionId } from "../../services/node/src/world";

let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await sb?.stop();
  sb = undefined;
});
async function run(scenario: "S1" | "S2" | "S3" = "S1") {
  if (!sb) throw new Error("missing isolated fixture");
  const { flowId } = sb.services.runner.start(scenario);
  await sb.services.runner.done(flowId);
  return sb.rt.store.getFlow(flowId) as NonNullable<ReturnType<typeof sb.rt.store.getFlow>> & { data: FlowData };
}

describe("separate institution processes and transaction consent", () => {
  it("isolates credentials and separately signs the exact same HSP preparation", async () => {
    sb = await startIsolatedSandbox();
    const health = await Promise.all(
      Object.values(sb.endpoints).map(
        async (url) =>
          (await (await fetch(`${new URL(url).origin}/health`)).json()) as {
            pid: number;
            signer: string;
            loadedSecretNames: string[];
          },
      ),
    );
    expect(new Set([process.pid, ...health.map((h) => h.pid)]).size).toBe(3);
    expect(health[0].signer).not.toBe(health[1].signer);
    for (const h of health)
      expect(h.loadedSecretNames).toEqual([
        "COORDINATOR_TOKEN",
        "ENCRYPTION_KEY",
        "LEDGER_RPC_URL",
        "OPERATOR_TOKEN",
        "POLICY_BASE64",
        "SETTLEMENT_RPC_URL",
        "SIGNING_KEY",
      ]);
    const kr = parseEnv(readFileSync(join(sb.dirs["HANGANG-KR"], ".env.local"), "utf8"));
    const hk = parseEnv(readFileSync(join(sb.dirs["HARBOUR-HK"], ".env.local"), "utf8"));
    const vendor = parseEnv(readFileSync(join(sb.vendorDir, ".env.local"), "utf8"));
    const coordinator = readFileSync(join(sb.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), "utf8");
    const descriptor = readFileSync(sb.descriptorFile, "utf8");
    for (const secret of [
      kr.SIGNING_KEY,
      kr.ENCRYPTION_KEY,
      hk.SIGNING_KEY,
      hk.ENCRYPTION_KEY,
      kr.OPERATOR_TOKEN,
      hk.OPERATOR_TOKEN,
      vendor.AGENT_KOWLOON_PK,
      vendor.AGENT_SHADOW_PK,
      vendor.AGENT_BUSAN_PK,
      vendor.OPERATOR_TOKEN,
    ]) {
      expect(secret).toBeTruthy();
      expect(coordinator).not.toContain(secret);
      expect(descriptor).not.toContain(secret);
    }
    expect(kr.SIGNING_KEY).not.toBe(hk.SIGNING_KEY);
    expect(kr.ENCRYPTION_KEY).not.toBe(hk.ENCRYPTION_KEY);
    expect(kr.COORDINATOR_TOKEN).not.toBe(hk.COORDINATOR_TOKEN);
    expect(coordinator).not.toContain("OPERATOR_TOKEN");
    expect(kr.OPERATOR_TOKEN).not.toBe(kr.COORDINATOR_TOKEN);
    expect(kr.OPERATOR_TOKEN).not.toBe(hk.OPERATOR_TOKEN);
    expect(readFileSync(join(sb.dirs["HANGANG-KR"], ".env.local"), "utf8")).not.toContain(hk.SIGNING_KEY);
    expect(readFileSync(join(sb.dirs["HARBOUR-HK"], ".env.local"), "utf8")).not.toContain(kr.SIGNING_KEY);
    expect("instHangang" in sb.rt.keys.evm).toBe(false);
    expect("instHarbour" in sb.rt.accounts).toBe(false);
    expect("HANGANG" in sb.rt.keys.x25519).toBe(false);
    for (const role of ["agentKowloon", "agentShadow", "agentBusan"] as const) {
      expect(role in sb.rt.keys.evm).toBe(false);
      expect(sb.rt.accounts[role]).toBeUndefined();
    }
    expect(coordinator).not.toMatch(/AGENT_(KOWLOON|SHADOW|BUSAN)_PK/);
    const f = await run();
    expect(f.state, f.data.error).toBe("DONE");
    const consents = f.data.authorization?.consents;
    expect(consents).toHaveLength(2);
    if (!consents) throw new Error("missing exact-payment consent");
    expect(new Set(consents.map((c) => c.preparationHash)).size).toBe(1);
    expect(new Set(consents.map((c) => c.policyHash)).size).toBe(2);
    const recovered = await Promise.all(
      consents.map((c) =>
        recoverPaymentConsentSigner(c, sb!.rt.ledger.chainId, sb!.rt.ledger.deployment.ledger as `0x${string}`),
      ),
    );
    expect(new Set(recovered.map((s) => s.toLowerCase()))).toEqual(new Set(health.map((h) => h.signer.toLowerCase())));
  }, 180_000);

  it("the receiving institution can independently refuse under its own configured policy", async () => {
    sb = await startIsolatedSandbox({ maxPaymentUsd: "0.40" });
    const f = await run();
    expect(f.state, f.data.error).toBe("VOIDED");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("finalize_payment");
    // F8: the veto is HARBOUR's own signed decision, produced in its process; the void is not HANGANG's refusal.
    const p = (await (await fetch(`${sb.baseUrl}/api/flows/${f.id}/provenance`)).json()) as {
      provenance: { kind: string; institution: string; veto: boolean; decision: Record<string, unknown> };
      verification: { ok: boolean };
    };
    expect(p.provenance).toMatchObject({ kind: "institutional-refusal", institution: "HARBOUR-HK", veto: true });
    expect(p.provenance.decision).toMatchObject({ reasonCode: "POLICY_AMOUNT_EXCEEDED", basis: "policy" });
    expect(p.verification.ok).toBe(true);
    expect(sb.rt.store.events(f.id).at(-1)?.actor).toBe("HARBOUR-HK");
  }, 180_000);

  it("a mutated institutional approval cannot authorize wallet signing", async () => {
    sb = await startIsolatedSandbox();
    const node = sb.services.nodes["HARBOUR-HK"];
    const original = node.consentPayment.bind(node);
    vi.spyOn(node, "consentPayment").mockImplementation(async (...args) => ({
      ...(await original(...args)),
      preparationHash: canonicalHash("mutated preparation"),
    }));
    const f = await run();
    expect(f.state, f.data.error).toBe("VOIDED");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
  }, 180_000);

  it("a coordinator cannot make the institution anchor a forged settlement receipt or amount", async () => {
    sb = await startIsolatedSandbox();
    const node = sb.services.nodes["HANGANG-KR"];
    const settle = node.settle.bind(node);
    let checked = false;
    vi.spyOn(node, "settle").mockImplementation(async (flowId, recordId, hash, amount, approvals, countersign) => {
      await expect(settle(flowId, recordId, hash, amount + 1n, approvals, countersign)).rejects.toThrow();
      await expect(
        settle(flowId, recordId, `0x${"11".repeat(32)}` as Hex, amount, approvals, countersign),
      ).rejects.toThrow();
      // A countersignature for a different approvals hash is refused by the ledger itself.
      await expect(
        settle(flowId, recordId, hash, amount, `0x${"22".repeat(32)}` as Hex, countersign),
      ).rejects.toThrow();
      checked = true;
      return settle(flowId, recordId, hash, amount, approvals, countersign);
    });
    const f = await run();
    expect(checked).toBe(true);
    expect(f.state, f.data.error).toBe("DONE");
  }, 180_000);

  it("unavailable counterparty prevents controlled signing", async () => {
    sb = await startIsolatedSandbox();
    await sb.stopInstitution("HARBOUR-HK");
    const f = await run();
    expect(f.state).toBe("FAILED");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("submit_payment");
  }, 180_000);

  it("unauthenticated peers and coordinators cannot issue institutional commands", async () => {
    sb = await startIsolatedSandbox();
    const endpoint = sb.endpoints["HARBOUR-HK"];
    const response = await fetch(`${new URL(endpoint).origin}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "sessionFor", args: [canonicalHash("record")] }),
    });
    expect(response.status).toBe(401);
    const reply = await new A2AClient({ retries: 0 }).send(endpoint, {
      metadata: {
        "travelpass.tr.phase": "abort",
        "travelpass.tr.payload": { recordId: canonicalHash("record"), reasonCode: "FORGED" },
      },
    });
    expect(reply.state).toBe("failed");
  }, 180_000);

  it("refuses a modified public policy when the worker's locally provisioned policy differs", async () => {
    sb = await startIsolatedSandbox();
    const modified = structuredClone(sb.descriptor);
    const policy = modified.institutions["HARBOUR-HK"].policy;
    if (Array.isArray(policy)) throw new Error("expected a single policy in this sandbox");
    policy.maxPaymentUsd = "9999.00";
    const descriptor = join(sb.dirs["HARBOUR-HK"], "modified-world.json");
    writeFileSync(descriptor, JSON.stringify(modified));
    const env = Object.fromEntries(
      ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE"].flatMap(
        (key) => (process.env[key] ? [[key, process.env[key]]] : []),
      ),
    );
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/institution-serve.ts",
        "--institution",
        "HARBOUR-HK",
        "--descriptor",
        descriptor,
        "--secrets",
        join(sb.dirs["HARBOUR-HK"], ".env.local"),
        "--store",
        join(sb.dirs["HARBOUR-HK"], "test.db"),
      ],
      { env, timeout: 20_000, encoding: "utf8", windowsHide: true },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Institution startup refused");
  }, 180_000);
});

describe("authority separation: the coordinator credential is not institution administration (F3)", () => {
  /** A compromised coordinator: its REAL per-institution command token, read from its own profile. */
  function coordinatorTokens() {
    if (!sb) throw new Error("missing isolated fixture");
    const env = parseEnv(readFileSync(join(sb.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), "utf8"));
    return {
      "HANGANG-KR": env.HANGANG_COORDINATOR_TOKEN as string,
      "HARBOUR-HK": env.HARBOUR_COORDINATOR_TOKEN as string,
    } as Record<InstitutionId, string>;
  }
  async function command(id: InstitutionId, path: string, token: string, method: string, args: unknown[]) {
    if (!sb) throw new Error("missing isolated fixture");
    const r = await fetch(`${new URL(sb.endpoints[id]).origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: toJson({ method, args }),
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  }

  it("cannot unfreeze, rotate, change policy, void/refuse a settled record, squat ids or inject orders; the operator can", async () => {
    sb = await startIsolatedSandbox();
    const tokens = coordinatorTokens();
    const registry = sb.rt.ledger.registry;
    const kowloon = sb.rt.address("agentKowloon");
    const hk = sb.operators["HARBOUR-HK"];
    const healthOf = async (id: InstitutionId) =>
      (await (await fetch(`${new URL(sb!.endpoints[id]).origin}/health`)).json()) as {
        policy: unknown;
        signer: string;
        administration: string;
      };
    const before = await healthOf("HARBOUR-HK");
    expect(before.administration).toContain("operator credential");

    // S4 in the isolated topology: the institution operator freezes its own customer.
    await hk.setAgentStatus(kowloon, "Frozen", "SUSPICIOUS_ACTIVITY");
    expect(await registry.isAgentActive(kowloon)).toBe(false);
    // The coordinator cannot unfreeze it: not via orchestration, not via the admin route, not via its client.
    for (const path of ["/commands", "/admin/commands"])
      expect(
        (await command("HARBOUR-HK", path, tokens["HARBOUR-HK"], "setAgentStatus", [kowloon, "Active", ""])).status,
      ).toBe(403);
    await expect(sb.services.nodes["HARBOUR-HK"].setAgentStatus(kowloon, "Active", "")).rejects.toThrow(
      /administrative/,
    );
    expect(await registry.isAgentActive(kowloon)).toBe(false);
    // Nor rotate identity/keys or change policy: there is no such coordinator command, and orchestration refuses it.
    for (const method of ["setPolicy", "updateInstitution", "rotateSigningKey", "setEncryptionKey"])
      for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const)
        expect((await command(id, "/commands", tokens[id], method, [])).status).toBe(403);
    const after = await healthOf("HARBOUR-HK");
    expect(canonicalHash(after.policy)).toBe(canonicalHash(before.policy));
    expect((await registry.getInstitution("HARBOUR-HK"))?.signer.toLowerCase()).toBe(before.signer.toLowerCase());

    const refused = await run("S1");
    expect(refused.state).toBe("REFUSED");
    expect(refused.reason).toBe("AGENT_FROZEN");
    expect((await sb.rt.ledger.ledger.getRecord(refused.data.recordId)).reasonCode).toBe("AGENT_FROZEN");
    await hk.setAgentStatus(kowloon, "Active", "");
    const f = await run("S1");
    expect(f.state, f.data.error).toBe("DONE");
    const record = await sb.rt.ledger.ledger.getRecord(f.data.recordId);
    expect(record.status).toBe("Settled");

    // A settled record can be neither voided nor refused with the coordinator credential.
    const parties = {
      recordId: f.data.recordId,
      originatorAgent: record.originatorAgent,
      beneficiaryAgent: record.beneficiaryAgent,
    };
    const voided = await command("HANGANG-KR", "/commands", tokens["HANGANG-KR"], "voidRecord", [
      f.id,
      f.data.recordId,
      "USER_DECLINED",
    ]);
    expect(voided.status).toBe(409);
    for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const)
      expect(
        (await command(id, "/commands", tokens[id], "anchorRefusal", [f.id, parties, "PAYEE_MISMATCH"])).status,
      ).toBe(409);
    expect((await sb.rt.ledger.ledger.getRecord(f.data.recordId)).status).toBe("Settled");

    // Record-id squatting: a foreign id, and an unverifiable registry premise, are refused.
    const procurement = sb.rt.address("agentProcurement");
    const squat = {
      recordId: canonicalHash("someone else's record"),
      originatorAgent: procurement,
      beneficiaryAgent: kowloon,
    };
    const foreign = await command("HANGANG-KR", "/commands", tokens["HANGANG-KR"], "anchorRefusal", [
      "squat",
      squat,
      "PAYEE_MISMATCH",
    ]);
    expect(foreign.status).toBe(409);
    const derived = { ...squat, recordId: recordIdFor("squat-flow") };
    const unverifiable = await command("HANGANG-KR", "/commands", tokens["HANGANG-KR"], "anchorRefusal", [
      "squat-flow",
      derived,
      "AGENT_FROZEN",
    ]);
    expect(unverifiable.status).toBe(409);
    expect((await sb.rt.ledger.ledger.getRecord(derived.recordId)).status).toBe("None");
    // The operator's administrative refusal is accepted.
    const operatorRefusal = { ...squat, recordId: recordIdFor("operator-refusal") };
    await sb.operators["HANGANG-KR"].anchorRefusal("operator-refusal", operatorRefusal, "SUSPICIOUS_ACTIVITY");
    expect((await sb.rt.ledger.ledger.getRecord(operatorRefusal.recordId)).status).toBe("Refused");

    // Order injection: unsigned, wrongly signed, and a vendor-signed rewrite of an existing order are all refused.
    const scope = { chainId: sb.rt.ledger.chainId, registry: sb.rt.ledger.deployment.registry };
    const now = Math.floor(Date.now() / 1000);
    const injected = {
      v: 2 as const,
      vendor: "kowloon",
      vendorAgent: kowloon as Address,
      institution: "HARBOUR-HK" as const,
      sku: "ev-battery-q4-2026",
      label: "injected",
      usd: "0.50",
      usd6: "500000",
      payTo: sb.rt.address("attacker"),
      paymentRequestId: "tp-pr-injected",
      payerFlowId: "injected",
      deliveryContentHash: canonicalHash("injected"),
      orderId: canonicalHash("injected-order"),
      issuedAt: String(now),
      expiresAt: String(now + 600),
    };
    const stranger = privateKeyToAccount(generatePrivateKey());
    const strangerSig = await stranger.signMessage({ message: { raw: vendorOrderDigest(scope, injected) } });
    for (const sig of ["0x", strangerSig])
      expect(
        (await command("HARBOUR-HK", "/commands", tokens["HARBOUR-HK"], "noteOrder", ["tp-pr-injected", injected, sig]))
          .status,
      ).toBe(409);
    // Even a genuine vendor key cannot rewrite an existing order (F3) or redirect its payee (F7).
    const existing = f.data.order?.paymentRequestId as string;
    const rewrite = { ...injected, payTo: kowloon as Address, paymentRequestId: existing };
    const vendorKey = parseEnv(readFileSync(join(sb.vendorDir, ".env.local"), "utf8")).AGENT_KOWLOON_PK as Hex;
    const vendorSig = await privateKeyToAccount(vendorKey).signMessage({
      message: { raw: vendorOrderDigest(scope, rewrite) },
    });
    expect(
      (await command("HARBOUR-HK", "/commands", tokens["HARBOUR-HK"], "noteOrder", [existing, rewrite, vendorSig]))
        .status,
    ).toBe(409);
    // The operator may enter an order note through the administrative route.
    await hk.noteOrder("tp-pr-operator", {
      vendor: "kowloon",
      payTo: kowloon as Address,
      usd: "0.50",
      hspFlowId: "op",
    });
    // The operator credential is not an orchestration credential either.
    const hkProfile = join(sb.dirs["HARBOUR-HK"], ".env.local");
    const operatorToken = parseEnv(readFileSync(hkProfile, "utf8")).OPERATOR_TOKEN as string;
    expect((await command("HARBOUR-HK", "/commands", operatorToken, "sessionFor", [f.data.recordId])).status).toBe(401);

    // Migration: a profile written before authority separation still starts, with administration disabled ...
    const legacy = Object.entries(parseEnv(readFileSync(hkProfile, "utf8")))
      .filter(([name]) => name !== "OPERATOR_TOKEN")
      .map(([name, value]) => `${name}=${JSON.stringify(value)}\n`)
      .join("");
    writeFileSync(hkProfile, legacy);
    chmodSync(hkProfile, 0o600);
    expect(() =>
      loadInstitutionOperator({ institution: "HARBOUR-HK", secrets: hkProfile, descriptor: sb!.descriptorFile }),
    ).toThrow(/no OPERATOR_TOKEN/);
    await sb.restartInstitution("HARBOUR-HK");
    expect((await healthOf("HARBOUR-HK")).administration).toContain("disabled");
    const freeze = [kowloon, "Frozen", "SUSPICIOUS_ACTIVITY"];
    const disabled = await command("HARBOUR-HK", "/admin/commands", operatorToken, "setAgentStatus", freeze);
    expect(disabled.status).toBe(403);
    expect(String(disabled.body.error)).toContain("OPERATOR_TOKEN");
    expect(
      (await command("HARBOUR-HK", "/admin/commands", tokens["HARBOUR-HK"], "setAgentStatus", freeze)).status,
    ).toBe(403);
    // ... and ops:rotate provisions a fresh operator credential in the institution's own profile only.
    expect(rotateInstitutionOperatorToken({ worker: hkProfile }).added).toBe(true);
    await sb.restartInstitution("HARBOUR-HK");
    const migrated = loadInstitutionOperator({
      institution: "HARBOUR-HK",
      secrets: hkProfile,
      descriptor: sb.descriptorFile,
    });
    await migrated.client.setAgentStatus(kowloon, "Frozen", "SUSPICIOUS_ACTIVITY");
    expect(await registry.isAgentActive(kowloon)).toBe(false);
    await migrated.client.setAgentStatus(kowloon, "Active", "");
    expect(await registry.isAgentActive(kowloon)).toBe(true);
  }, 240_000);

  it("cannot void or refuse a paid-but-unanchored record through orchestration", async () => {
    sb = await startIsolatedSandbox();
    const kr = sb.services.nodes["HANGANG-KR"];
    const hkNode = sb.services.nodes["HARBOUR-HK"];
    const settle = kr.settle.bind(kr);
    let checked = false;
    vi.spyOn(kr, "settle").mockImplementation(async (flowId, recordId, ...rest) => {
      const record = await sb!.rt.ledger.ledger.getRecord(recordId);
      expect(record.status).toBe("Cleared");
      const parties = { recordId, originatorAgent: record.originatorAgent, beneficiaryAgent: record.beneficiaryAgent };
      // The payment has executed on the settlement chain; the coordinator now tries to destroy the record.
      await expect(kr.voidRecord(flowId, recordId, "USER_DECLINED")).rejects.toThrow(/HTTP 409/);
      await expect(kr.anchorRefusal(flowId, parties, "TRAVEL_RULE_INVALID")).rejects.toThrow(/HTTP 409/);
      await expect(hkNode.anchorRefusal(flowId, parties, "TRAVEL_RULE_INVALID")).rejects.toThrow(/HTTP 409/);
      expect((await sb!.rt.ledger.ledger.getRecord(recordId)).status).toBe("Cleared");
      checked = true;
      return settle(flowId, recordId, ...rest);
    });
    const f = await run();
    expect(checked).toBe(true);
    expect(f.state, f.data.error).toBe("DONE");
  }, 180_000);

  it("S2 and S3 refusals are still anchored through the institution's validated decision path", async () => {
    sb = await startIsolatedSandbox();
    const s2 = await run("S2");
    expect(s2.state).toBe("REFUSED");
    expect(s2.reason).toBe("DENYLIST_BENEFICIARY");
    expect(await sb.rt.ledger.ledger.getRecord(s2.data.recordId)).toMatchObject({
      status: "Refused",
      reasonCode: "DENYLIST_BENEFICIARY",
      closedBy: "HANGANG-KR",
    });
    const s3 = await run("S3");
    expect(s3.state).toBe("REFUSED");
    expect(s3.reason).toBe("PAYEE_MISMATCH");
    expect((await sb.rt.ledger.ledger.getRecord(s3.data.recordId)).status).toBe("Refused");
    expect(sb.rt.store.hspCalls(s3.id).map((c) => c.tool)).not.toContain("prepare_payment");

    // F8: both decisions were made and signed inside the HANGANG process (PAYEE_MISMATCH re-derived from the
    // vendor-signed order HANGANG fetched from HARBOUR over authenticated A2A), and the ledger commits to them.
    const krSigner = (await sb.rt.ledger.registry.getInstitution("HANGANG-KR"))?.signer.toLowerCase();
    for (const [f, kind, basis] of [
      [s2, "regulator-intervention", "regulator:deny-list"],
      [s3, "institutional-refusal", "vendor-signed-order"],
    ] as const) {
      const p = (await (await fetch(`${sb.baseUrl}/api/flows/${f.id}/provenance`)).json()) as {
        provenance: { kind: string; decision: { basis: string; responsibleSigner: string; flowId: string } };
        verification: { ok: boolean; checks: unknown[] };
      };
      expect(p.provenance.kind).toBe(kind);
      expect(p.provenance.decision.basis).toBe(basis);
      expect(p.provenance.decision.flowId).toBe(f.id);
      expect(p.provenance.decision.responsibleSigner.toLowerCase()).toBe(krSigner);
      expect(p.verification.ok, JSON.stringify(p.verification.checks)).toBe(true);
    }

    // The compromised coordinator, with its REAL token, cannot anchor an institution-unverifiable refusal for a fresh
    // unpaid flow of its own (the F3 residual), nor replay S3's evidence onto another flow.
    const tokens = coordinatorTokens();
    const fresh = `f8-fresh-${Date.now()}`;
    const parties = {
      recordId: recordIdFor(fresh),
      originatorAgent: sb.rt.address("agentProcurement"),
      beneficiaryAgent: sb.rt.address("agentKowloon"),
    };
    for (const [code, claim] of [
      ["PAYEE_MISMATCH", { paymentRequestId: `tp-pr-${fresh}` }],
      ["AMOUNT_MISMATCH", { paymentRequestId: `tp-pr-${fresh}` }],
      ["PAYEE_MISMATCH", { paymentRequestId: s3.data.order?.paymentRequestId }],
      ["DENYLIST_BENEFICIARY", { paymentRequestId: `tp-pr-${fresh}` }],
    ] as const)
      expect(
        (await command("HANGANG-KR", "/commands", tokens["HANGANG-KR"], "anchorRefusal", [fresh, parties, code, claim]))
          .status,
      ).toBe(409);
    // Wrong institution: HARBOUR refuses to refuse for HANGANG's customer.
    expect(
      (
        await command("HARBOUR-HK", "/commands", tokens["HARBOUR-HK"], "anchorRefusal", [
          fresh,
          parties,
          "PAYEE_MISMATCH",
          { paymentRequestId: `tp-pr-${fresh}` },
        ])
      ).status,
    ).toBe(409);
    expect((await sb.rt.ledger.ledger.getRecord(parties.recordId)).status).toBe("None");
    // Unauthorized void: an unused record, a refused record, and a record voided by the wrong institution.
    for (const [id, flowId, recordId] of [
      ["HANGANG-KR", fresh, parties.recordId],
      ["HANGANG-KR", s3.id, s3.data.recordId],
      ["HARBOUR-HK", s3.id, s3.data.recordId],
      ["HANGANG-KR", fresh, s3.data.recordId],
    ] as const)
      expect(
        (await command(id, "/commands", tokens[id], "voidRecord", [flowId, recordId, "USER_DECLINED"])).status,
      ).toBe(409);
    expect((await sb.rt.ledger.ledger.getRecord(s3.data.recordId)).status).toBe("Refused");
  }, 180_000);
});
