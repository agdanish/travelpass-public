import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import { publicClientFor, settlementClientSet } from "@travelpass/chain";
import { ANVIL_ID, IsolatedDeploymentSchema, isIsolatedLoopbackUrl } from "@travelpass/config";
import { type Approval, TERMINAL_STATES } from "@travelpass/core";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { type PendingApproval, signOwnerApproval } from "../services/node/src/payer-signer";
import { verifyProofOnchain } from "../services/node/src/proof-verifier";
import { arg } from "./lib";

/**
 * SIMULATED owner approval device for the LOCAL-ANVIL separated topology only (deploy/compose.yaml). It holds the
 * owner's approval key and the coordinator APPROVER token, and nothing else. It starts one scenario, answers the
 * coordinator's approvals (only when every check is green) and the payer signer's exact-digest approval, waits for a
 * terminal state, then verifies the proof bundle independently against the chain as a reviewer would.
 *
 *   tsx scripts/topology-owner.ts --descriptor world.json --approver approver/.env.local \
 *     --approver-token coordinator-approver/.env.local --coordinator http://127.0.0.1:14000/ \
 *     --signer http://127.0.0.1:14103/ --idempotency-key s1-a --expect done|refused [--timeout 240]
 *
 * Refuses any non-anvil descriptor: on a live host the owner approves by hand (coordinator:approve, signer:approve).
 * Prints one JSON summary; no credential is printed.
 */
const secretFile = (file: string | undefined) => {
  if (!file || basename(file) !== ".env.local") throw new Error("credentials must be in their own .env.local");
  if (process.platform !== "win32" && statSync(file).mode & 0o077)
    throw new Error("credential file must have mode 600");
  return parseEnv(readFileSync(file, "utf8"));
};

async function main() {
  const descriptor = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(arg("descriptor") ?? "", "utf8")));
  if (descriptor.deployment.chainId !== ANVIL_ID) throw new Error("simulated owner device is anvil-only");
  const owner = privateKeyToAccount(
    z
      .object({ OWNER_APPROVER_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/) })
      .strict()
      .parse(secretFile(arg("approver"))).OWNER_APPROVER_KEY as Hex,
  );
  const token = z
    .object({ APPROVER_TOKEN: z.string().min(16) })
    .strict()
    .parse(secretFile(arg("approver-token"))).APPROVER_TOKEN;
  const coordinator = arg("coordinator") ?? descriptor.coordinatorUrl;
  const signer = arg("signer") ?? descriptor.payerSigner?.endpoint ?? "";
  if (!isIsolatedLoopbackUrl(coordinator, "/") || !isIsolatedLoopbackUrl(signer, "/"))
    throw new Error("coordinator and signer must be reached on this device's loopback");
  const expect = arg("expect") ?? "done";
  const key = arg("idempotency-key") ?? "topology-s1";
  const deadline = Date.now() + Number(arg("timeout") ?? "240") * 1000;
  const authed = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const json = async <T>(url: URL, init?: RequestInit) => {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    return { ok: r.ok, status: r.status, body: (await r.json()) as T };
  };
  const c = (path: string) => new URL(path, coordinator);
  const s = (path: string) => new URL(path, signer);
  const signerBefore = (await json<{ issuedSignatures: number }>(s("/health"))).body.issuedSignatures;

  const started = await json<{ flowId?: string; error?: string }>(c("/api/flows"), {
    method: "POST",
    headers: { ...authed, "idempotency-key": key },
    body: JSON.stringify({ scenario: "S1" }),
  });
  if (!started.ok || !started.body.flowId) throw new Error(`could not start S1 (HTTP ${started.status})`);
  const flowId = started.body.flowId;
  const decisions: { kind: string; action: string }[] = [];
  const ownerApprovals: string[] = [];
  let flow = { state: "", reason: null as string | null };
  while (Date.now() < deadline) {
    flow = (await json<typeof flow>(c(`/api/flows/${flowId}`))).body;
    if ((TERMINAL_STATES as readonly string[]).includes(flow.state)) break;
    const pending = (await json<Approval[]>(c("/api/approvals?status=pending"))).body.filter(
      (a) => a.flowId === flowId,
    );
    for (const a of pending) {
      const action = a.shown.checks.every((check) => check.ok) ? "approve" : "decline";
      const r = await json(c(`/api/approvals/${a.id}/${action}`), {
        method: "POST",
        headers: authed,
        body: JSON.stringify({ via: "terminal" }),
      });
      decisions.push({ kind: a.kind, action: r.ok ? action : `${action}-refused` });
    }
    const atSigner = await json<PendingApproval[]>(s("/pending")).catch(() => ({ ok: false, body: [] }));
    for (const p of atSigner.ok ? atSigner.body : []) {
      if (ownerApprovals.includes(p.signingDigest) || p.recordId === undefined) continue;
      const approval = {
        signingDigest: p.signingDigest,
        preparationHash: p.preparationHash,
        recordId: p.recordId,
        payer: p.payer as Address,
        to: p.to as Address,
        value: p.value,
        expiresAt: String(Math.min(Number(p.validBefore), Math.floor(Date.now() / 1000) + 300)),
      };
      const signature = await signOwnerApproval(owner, approval, { settlementChainId: p.chainId, token: p.token });
      const r = await json(s("/approvals"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approval, signature }),
      });
      if (r.ok) ownerApprovals.push(p.signingDigest);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const signerAfter = await json<{ issuedSignatures: number }>(s("/health"));
  const summary: Record<string, unknown> = {
    flowId,
    state: flow.state,
    reason: flow.reason,
    coordinatorDecisions: decisions,
    ownerSignerApprovals: ownerApprovals.length,
    signaturesIssued: signerAfter.body.issuedSignatures - signerBefore,
  };
  let ok: boolean;
  if (expect === "done") {
    const bundle = (await json<Record<string, unknown>>(c(`/api/proof/bundles/${flowId}`))).body;
    const trust = {
      principalSigner: descriptor.addresses.principalMirae as Address,
      ownerApprover: owner.address,
      ledger: {
        chainId: descriptor.deployment.chainId,
        registry: descriptor.deployment.registry as Address,
        address: descriptor.deployment.ledger as Address,
        pub: publicClientFor(ANVIL_ID, descriptor.ledgerRpcUrl),
      },
      settlement: (() => {
        const set = settlementClientSet(ANVIL_ID, [descriptor.settlement.rpcUrl]);
        return { chainId: ANVIL_ID, pub: set.pub, sources: set.sources };
      })(),
    };
    const verified = await verifyProofOnchain(bundle, trust);
    const tampered = structuredClone(bundle) as { preparation?: { payTo?: string } };
    if (tampered.preparation) tampered.preparation.payTo = "0x000000000000000000000000000000000000dEaD";
    const rejected = !(await verifyProofOnchain(tampered, trust)).ok;
    const audit = (await json<{ ok: boolean; matched: unknown[]; unexplained: unknown[] }>(s("/audit"))).body;
    Object.assign(summary, {
      proof: {
        ok: verified.ok,
        checks: verified.checks.length,
        passed: verified.checks.filter((x) => x.ok).length,
        failed: verified.checks.filter((x) => !x.ok).map((x) => x.id),
      },
      tamperedProofRejected: rejected,
      spendingAudit: { ok: audit.ok, matched: audit.matched.length, unexplained: audit.unexplained.length },
    });
    ok = flow.state === "DONE" && verified.ok && rejected && audit.ok && audit.unexplained.length === 0;
  } else {
    // Safe failure: the flow ends without a payment signature when a required role is down.
    ok =
      flow.state !== "DONE" &&
      (TERMINAL_STATES as readonly string[]).includes(flow.state) &&
      summary.signaturesIssued === 0;
  }
  console.log(JSON.stringify({ ok, expect, ...summary }));
  if (!ok) process.exitCode = 1;
}
void main().catch((error: Error & { issues?: { path: PropertyKey[] }[] }) => {
  const reason = error.issues
    ? `invalid fields ${error.issues.map((i) => i.path.join(".")).join(", ")}`
    : error.message.split("\n")[0].slice(0, 200);
  console.log(JSON.stringify({ ok: false, error: reason }));
  process.exitCode = 1;
});
