import type { FlowData } from "@travelpass/node";
import { signOwnerApproval } from "@travelpass/node";
import type { Address, Hex } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";

/**
 * Approval-to-settlement lifecycle in the isolated topology (separate institution, payer-signer and vendor-signer
 * processes; anvil; mock HSP). Reproduces the live sequence of 1 Dec: the owner's approval is ACCEPTED by the signer
 * (it prints "Approval accepted"), but the signer's next full verification (which reads the settlement/ledger chain)
 * hits a transient dependency failure. The flow must not be voided: the approval persists, the coordinator retries,
 * and the payment completes exactly once.
 */
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  await sb?.stop();
  sb = undefined;
});

type Pending = {
  signingDigest: Hex;
  preparationHash: Hex;
  recordId: Hex;
  payer: Address;
  to: Address;
  value: string;
  chainId: number;
  token: Address;
};
const get = async <T>(path: string) => (await (await fetch(new URL(path, sb?.signerEndpoint))).json()) as T;

async function waitFor<T>(what: string, read: () => Promise<T | undefined>, ms = 90_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const v = await read().catch(() => undefined);
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function ownerApprove(p: Pending) {
  if (!sb) throw new Error("no sandbox");
  const approval = {
    signingDigest: p.signingDigest,
    preparationHash: p.preparationHash,
    recordId: p.recordId,
    payer: p.payer,
    to: p.to,
    value: p.value,
    expiresAt: String(Math.floor(Date.now() / 1000) + 300),
  };
  const signature = await signOwnerApproval(sb.ownerApprover, approval, {
    settlementChainId: p.chainId,
    token: p.token,
  });
  return fetch(new URL("/approvals", sb.signerEndpoint), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approval, signature }),
  });
}

describe("approval accepted, then a transient dependency failure at the signer", () => {
  it("does not void the flow: the signer client retries, the approval persists, and the payment completes once", async () => {
    sb = await startIsolatedSandbox({}, { ownerApproval: "none" });
    const { flowId } = sb.services.runner.start("S1");
    const pending = await waitFor("the signer's pending request", async () => {
      const list = await get<Pending[]>("/pending");
      return list[0];
    });
    // The chain the signer verifies against stalls; accepting an approval needs no chain read, so the owner approves
    // and the signer prints "Approval accepted" (HTTP 200, accepted: true) while its next verification hangs for
    // longer than the coordinator's 30 s transport timeout for one signing request.
    const resume = sb.stallChain();
    const accepted = await ownerApprove(pending);
    expect(accepted.status).toBe(200);
    expect(((await accepted.json()) as { accepted: boolean }).accepted).toBe(true);
    await new Promise((r) => setTimeout(r, 36_000));
    resume();
    await sb.services.runner.done(flowId);
    const flow = sb.rt.store.getFlow(flowId);
    const data = flow?.data as FlowData;
    expect(flow?.state, data?.error).toBe("DONE");
    const events = sb.rt.store.events(flowId);
    expect(events.some((e) => e.state === "SIGNED")).toBe(true);
    expect(events.some((e) => e.state === "VOIDED")).toBe(false);
    // Exactly one authorization was issued and exactly one payment was submitted.
    const health = await get<{ issuedSignatures: number; refusals: string[] }>("/health");
    expect(health.issuedSignatures).toBe(1);
    expect(
      sb.rt.store
        .hspCalls(flowId)
        .map((c) => c.tool)
        .filter((t) => t === "submit_payment"),
    ).toHaveLength(1);
  }, 240_000);

  it("with no retry window the same stall fails closed: the flow is voided, nothing is finalized or submitted", async () => {
    sb = await startIsolatedSandbox({}, { ownerApproval: "none" });
    const signer = sb.services.payerSigner as unknown as { unavailableGraceMs: number };
    signer.unavailableGraceMs = 0; // no retry window at all: the very first transport failure must fail closed
    const { flowId } = sb.services.runner.start("S1");
    const pending = await waitFor("the signer's pending request", async () => (await get<Pending[]>("/pending"))[0]);
    const resume = sb.stallChain();
    expect((await ownerApprove(pending)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 36_000));
    resume();
    await sb.services.runner.done(flowId);
    const flow = sb.rt.store.getFlow(flowId);
    expect(["VOIDED", "FAILED"]).toContain(flow?.state);
    expect((flow?.data as FlowData | undefined)?.error).toContain("UNAVAILABLE");
    expect(sb.rt.store.events(flowId).some((e) => e.state === "SIGNED")).toBe(false);
    expect(sb.rt.store.hspCalls(flowId).map((c) => c.tool)).not.toContain("finalize_payment");
  }, 240_000);
});
