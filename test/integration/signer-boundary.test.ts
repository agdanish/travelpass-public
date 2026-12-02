import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { type Approval, canonicalHash, stepUpTypedData } from "@travelpass/core";
import { AGENTS, type FlowData, type OwnerApproval, type SignRequest, signOwnerApproval } from "@travelpass/node";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";
import { signTransportRequest } from "../../services/node/src/signer-transport";

/**
 * Coordinator-compromise tests for the separately provisioned payer signer (docs/security/SIGNER_BOUNDARY.md).
 * Every attack below is issued with the coordinator's real transport credential, i.e. as a fully compromised
 * coordinator would. Local anvil + mock HSP only; no live network, key or payment.
 */
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await sb?.stop();
  sb = undefined;
});

type Health = {
  pid: number;
  payer: Address;
  issuedSignatures: number;
  refusals: string[];
  loadedSecretNames: string[];
};
const health = async () => (await (await fetch(new URL("/health", sb!.signerEndpoint))).json()) as Health;
const coordinatorProfile = () =>
  parseEnv(readFileSync(join(sb!.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), "utf8"));
/** Signs with the coordinator's real transport identity, exactly as a fully compromised coordinator could. */
const directSign = async (req: unknown) => {
  const profile = coordinatorProfile();
  const body = JSON.stringify(req);
  const headers = await signTransportRequest(privateKeyToAccount(profile.PAYER_SIGNER_CLIENT_KEY as Hex), {
    audience: profile.PAYER_SIGNER_TRANSPORT_ADDRESS as Address,
    method: "POST",
    path: "/sign",
    body,
  });
  const r = await fetch(new URL("/sign", sb!.signerEndpoint), {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
  return { status: r.status, body: (await r.json()) as { status: string; code?: string; signature?: Hex } };
};
async function run(scenario: "S1" = "S1") {
  const { flowId } = sb!.services.runner.start(scenario);
  await sb!.services.runner.done(flowId);
  type Store = NonNullable<typeof sb>["rt"]["store"];
  return sb!.rt.store.getFlow(flowId) as NonNullable<ReturnType<Store["getFlow"]>> & { data: FlowData };
}
describe("separately provisioned payer signer (coordinator holds no payer key)", () => {
  it("the coordinator process, profile and runtime contain no payer key; S1 signs only via the signer process", async () => {
    sb = await startIsolatedSandbox();
    const h = await health();
    expect(h.pid).not.toBe(process.pid);
    expect(h.loadedSecretNames).toContain("PAYER_KEY");
    const signerKey = parseEnv(readFileSync(join(sb.signerDir, ".env.local"), "utf8")).PAYER_KEY as string;
    expect(privateKeyToAccount(signerKey as Hex).address).toBe(h.payer);
    const coordinatorProfile = readFileSync(join(sb.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), "utf8");
    expect(coordinatorProfile).not.toContain(signerKey.slice(2));
    expect(coordinatorProfile).not.toContain("AGENT_PROCUREMENT_PK");
    expect("agentProcurement" in sb.rt.accounts).toBe(false);
    expect("agentProcurement" in sb.rt.keys.evm).toBe(false);
    // The principal's key is also absent; the coordinator only holds the principal-signed mandate.
    expect(coordinatorProfile).not.toContain("PRINCIPAL_MIRAE_PK");
    expect("principalMirae" in sb.rt.accounts).toBe(false);
    expect(sb.rt.procurementMandate.authority.principalSigner).toBe(sb.rt.address("principalMirae"));
    expect(readFileSync(sb.descriptorFile, "utf8")).not.toContain(signerKey.slice(2));
    expect(sb.services.payerSigner.kind).toBe("isolated-process");
    expect(sb.rt.address("agentProcurement")).toBe(h.payer);

    const f = await run();
    expect(f.state, f.data.error).toBe("DONE");
    const signed = sb.rt.store.events(f.id).find((e) => e.state === "SIGNED");
    expect((signed?.data as { signer?: string })?.signer).toBe("isolated-process");
    expect((await health()).issuedSignatures).toBe(1);
    expect(sb.ownerApproved).toHaveLength(1);
  }, 180_000);

  it("refuses live, still-cleared coordinator requests with substituted recipient, amount, nonce, chain, token, authority or consents", async () => {
    // Nobody approves at the signer, so the legitimate request stays live (record Cleared, consents current)
    // while a compromised coordinator tries variants of it with its real transport credential.
    sb = await startIsolatedSandbox({}, { ownerApproval: "none" });
    const seen: SignRequest[] = [];
    const signer = sb.services.payerSigner;
    const original = signer.sign.bind(signer);
    vi.spyOn(signer, "sign").mockImplementation(async (req, o) => {
      seen.push(JSON.parse(JSON.stringify(req)) as SignRequest);
      return original(req, { ...o, timeoutMs: 30_000 });
    });
    const { flowId } = sb.services.runner.start("S1");
    for (let n = 0; n < 600 && !seen.length; n++) await new Promise((r) => setTimeout(r, 50));
    const valid = seen[0];
    expect(valid).toBeDefined();
    // Baseline: the unmodified request passes every independent check and only lacks the owner's approval.
    const baseline = await directSign(valid);
    expect(baseline.status).toBe(202);
    expect(baseline.body.status).toBe("approval-required");
    const attacker = privateKeyToAccount(generatePrivateKey()).address;
    const mutate = (fn: (r: SignRequest) => void) => {
      const r = structuredClone(valid);
      fn(r);
      return r;
    };
    const attacks: [string, SignRequest, string[]][] = [
      [
        "recipient",
        mutate((r) => {
          r.prepared.eip712.message.to = attacker;
          r.prepared.payTo = attacker;
        }),
        ["CLEARANCE_MISMATCH"],
      ],
      [
        "amount",
        mutate((r) => {
          r.prepared.eip712.message.value = "600000";
          r.prepared.tokenTotalRaw = "600000";
        }),
        ["CONSENT_INVALID"],
      ],
      [
        "nonce",
        mutate((r) => {
          r.prepared.eip712.message.nonce = canonicalHash("fresh nonce");
        }),
        ["CONSENT_INVALID"],
      ],
      [
        "no consents",
        mutate((r) => {
          r.consents = [];
        }),
        ["CONSENT_INVALID"],
      ],
      [
        "duplicate consent",
        mutate((r) => {
          r.consents = [r.consents[0], r.consents[0]];
        }),
        ["CONSENT_INVALID"],
      ],
      [
        "chain",
        mutate((r) => {
          r.prepared.eip712.domain.chainId = 1;
        }),
        ["PAYLOAD_MISMATCH"],
      ],
      [
        "token",
        mutate((r) => {
          r.prepared.eip712.domain.verifyingContract = attacker;
        }),
        ["PAYLOAD_MISMATCH"],
      ],
      [
        "authority",
        mutate((r) => {
          r.authority.authority.dailyBudgetUsd = "9999.00";
        }),
        ["AUTHORITY_INVALID"],
      ],
      [
        "payer",
        mutate((r) => {
          r.prepared.eip712.message.from = attacker;
        }),
        ["PAYLOAD_MISMATCH"],
      ],
    ];
    for (const [name, req, codes] of attacks) {
      const { status, body } = await directSign(req);
      expect(status, name).toBe(409);
      expect(body.signature, name).toBeUndefined();
      expect(codes, `${name}: ${body.code}`).toContain(body.code);
    }
    expect((await health()).issuedSignatures).toBe(0);
    await sb.services.runner.done(flowId);
    const f = sb.rt.store.getFlow(flowId);
    expect(f?.state).toBe("VOIDED");
    // Exact replay after the flow ended still obtains nothing.
    const replay = await directSign(valid);
    expect(replay.body.signature).toBeUndefined();
    expect((await health()).issuedSignatures).toBe(0);
  }, 180_000);
  it("a coordinator-forged owner approval is rejected; without the owner's approval nothing is signed", async () => {
    sb = await startIsolatedSandbox({}, { ownerApproval: "none" });
    const signer = sb.services.payerSigner;
    const original = signer.sign.bind(signer);
    vi.spyOn(signer, "sign").mockImplementation((req, o) => original(req, { ...o, timeoutMs: 3_000 }));
    const f = await run();
    expect(f.state).toBe("VOIDED");
    expect(f.data.error).toContain("APPROVAL_TIMEOUT");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("finalize_payment");
    const pending = (await (await fetch(new URL("/pending", sb.signerEndpoint))).json()) as {
      signingDigest: Hex;
      preparationHash: Hex;
      recordId: Hex;
      payer: Address;
      to: Address;
      value: string;
      chainId: number;
      token: Address;
      derivedBy: string;
    }[];
    expect(pending).toHaveLength(1);
    expect(pending[0].derivedBy).toBe("payer-signer");
    // The coordinator holds the principal key and every other key in its profile; none is the owner approver.
    const p = pending[0];
    const approval: OwnerApproval = {
      signingDigest: p.signingDigest,
      preparationHash: p.preparationHash,
      recordId: p.recordId,
      payer: p.payer,
      to: p.to,
      value: p.value,
      expiresAt: String(Math.floor(Date.now() / 1000) + 300),
    };
    for (const account of Object.values(sb.rt.accounts)) {
      const signature = await signOwnerApproval(account, approval, { settlementChainId: p.chainId, token: p.token });
      const r = await fetch(new URL("/approvals", sb.signerEndpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approval, signature }),
      });
      expect(r.status).toBe(403);
    }
    expect((await health()).issuedSignatures).toBe(0);
  }, 180_000);

  it("enforces the signer's own cumulative fee-inclusive daily budget across payments", async () => {
    sb = await startIsolatedSandbox({}, { dailyBudgetRaw: 1_000_000n });
    const first = await run();
    expect(first.state, first.data.error).toBe("DONE");
    const raw = BigInt(first.data.prepared?.tokenTotalRaw ?? "0");
    expect(raw > 500_000n && raw <= 1_000_000n).toBe(true);
    const second = await run();
    expect(second.state).toBe("VOIDED");
    expect(second.data.error).toContain("BUDGET_EXCEEDED");
    expect(sb.rt.store.events(second.id).some((e) => e.state === "SIGNED")).toBe(false);
    const h = await health();
    expect(h.issuedSignatures).toBe(1);
    expect(h.refusals).toContain("BUDGET_EXCEEDED");
  }, 180_000);

  it("signer outage fails closed: no signature, no HSP finalize or submit", async () => {
    sb = await startIsolatedSandbox();
    await sb.stopSigner();
    const f = await run();
    // F2: the signer's chain audit cannot be read while it is down, so the record is not voided on a guess; the flow is
    // either ended (VOIDED/FAILED) or left open, marked interrupted with its intended void kept for the recovery sweep.
    const held = !["VOIDED", "FAILED"].includes(f.state);
    if (held) {
      expect(f.data.interrupted).toBeDefined();
      expect(f.data.pendingVoid?.detail).toContain("UNAVAILABLE");
    } else expect(f.data.error).toContain("UNAVAILABLE");
    expect(sb.rt.store.events(f.id).some((e) => e.state === "SIGNED")).toBe(false);
    const tools = sb.rt.store.hspCalls(f.id).map((c) => c.tool);
    expect(tools).not.toContain("finalize_payment");
    expect(tools).not.toContain("submit_payment");
  }, 180_000);

  it("mutually authenticated transport: unsigned, wrong-key, stale and replayed requests are refused, also across a signer restart", async () => {
    sb = await startIsolatedSandbox({}, { ownerApproval: "none" });
    const profile = coordinatorProfile();
    const signerTransport = profile.PAYER_SIGNER_TRANSPORT_ADDRESS as Address;
    const h0 = (await (await fetch(new URL("/health", sb.signerEndpoint))).json()) as {
      transport: { signerIdentity: Address; pinnedCoordinator: Address };
    };
    expect(h0.transport.signerIdentity).toBe(signerTransport);
    expect(h0.transport.pinnedCoordinator).toBe(privateKeyToAccount(profile.PAYER_SIGNER_CLIENT_KEY as Hex).address);
    // The coordinator profile holds no bearer secret, and neither transport key equals the payer key.
    expect(profile.PAYER_SIGNER_TOKEN).toBeUndefined();
    const signerSecrets = parseEnv(readFileSync(join(sb.signerDir, ".env.local"), "utf8"));
    expect(signerSecrets.COORDINATOR_TOKEN).toBeUndefined();
    expect(signerSecrets.TRANSPORT_KEY).not.toBe(signerSecrets.PAYER_KEY);
    expect(JSON.stringify(profile)).not.toContain(String(signerSecrets.TRANSPORT_KEY).slice(2));

    const post = async (headers: Record<string, string>, body = "{}") => {
      const r = await fetch(new URL("/sign", sb!.signerEndpoint), {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });
      return {
        status: r.status,
        code: ((await r.json()) as { code?: string }).code,
        signed: r.headers.has("x-travelpass-response-signature"),
      };
    };
    const envelope = (key: Hex, over: { now?: number; body?: string } = {}) =>
      signTransportRequest(privateKeyToAccount(key), {
        audience: signerTransport,
        method: "POST",
        path: "/sign",
        body: over.body ?? "{}",
        ...(over.now !== undefined ? { now: over.now } : {}),
      });
    expect(await post({})).toMatchObject({ status: 401, code: "TRANSPORT_AUTH_REQUIRED", signed: false });
    expect(await post(await envelope(generatePrivateKey()))).toMatchObject({
      status: 401,
      code: "TRANSPORT_UNKNOWN_CLIENT",
    });
    const key = profile.PAYER_SIGNER_CLIENT_KEY as Hex;
    expect(await post(await envelope(key, { now: Date.now() - 120_000 }))).toMatchObject({
      status: 401,
      code: "TRANSPORT_STALE",
    });
    expect(await post(await envelope(key, { body: '{"x":1}' }))).toMatchObject({
      status: 401,
      code: "TRANSPORT_BAD_SIGNATURE",
    });
    // A correctly authenticated but empty request reaches the boundary, is refused there, and the refusal is signed.
    const valid = await envelope(key);
    expect(await post(valid)).toMatchObject({ status: 409, code: "MALFORMED", signed: true });
    expect(await post(valid)).toMatchObject({ status: 401, code: "TRANSPORT_REPLAY" });
    await sb.restartSigner();
    expect(await post(valid)).toMatchObject({ status: 401, code: "TRANSPORT_REPLAY" });
    expect((await health()).issuedSignatures).toBe(0);
  }, 180_000);
});

describe("owner approval in the portable proof bundle", () => {
  it("binds the owner's exact-digest approval; tampering, replay and a substituted approver are detected", async () => {
    sb = await startIsolatedSandbox();
    const first = await run();
    const second = await run();
    expect(first.state, first.data.error).toBe("DONE");
    expect(second.state, second.data.error).toBe("DONE");
    const { exportProofBundle } = await import("../../services/node/src/proof-bundle");
    const { verifyProofOnchain } = await import("../../services/node/src/proof-verifier");
    const { sealProofBundle, verifyProofBundle } = await import("@travelpass/core");
    const a = (await exportProofBundle(sb.rt, sb.services.nodes, first.id))!;
    const b = (await exportProofBundle(sb.rt, sb.services.nodes, second.id))!;
    expect(a.ownerApproval?.approval.signingDigest).toBeTruthy();
    const trust = (ownerApprover?: Address | "none") => ({
      principalSigner: sb!.rt.address("principalMirae"),
      ...(ownerApprover ? { ownerApprover } : {}),
      ledger: {
        chainId: sb!.rt.ledger.chainId,
        registry: sb!.rt.ledger.deployment.registry as Address,
        address: sb!.rt.ledger.deployment.ledger as Address,
        pub: sb!.rt.ledger.pub,
      },
      settlement: { chainId: sb!.rt.settlement.chainId, pub: sb!.rt.settlement.pub },
    });
    const check = (r: { checks: { id: string; ok: boolean }[] }, id: string) => r.checks.find((c) => c.id === id)?.ok;
    const good = await verifyProofOnchain(a, trust(sb.ownerApprover.address));
    expect(good.ok, JSON.stringify(good.checks.filter((c) => !c.ok))).toBe(true);
    expect(good.assurance).toBe("full");
    expect(check(good, "owner-approval-binding")).toBe(true);
    expect(check(good, "owner-approval-commitment")).toBe(true);
    expect(check(good, "trusted-owner-approver")).toBe(true);
    // F5: the principal-signed mandate commits to the approver; offline that is consistency only (partial).
    expect(a.authority.authority.ownerApprover).toBe(sb.ownerApprover.address);
    const offlineGood = await verifyProofBundle(a);
    expect(offlineGood.ok).toBe(true);
    expect(offlineGood.assurance).toBe("partial");
    expect(offlineGood.ownerApproval).toMatchObject({ source: "principal-signed-mandate", present: true });
    expect(offlineGood.limitations.map((x) => x.id)).not.toContain("owner-approval-requirement");
    // No verifier flag: the approver is anchored by the principal's signed commitment (principal matched against the
    // verifier's directory), never by an address the bundle merely declares.
    const noFlag = await verifyProofOnchain(a, trust());
    expect(noFlag.ok, JSON.stringify(noFlag.checks.filter((c) => !c.ok))).toBe(true);
    expect(noFlag.assurance).toBe("full");
    expect(noFlag.checks.some((c) => c.id === "trusted-owner-approver")).toBe(false);
    // ...which requires the principal anchor itself: a wrong principal fails.
    expect(
      (await verifyProofOnchain(a, { ...trust(), principalSigner: privateKeyToAccount(generatePrivateKey()).address }))
        .assurance,
    ).toBe("failed");
    // Wrong approver anchor, or a verifier that expects no approval: contradiction with the signed commitment.
    const stranger = privateKeyToAccount(generatePrivateKey()).address;
    const wrongAnchor = await verifyProofOnchain(a, trust(stranger));
    expect(check(wrongAnchor, "trusted-owner-approver")).toBe(false);
    expect(wrongAnchor.assurance).toBe("failed");
    expect(check(await verifyProofOnchain(a, trust("none")), "trusted-owner-approver")).toBe(false);
    const { integrityHash: _ia, ...bodyA } = a;
    // Deleted approval: the integrity hash breaks; recomputing it still fails on the signed commitment, offline
    // and online, with or without an approver flag.
    const { ownerApproval: _oa, ...withoutApproval } = bodyA;
    const deleted = { ...withoutApproval, integrityHash: a.integrityHash };
    expect(check(await verifyProofBundle(deleted), "integrity")).toBe(false);
    const deletedResealed = sealProofBundle(withoutApproval as never);
    const deletedOffline = await verifyProofBundle(deletedResealed);
    expect(check(deletedOffline, "owner-approval-commitment")).toBe(false);
    expect(deletedOffline.assurance).toBe("failed");
    expect(deletedOffline.ownerApproval).toMatchObject({ source: "principal-signed-mandate", present: false });
    for (const anchor of [undefined, sb.ownerApprover.address, "none" as const]) {
      const r = await verifyProofOnchain(deletedResealed, trust(anchor));
      expect(r.ok).toBe(false);
      expect(r.assurance).toBe("failed");
    }
    // Downgrade: relabelled as an older version (fields that version lacks removed) and resealed; the commitment
    // lives in the principal-signed authority, so every version enforces it.
    const { settlementCountersignature: _sc, ...v3Body } = withoutApproval as typeof withoutApproval & {
      settlementCountersignature: unknown;
    };
    const asV3 = sealProofBundle({ ...v3Body, v: 3 } as never);
    expect(check(await verifyProofBundle(asV3), "owner-approval-commitment")).toBe(false);
    const { authorityScope: _as, ...v2Body } = v3Body as typeof v3Body & { authorityScope: unknown };
    const asV2 = sealProofBundle({ ...v2Body, v: 2 } as never);
    expect(check(await verifyProofBundle(asV2), "owner-approval-commitment")).toBe(false);
    expect((await verifyProofBundle(asV2)).ok).toBe(false);
    // Stripping the commitment itself breaks the principal signature and the clearance's authority hash.
    const { ownerApprover: _ow, ...uncommitted } = a.authority.authority;
    const stripped = sealProofBundle({
      ...withoutApproval,
      authority: { ...a.authority, authority: uncommitted },
    } as never);
    const strippedResult = await verifyProofBundle(stripped);
    expect(check(strippedResult, "principal-signature")).toBe(false);
    expect(check(strippedResult, "authority-binding")).toBe(false);
    expect(strippedResult.assurance).toBe("failed");
    // Stripping the approval's signature makes the bundle malformed.
    const unsignedBody = { ...bodyA, ownerApproval: { approval: a.ownerApproval!.approval } };
    const unsigned = { ...unsignedBody, integrityHash: canonicalHash(unsignedBody) };
    const unsignedResult = await verifyProofBundle(unsigned);
    expect(unsignedResult.assurance).toBe("failed");
    expect(check(unsignedResult, "well-formed")).toBe(false);
    // Modified amount or recipient in the signed transaction: consents and the approval binding fail.
    const payTo = sealProofBundle({
      ...bodyA,
      preparation: { ...a.preparation, payTo: stranger },
    } as never);
    expect((await verifyProofBundle(payTo)).ok).toBe(false);
    const amount = structuredClone(bodyA);
    amount.preparation.eip712.message.value = "1";
    amount.preparation.tokenTotalRaw = "1";
    const amountResult = await verifyProofBundle(sealProofBundle(amount as never));
    expect(check(amountResult, "exact-payment-consent")).toBe(false);
    expect(check(amountResult, "owner-approval-binding")).toBe(false);
    // Tampered amount, resealed (the integrity hash is not an identity anchor).
    const tampered = sealProofBundle({
      ...bodyA,
      ownerApproval: { ...a.ownerApproval!, approval: { ...a.ownerApproval!.approval, value: "1" } },
    } as never);
    expect(check(await verifyProofBundle(tampered), "owner-approval-binding")).toBe(false);
    // Replay: the second payment's approval attached to the first payment's evidence.
    const replayed = sealProofBundle({ ...bodyA, ownerApproval: b.ownerApproval } as never);
    expect(check(await verifyProofBundle(replayed), "owner-approval-binding")).toBe(false);
    // Substituted approver: someone else signs the same approval; the binding holds, but the principal-signed
    // commitment (offline) and the verifier's anchor (online) both fail, as does a no-flag online verification.
    const { signOwnerApproval } = await import("@travelpass/node");
    const forger = privateKeyToAccount(generatePrivateKey());
    const d = a.preparation.eip712.domain;
    const forged = sealProofBundle({
      ...bodyA,
      ownerApproval: {
        approval: a.ownerApproval!.approval,
        signature: await signOwnerApproval(forger, a.ownerApproval!.approval, {
          settlementChainId: Number(d.chainId),
          token: String(d.verifyingContract) as Address,
        }),
      },
    } as never);
    const forgedResult = await verifyProofOnchain(forged, trust(sb.ownerApprover.address));
    expect(check(forgedResult, "owner-approval-commitment")).toBe(false);
    expect(forgedResult.ok).toBe(false);
    expect(forgedResult.assurance).toBe("failed");
    expect(check(await verifyProofBundle(forged), "owner-approval-commitment")).toBe(false);
    expect((await verifyProofOnchain(forged, trust())).assurance).toBe("failed");
    // Forged signature bytes (not a signature by anyone meaningful).
    const garbage = sealProofBundle({
      ...bodyA,
      ownerApproval: { ...a.ownerApproval!, signature: `0x${"11".repeat(65)}` },
    } as never);
    expect((await verifyProofBundle(garbage)).ok).toBe(false);
  }, 240_000);
});

describe("F2: principal-signed step-up in the isolated topology (coordinator holds no principal key)", () => {
  /** The principal's own device answers step-up approvals with its EIP-712 signature over the exact shown approval. */
  const principalDevice = () =>
    sb!.rt.events.subscribe((e) => {
      const d = e.data as { approvalId?: string; kind?: string; shown?: Approval["shown"] } | undefined;
      const approval = d?.shown?.stepUpApproval;
      if (e.proof?.kind !== "approval" || d?.kind !== "step-up" || !approval || !d.approvalId) return;
      const id = d.approvalId;
      void sb!.principal.signTypedData(stepUpTypedData(approval)).then((principalSignature) => {
        try {
          sb!.rt.approvals.decide(id, "approved", "principal device", { principalSignature });
        } catch {
          /* already decided */
        }
      });
    });
  /** S5 is a same-institution exchange, which the isolated signer refuses by design: a 2.00 USD cross-border S1 needs a step-up. */
  const startOverLimit = () => {
    sb!.services.vendors.kowloon!.setCatalog(AGENTS.kowloon.offers.map((o) => ({ ...o, usd: "2.00" })));
    return sb!.services.runner.start("S1");
  };
  type FlowRow = NonNullable<ReturnType<NonNullable<typeof sb>["rt"]["store"]["getFlow"]>> & { data: FlowData };

  it("without the principal's own signature a step-up cannot be created; nothing reaches the signer", async () => {
    sb = await startIsolatedSandbox({}, { maxPerPaymentRaw: 2_200_000n });
    expect("principalMirae" in sb.rt.accounts).toBe(false);
    const { flowId } = startOverLimit();
    await sb.services.runner.done(flowId);
    const f = sb.rt.store.getFlow(flowId) as FlowRow;
    expect(f.state).toBe("REFUSED");
    expect(f.reason).toBe("AUTHORITY_INVALID");
    expect(f.data.clearance).toBeUndefined();
    expect((await health()).issuedSignatures).toBe(0);
  }, 180_000);

  it("S5 completes with the principal device's signature, verified by both institutions and the payer signer", async () => {
    sb = await startIsolatedSandbox({}, { maxPerPaymentRaw: 2_200_000n });
    const off = principalDevice();
    try {
      const { flowId } = startOverLimit();
      await sb.services.runner.done(flowId);
      const f = sb.rt.store.getFlow(flowId) as FlowRow;
      expect(f.state, f.data.error).toBe("DONE");
      expect(f.data.stepUp?.principalApproval?.approval.recordId).toBe(f.data.recordId);
      expect((await health()).issuedSignatures).toBe(1);
    } finally {
      off();
    }
  }, 180_000);

  it("the payer signer refuses coordinator-fabricated, stripped or re-signed step-ups on a live cleared record", async () => {
    sb = await startIsolatedSandbox({}, { maxPerPaymentRaw: 2_200_000n, ownerApproval: "none" });
    const off = principalDevice();
    const seen: SignRequest[] = [];
    const signer = sb.services.payerSigner;
    const original = signer.sign.bind(signer);
    vi.spyOn(signer, "sign").mockImplementation(async (req, o) => {
      seen.push(JSON.parse(JSON.stringify(req)) as SignRequest);
      return original(req, { ...o, timeoutMs: 30_000 });
    });
    try {
      const { flowId } = startOverLimit();
      for (let n = 0; n < 600 && !seen.length; n++) await new Promise((r) => setTimeout(r, 50));
      const valid = seen[0] as SignRequest;
      expect(valid?.stepUp?.principalApproval).toBeDefined();
      // Baseline: the signer independently verifies the signed step-up and only lacks the owner's approval.
      const baseline = await directSign(valid);
      expect(baseline.body.status).toBe("approval-required");
      const approval = valid.stepUp!.principalApproval!.approval;
      const nonPrincipal = await privateKeyToAccount(generatePrivateKey()).signTypedData(stepUpTypedData(approval));
      const mutate = (fn: (r: SignRequest) => void) => {
        const r = structuredClone(valid);
        fn(r);
        return r;
      };
      const attacks: [string, SignRequest][] = [
        ["unsigned", mutate((r) => void delete r.stepUp!.principalApproval)],
        [
          "dropped",
          mutate((r) => {
            r.stepUp = null;
          }),
        ],
        [
          "signed by a non-principal key",
          mutate((r) => {
            r.stepUp!.principalApproval!.signature = nonPrincipal;
          }),
        ],
        [
          "widened",
          mutate((r) => {
            r.stepUp!.principalApproval!.approval.amountUsd6 = "9000000";
            r.stepUp!.amountUsd = "9.00";
          }),
        ],
      ];
      for (const [name, req] of attacks) {
        const { status, body } = await directSign(req);
        expect(status, name).toBe(409);
        expect(body.signature, name).toBeUndefined();
        expect(body.code, name).toBe("AUTHORITY_INVALID");
      }
      expect((await health()).issuedSignatures).toBe(0);
      await sb.services.runner.done(flowId);
    } finally {
      off();
    }
  }, 240_000);
});
