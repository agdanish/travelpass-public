import { describe, expect, it } from "vitest";
import { type MatrixRecord, runAutonomyMatrix } from "../../scripts/lib/autonomy-matrix";

/**
 * Autonomous procurement on the isolated local topology (anvil + mock HSP): the agent's advisory choice varies with
 * conditions, and deterministic controls refuse a wrong proposal before any signature.
 */
describe("autonomy matrix (key outcomes)", () => {
  it("chooses, negotiates and settles within bounds; deterministic controls refuse faulty or vetoed proposals", async () => {
    const records = await runAutonomyMatrix({
      only: ["best-value", "negotiated", "fault-denylisted", "fault-over-mandate", "vendor-reneges", "receiver-veto"],
    });
    const by = Object.fromEntries(records.map((r) => [r.id, r])) as Record<string, MatrixRecord>;
    for (const r of records) expect(r.pass, `${r.id}: ${JSON.stringify(r.outcome)}`).toBe(true);

    // Better quality beats a cheaper offer; the deny-listed vendor is excluded from the on-chain registry read.
    const best = by["best-value"];
    expect(best.agent?.decisionSource).toBe("advisor");
    expect(best.agent?.proposedOffer).toBe("kowloon:ev-battery-q4-2026");
    expect(best.agent?.candidates.find((c) => c.id.startsWith("shadow"))?.excludedBecause.join(" ")).toContain(
      "SANCTIONS_DEMO",
    );
    expect(best.agent?.wordingSource).toBe("deterministic");
    expect(best.institutions.exactPaymentConsents.sort()).toEqual(["HANGANG-KR", "HARBOUR-HK"]);
    expect(best.delivery).toMatchObject({ independentlyVerified: true, tamperedCopyRejected: true });
    expect(best.proof?.ok).toBe(true);

    // Negotiation settles at the exact agreed amount.
    const neg = by.negotiated;
    expect(neg.agent?.agreedUsd).toBe("0.42");
    expect(neg.settlement).toMatchObject({ verifiedOnChain: true, orderUsd: "0.42" });

    // Deterministic refusals: nothing signed, nothing finalized or submitted to HSP.
    for (const id of ["fault-denylisted", "fault-over-mandate", "vendor-reneges", "receiver-veto"]) {
      expect(by[id].signatureIssued, id).toBe(false);
      expect(by[id].hspCalls, id).toEqual({ finalize: false, submit: false });
    }
    expect(by["fault-denylisted"].agent?.decisionSource).toBe("fault-injection");
    expect(by["receiver-veto"].institutions.refusal?.by).toBe("HARBOUR-HK");
  }, 240_000);
});
