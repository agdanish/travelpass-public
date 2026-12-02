import type { FlowData } from "@travelpass/node";
import type { Hex } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";

/**
 * The 1 Dec coordinator crash: a flow ends in failure while the originator institution does not answer, so voiding
 * the cleared record times out INSIDE the failure handler. That used to be an unhandled rejection and killed the
 * coordinator process, leaving a signed-or-pending flow unreconciled. Now the process survives, the flow stays open
 * and marked, and recovery finishes it from the ledger and the signer's independent audit: the void that timed out
 * but landed is adopted (never repeated), and no signature or payment happens.
 */
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await sb?.stop();
  sb = undefined;
});

const waitFor = async <T>(what: string, read: () => Promise<T | undefined>, ms = 90_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const v = await read().catch(() => undefined);
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${what}`);
};

describe("coordinator failure handling and restart recovery", () => {
  it("an institution timeout during voidFlow does not crash the coordinator; recovery adopts the landed void exactly once", async () => {
    sb = await startIsolatedSandbox({}, { ownerApproval: "none" });
    const unhandled: unknown[] = [];
    const onUnhandled = (r: unknown) => unhandled.push(r);
    process.on("unhandledRejection", onUnhandled);
    try {
      (sb.services.payerSigner as unknown as { unavailableGraceMs: number }).unavailableGraceMs = 0;
      const { flowId } = sb.services.runner.start("S1");
      await waitFor("the signer's pending request", async () => {
        const list = (await (await fetch(new URL("/pending", sb?.signerEndpoint))).json()) as unknown[];
        return list[0];
      });
      // The originator institution stops answering, then the payer signer goes away: the sign step fails, the flow
      // must be voided, and the void command to the stalled institution times out (30 s).
      // F2: a cleared record is voided only on settlement-chain evidence. Nothing was signed here, so the signer's audit
      // would answer "never-issued"; it is supplied while the signer is down so that the void, the subject of this test,
      // is attempted. Without evidence the flow is held instead (covered by signer-boundary.test.ts "signer outage").
      const signer = sb.services.payerSigner as unknown as { authorizationStatus: (n: Hex) => Promise<string> };
      const evidence = vi.spyOn(signer, "authorizationStatus").mockResolvedValue("never-issued");
      const resume = sb.stallInstitution("HANGANG-KR");
      await sb.stopSigner();
      await sb.services.runner.done(flowId); // resolves: failure handling can no longer reject
      await new Promise((r) => setTimeout(r, 500));
      expect(unhandled, "failure handling must not leave an unhandled rejection").toHaveLength(0);
      const open = sb.rt.store.getFlow(flowId);
      expect(["VOIDED", "FAILED", "REFUSED", "DONE"]).not.toContain(open?.state);
      expect((open?.data as FlowData | undefined)?.interrupted?.handling).toMatch(/timeout/i);
      expect(evidence).toHaveBeenCalled();
      evidence.mockRestore(); // recovery below reads the restarted signer's real audit

      // The institution wakes up. The request the coordinator abandoned is gone, so the void lands only when something
      // executes it; here the institution executes it late (as a slow institution would), after the coordinator gave up.
      resume();
      const recordId = (open?.data as FlowData | undefined)?.recordId as Hex;
      const late = await sb.services.nodes["HANGANG-KR"].voidRecord(flowId, recordId, "EXPIRED");
      expect((await sb.rt.ledger.ledger.getRecord(recordId)).status).toBe("Voided");
      await sb.restartSigner();
      const swept = await sb.services.runner.recoverInterrupted();
      expect(swept.find((s) => s.id === flowId)?.action).toBe("voided-no-authorization");
      const done = sb.rt.store.getFlow(flowId);
      expect(done?.state).toBe("VOIDED");
      const voids = ((done?.data as FlowData | undefined)?.txs ?? []).filter((t) => t.kind === "void");
      expect(voids.map((t) => t.hash)).toEqual([late.hash]); // adopted from the ledger, not voided a second time
      expect(unhandled).toHaveLength(0);
      // Nothing was signed, finalized or submitted.
      const health = (await (await fetch(new URL("/health", sb.signerEndpoint))).json()) as {
        issuedSignatures: number;
      };
      expect(health.issuedSignatures).toBe(0);
      expect(sb.rt.store.hspCalls(flowId).map((c) => c.tool)).not.toContain("submit_payment");
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  }, 300_000);
});
