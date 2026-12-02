import { readFileSync } from "node:fs";
import {
  attestationDigest,
  attestationFromJson,
  attestationToJson,
  authorityHash,
  canonicalHash,
  type ProofBundle,
  sealProofBundle,
  signAttestation,
  signPaymentConsent,
  stepUpTypedData,
  verifyProofBundle,
} from "@travelpass/core";
import { type FlowData, signOwnerApproval } from "@travelpass/node";
import { hashTypedData, TransactionReceiptNotFoundError } from "viem";
import { afterAll, beforeAll, expect, it } from "vitest";
import { verifyProofOnchain } from "../../services/node/src/proof-verifier";
import { startSandbox } from "./harness";

let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(18677);
});
afterAll(async () => {
  await sb?.stop();
});
it("preserves legacy v2 as partial rather than upgrading its unsigned scope", async () => {
  const old = JSON.parse(readFileSync("apps/web/public/proof-bundles/sandbox.json", "utf8"));
  const result = await verifyProofBundle(old);
  expect(result.ok).toBe(true);
  expect(result.bundle?.v).toBe(2);
  expect(result.limitations.map((item) => item.id)).toContain("authority-purpose-jurisdiction");
  expect(result.checks.find((c) => c.id === "version-consistency")?.ok).toBe(true);
  // Historical bundles keep every check; the absent settlement countersignature is disclosed, not failed.
  expect(result.limitations.map((item) => item.id)).toContain("settlement-countersignature");
  expect(result.checks.some((c) => c.id === "settlement-countersignature")).toBe(false);
  // F5: nothing signed says whether owner approval was required, so offline (always) and the result stay partial.
  expect(result.assurance).toBe("partial");
  expect(result.ownerApproval).toEqual({ source: "not-committed", present: false });
  expect(result.limitations.map((item) => item.id)).toContain("owner-approval-requirement");
});
it("authenticates the principal-signed step-up of a completed S5 proof (v5) and rejects forged or stripped ones", async () => {
  const { flowId } = sb.services.runner.start("S5");
  await sb.services.runner.done(flowId);
  const response = await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`);
  expect(response.status).toBe(200);
  const raw = (await response.json()) as ProofBundle;
  expect(raw.v).toBe(5);
  if (raw.v !== 5) throw new Error("a step-up proof must carry the principal-signed step-up");
  const result = await verifyProofBundle(raw);
  expect(result.ok, JSON.stringify(result.checks)).toBe(true);
  expect(result.checks.find((item) => item.id === "authority-nominal-limits")?.ok).toBe(true);
  expect(result.checks.find((item) => item.id === "step-up-authorization")?.ok).toBe(true);
  expect(result.limitations.map((item) => item.id)).not.toContain("step-up-authorization");
  const trust = {
    principalSigner: sb.rt.address("principalMirae"),
    ledger: {
      chainId: sb.rt.ledger.chainId,
      registry: sb.deployment.registry as `0x${string}`,
      address: sb.deployment.ledger as `0x${string}`,
      pub: sb.rt.ledger.pub,
    },
    settlement: { chainId: sb.rt.settlement.chainId, pub: sb.rt.settlement.pub },
  };
  const online = await verifyProofOnchain(raw, trust);
  expect(online.ok, JSON.stringify(online.checks)).toBe(true);
  expect(online.checks.find((c) => c.id === "step-up-window")?.ok).toBe(true);
  expect(online.checks.find((c) => c.id === "ledger-version")?.ok).toBe(true);
  // F5: single-process mandate commits to no owner approver; only the verifier's own anchor yields full assurance.
  expect(online.assurance).toBe("partial");
  expect((await verifyProofOnchain(raw, { ...trust, ownerApprover: "none" })).assurance).toBe("full");
  const reseal = <T extends ProofBundle>(b: T): T => {
    const { integrityHash: _i, ...rest } = b;
    b.integrityHash = canonicalHash(rest);
    return b;
  };
  // A step-up re-signed by anyone but the principal (e.g. the coordinator) fails authentication.
  const forged = structuredClone(raw);
  forged.stepUp.principalApproval.signature = await sb.rt.accounts.attacker.signTypedData(
    stepUpTypedData(raw.stepUp.principalApproval.approval),
  );
  const forgedResult = await verifyProofBundle(reseal(forged));
  expect(forgedResult.checks.find((c) => c.id === "step-up-authorization")?.ok).toBe(false);
  expect(forgedResult.ok).toBe(false);
  // Widening the signed limit or retargeting the payee breaks the signature (and the committed authority hash).
  const widened = structuredClone(raw);
  widened.stepUp.principalApproval.approval.amountUsd6 = "9000000";
  widened.stepUp.amountUsd = "9.00";
  expect((await verifyProofBundle(reseal(widened))).ok).toBe(false);
  const payee = structuredClone(raw);
  payee.stepUp.principalApproval.approval.payee = sb.rt.address("attacker");
  expect((await verifyProofBundle(reseal(payee))).checks.find((c) => c.id === "step-up-authorization")?.ok).toBe(false);
  // Downgrade to v4 by stripping the signature: the clearance committed to the signed step-up, so binding fails.
  const { principalApproval: _p, ...legacyStepUp } = raw.stepUp;
  const downgraded = reseal({ ...structuredClone(raw), v: 4, stepUp: legacyStepUp } as ProofBundle);
  const downgradedResult = await verifyProofBundle(downgraded);
  expect(downgradedResult.checks.find((c) => c.id === "authority-binding")?.ok).toBe(false);
  expect(downgradedResult.ok).toBe(false);
  // A v4 presentation cannot smuggle the signed step-up past the legacy schema either (strict content).
  const smuggled = reseal({ ...structuredClone(raw), v: 4 } as ProofBundle);
  expect((await verifyProofBundle(smuggled)).ok).toBe(false);
});
it("keeps a historical v4 bundle with a legacy (unsigned) step-up verifiable, with the limitation disclosed", async () => {
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  const raw = (await (await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`)).json()) as ProofBundle;
  if (raw.v !== 4) throw new Error("expected a v4 bundle");
  // Re-create what a pre-F2 exporter produced: a legacy step-up record committed by both institutions.
  const legacy = structuredClone(raw);
  legacy.stepUp = { approvalId: "legacy", amountUsd: "0.50", decidedAt: raw.generatedAt, decidedBy: "principal" };
  const a = attestationFromJson(raw.attestation);
  a.authorityHash = authorityHash(raw.authority, legacy.stepUp);
  legacy.attestation = attestationToJson(a);
  const { chainId } = raw.ledger;
  const ledger = raw.ledger.address;
  legacy.originatorSignature = await signAttestation(sb.rt.accounts.instHangang, a, chainId, ledger);
  legacy.beneficiarySignature = await signAttestation(sb.rt.accounts.instHarbour, a, chainId, ledger);
  legacy.consents = await Promise.all(
    raw.consents.map(async ({ signature: _s, ...consent }) => {
      const signer = consent.institutionId === a.originatorInstitution ? "instHangang" : "instHarbour";
      return signPaymentConsent(
        sb.rt.accounts[signer],
        { ...consent, authorityHash: a.authorityHash, attestationDigest: attestationDigest(a, chainId, ledger) },
        chainId,
        ledger,
      );
    }),
  );
  const { integrityHash: _i, ...body } = legacy;
  legacy.integrityHash = canonicalHash(body);
  const result = await verifyProofBundle(legacy);
  expect(result.ok, JSON.stringify(result.checks)).toBe(true);
  expect(result.checks.some((c) => c.id === "step-up-authorization")).toBe(false);
  expect(result.limitations.find((x) => x.id === "step-up-authorization")?.status).toBe("unavailable");
});
it("exports sanitized exact-payment proof and independently rejects altered evidence", async () => {
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  const flow = sb.rt.store.getFlow(flowId)!;
  expect(flow.state, (flow.data as FlowData).error).toBe("DONE");
  const response = await fetch(`${sb.baseUrl}/api/proof/bundles/${flowId}`);
  expect(response.status).toBe(200);
  const raw = (await response.json()) as ProofBundle;
  expect(raw.v).toBe(4);
  if (raw.v !== 4) throw new Error("new proof must bind the authority scope and settlement countersignature");
  expect(raw.authorityScope).toMatchObject({
    purpose: "dataset",
    originatorJurisdiction: "KR",
    beneficiaryJurisdiction: "HK",
  });
  const result = await verifyProofBundle(raw);
  expect(result.ok, JSON.stringify(result.checks)).toBe(true);
  expect(result.completeAuthorityVerification).toBe(false);
  expect(result.scope).toContain("Partial verification");
  expect(result.limitations.map((item) => item.id)).toEqual([
    "authority-purpose-factual",
    "authority-jurisdiction-registry",
    "authority-budget",
    "step-up-authorization",
    "owner-approval-requirement",
  ]);
  expect(result.assurance).toBe("partial");
  const trust = {
    principalSigner: sb.rt.address("principalMirae"),
    ledger: {
      chainId: sb.rt.ledger.chainId,
      registry: sb.deployment.registry as `0x${string}`,
      address: sb.deployment.ledger as `0x${string}`,
      pub: sb.rt.ledger.pub,
    },
    settlement: { chainId: sb.rt.settlement.chainId, pub: sb.rt.settlement.pub },
  };
  const online = await verifyProofOnchain(raw, trust);
  expect(online.ok, JSON.stringify(online.checks)).toBe(true);
  // F5 (the live 28 Nov v4 shape: single-process, no owner approval, no signed commitment either way). Without an
  // owner-approval anchor the verifier cannot exclude an omitted approval: partial, never full.
  expect(online.assurance).toBe("partial");
  expect(online.limitations.map((x) => x.id)).toContain("owner-approval-requirement");
  const noApprover = await verifyProofOnchain(raw, { ...trust, ownerApprover: "none" });
  expect(noApprover.assurance).toBe("full");
  expect(noApprover.limitations.map((x) => x.id)).not.toContain("owner-approval-requirement");
  // The verifier's anchor says an approval is required: its absence fails.
  const required = await verifyProofOnchain(raw, { ...trust, ownerApprover: sb.rt.address("attacker") });
  expect(required.checks.find((c) => c.id === "trusted-owner-approver")?.ok).toBe(false);
  expect(required.assurance).toBe("failed");
  // An approval injected into an uncommitted bundle is not trusted by declaration: without an anchor it stays
  // partial; against an anchor it must recover to it; with "none" it fails.
  const d = raw.preparation.eip712.domain;
  const approval = {
    signingDigest: hashTypedData(raw.preparation.eip712 as never),
    preparationHash: canonicalHash(raw.preparation),
    recordId: attestationFromJson(raw.attestation).recordId,
    payer: raw.preparation.payer,
    to: raw.preparation.payTo,
    value: raw.preparation.tokenTotalRaw,
    expiresAt: "4102444800",
  };
  const { integrityHash: _ri, ...rawBody } = raw;
  const injected = sealProofBundle({
    ...rawBody,
    ownerApproval: {
      approval,
      signature: await signOwnerApproval(sb.rt.accounts.attacker, approval, {
        settlementChainId: Number(d.chainId),
        token: String(d.verifyingContract) as `0x${string}`,
      }),
    },
  });
  const injectedOffline = await verifyProofBundle(injected);
  expect(injectedOffline.ok, JSON.stringify(injectedOffline.checks)).toBe(true);
  expect(injectedOffline.ownerApproval).toEqual({ source: "not-committed", present: true });
  expect((await verifyProofOnchain(injected, trust)).assurance).toBe("partial");
  expect((await verifyProofOnchain(injected, { ...trust, ownerApprover: "none" })).assurance).toBe("failed");
  expect(
    (await verifyProofOnchain(injected, { ...trust, ownerApprover: sb.rt.address("principalMirae") })).assurance,
  ).toBe("failed");
  expect((await verifyProofOnchain(injected, { ...trust, ownerApprover: sb.rt.address("attacker") })).assurance).toBe(
    "full",
  );
  // The owner's OCI failure mode (T74): the primary settlement RPC answers null receipts for pruned history.
  const anvilPub = sb.rt.settlement.pub;
  const pruned = new Proxy(anvilPub, {
    get(target, prop, receiver) {
      if (prop === "getTransactionReceipt")
        return async ({ hash }: { hash: `0x${string}` }) => {
          throw new TransactionReceiptNotFoundError({ hash });
        };
      if (prop === "request")
        return async (args: { method: string }) =>
          args.method === "eth_getBlockReceipts" ? null : target.request(args as never);
      return Reflect.get(target, prop, receiver);
    },
  });
  const receiptCheck = (r: Awaited<ReturnType<typeof verifyProofOnchain>>) =>
    r.checks.find((c) => c.id === "settlement-receipt");
  const viaFallback = await verifyProofOnchain(raw, {
    ...trust,
    settlement: {
      ...trust.settlement,
      pub: pruned,
      sources: [
        { label: "primary", pub: pruned },
        { label: "fallback-1", pub: anvilPub },
      ],
    },
  });
  expect(viaFallback.ok, JSON.stringify(viaFallback.checks)).toBe(true);
  expect(receiptCheck(viaFallback)?.detail).toContain("cross-source-receipts-root");
  const prunedOnly = await verifyProofOnchain(raw, {
    ...trust,
    settlement: { ...trust.settlement, pub: pruned, sources: [{ label: "primary", pub: pruned }] },
  });
  expect(prunedOnly.ok).toBe(false);
  expect(receiptCheck(prunedOnly)?.ok).toBe(false);
  expect(receiptCheck(prunedOnly)?.detail).toContain("receipt-unavailable");
  // Cross-source policy (F4; the default for proof verification on every chain except anvil): a fallback receipt
  // needs an independent operator's header; two RPCs of one operator are insufficient.
  const crossSource = (operators: [string, string]) =>
    verifyProofOnchain(raw, {
      ...trust,
      settlement: {
        ...trust.settlement,
        pub: pruned,
        corroboration: "cross-source",
        sources: [
          { label: "primary", pub: pruned, operator: operators[0] },
          { label: "fallback-1", pub: anvilPub, operator: operators[1] },
        ],
      },
    });
  const sameOperator = await crossSource(["local", "local"]);
  expect(sameOperator.ok).toBe(false);
  expect(receiptCheck(sameOperator)?.detail).toContain("insufficient-corroboration");
  const independent = await crossSource(["operator-a", "operator-b"]);
  expect(independent.ok, JSON.stringify(independent.checks)).toBe(true);
  expect(receiptCheck(independent)?.detail).toContain("cross-source-receipts-root");
  expect(online.completeAuthorityVerification).toBe(false);
  expect(online.scope).toContain("Partial verification");
  expect(online.limitations.map((item) => item.id)).toEqual([
    "authority-purpose-factual",
    "authority-budget",
    "step-up-authorization",
    "owner-approval-requirement",
  ]);
  expect(result.checks.find((c) => c.id === "settlement-countersignature")?.ok).toBe(true);
  expect(online.checks.find((c) => c.id === "ledger-countersigned-settlement")?.ok).toBe(true);
  const reseal = (b: ProofBundle) => {
    const { integrityHash: _i, ...rest } = b;
    b.integrityHash = canonicalHash(rest);
    return b;
  };
  // A countersignature by the originator (not the receiving institution) is rejected.
  const forged = structuredClone(raw);
  forged.settlementCountersignature.signature = raw.originatorSignature;
  expect((await verifyProofBundle(reseal(forged))).checks.find((c) => c.id === "settlement-countersignature")?.ok).toBe(
    false,
  );
  // A different authorization nonce or approvals hash breaks the signature and the ledger binding.
  const otherNonce = structuredClone(raw);
  otherNonce.settlementCountersignature.authorizationNonce = canonicalHash("other nonce");
  expect((await verifyProofBundle(reseal(otherNonce))).ok).toBe(false);
  const otherApprovals = structuredClone(raw);
  otherApprovals.settlementCountersignature.approvalsHash = canonicalHash("other approvals");
  expect((await verifyProofBundle(reseal(otherApprovals))).ok).toBe(false);
  const onlineOther = await verifyProofOnchain(reseal(otherApprovals), trust);
  expect(onlineOther.ok).toBe(false);
  // Downgrading v4 to v3 is not a silent pass: it must drop the countersignature and then discloses its absence.
  const { settlementCountersignature: _c, ...v3body } = structuredClone(raw);
  const downgraded = reseal({ ...v3body, v: 3 } as ProofBundle);
  const downgradedResult = await verifyProofBundle(downgraded);
  expect(downgradedResult.limitations.map((x) => x.id)).toContain("settlement-countersignature");
  // ...and against the trusted T53 ledger the v3 presentation is refused: the ledger only produces v4 evidence.
  const downgradedOnline = await verifyProofOnchain(downgraded, trust);
  expect(downgradedOnline.checks.find((c) => c.id === "ledger-version")?.ok).toBe(false);
  expect(downgradedOnline.ok).toBe(false);
  // v3 -> v2 downgrade that strips the signed scope binding is caught offline by version consistency.
  const { authorityScope: _scope, ...v2body } = v3body as typeof v3body & { authorityScope?: unknown };
  const toV2 = reseal({ ...v2body, v: 2 } as ProofBundle);
  const v2Result = await verifyProofBundle(toV2);
  expect(v2Result.checks.find((c) => c.id === "version-consistency")?.ok).toBe(false);
  expect(v2Result.ok).toBe(false);
  // Unsigned nested additions are refused for current bundles (strict content).
  const padded = structuredClone(raw) as ProofBundle & { preparation: Record<string, unknown> };
  padded.preparation.note = "approved by compliance";
  const paddedResult = await verifyProofBundle(padded);
  expect(paddedResult.checks.find((c) => c.id === "strict-content")?.ok).toBe(false);
  expect(paddedResult.ok).toBe(false);
  // The unsigned observation block cannot be moved outside the record's own clearance-to-settlement lifetime.
  const moved = structuredClone(raw);
  moved.ledger.observedBlock = "1";
  const movedOnline = await verifyProofOnchain(reseal(moved), trust);
  expect(movedOnline.checks.find((c) => c.id === "observed-block-bound")?.ok).toBe(false);
  expect(online.checks.find((c) => c.id === "observed-block-bound")?.ok).toBe(true);
  expect(online.checks.find((c) => c.id === "ledger-version")?.ok).toBe(true);
  const wrongScope = structuredClone(raw);
  wrongScope.authorityScope.purpose = "data-feed"; // also allowed by the mandate: only the signed binding stops substitution
  const { integrityHash: _scopeIntegrity, ...scopeBody } = wrongScope;
  wrongScope.integrityHash = canonicalHash(scopeBody);
  expect((await verifyProofBundle(wrongScope)).ok).toBe(false);
  const wrongJurisdiction = structuredClone(raw);
  wrongJurisdiction.authorityScope.beneficiaryJurisdiction = "KR";
  const { integrityHash: _jurisdictionIntegrity, ...jurisdictionBody } = wrongJurisdiction;
  wrongJurisdiction.integrityHash = canonicalHash(jurisdictionBody);
  expect((await verifyProofBundle(wrongJurisdiction)).ok).toBe(false);
  expect((await verifyProofOnchain(raw, { ...trust, principalSigner: sb.rt.address("attacker") })).ok).toBe(false);
  expect(
    (await verifyProofOnchain(raw, { ...trust, ledger: { ...trust.ledger, address: sb.rt.address("attacker") } })).ok,
  ).toBe(false);
  const text = JSON.stringify(raw);
  for (const forbidden of [
    "payment_mandate_json",
    "paymentPayloadJson",
    "originatorEnvelope",
    "beneficiaryEnvelope",
    "legalPersonName",
    "SIGNING_KEY",
  ])
    expect(text).not.toContain(forbidden);
  const mutated = structuredClone(raw);
  mutated.preparation.payTo = sb.rt.address("attacker");
  const { integrityHash: _old, ...body } = mutated;
  mutated.integrityHash = canonicalHash(body);
  const altered = await verifyProofBundle(mutated);
  expect(altered.ok).toBe(false);
  expect(altered.checks.find((c) => c.id === "exact-payment-consent")?.ok).toBe(false);
  const substituted = structuredClone(raw);
  substituted.settlement.txHash = canonicalHash("wrong settlement");
  const { integrityHash: _settled, ...subBody } = substituted;
  substituted.integrityHash = canonicalHash(subBody);
  expect((await verifyProofOnchain(substituted, trust)).ok).toBe(false);
  const consent = structuredClone(raw);
  consent.consents.pop();
  expect((await verifyProofBundle(consent)).ok).toBe(false);
  const unknown = await fetch(`${sb.baseUrl}/api/proof/bundles/no-such-flow`);
  expect(unknown.status).toBe(404);
});
