import { randomUUID } from "node:crypto";
import { type FlowData, openRecord } from "@travelpass/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startSandbox } from "./harness";

let sb: Awaited<ReturnType<typeof startSandbox>>;
let recordId: FlowData["recordId"];
let session: Record<string, unknown>;
beforeAll(async () => {
  sb = await startSandbox(8613);
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  const flow = sb.rt.store.getFlow(flowId);
  if (flow?.state !== "DONE") throw new Error(`privacy fixture did not settle: ${flow?.state}`);
  recordId = (flow.data as FlowData).recordId;
}, 120_000);
beforeEach(() => {
  session = sb.rt.store.session(recordId, "HANGANG-KR:originator") as Record<string, unknown>;
});
afterEach(() => {
  sb.rt.store.saveSession(recordId, "HANGANG-KR:originator", session);
});
afterAll(async () => {
  await sb?.stop();
});

describe("regulator disclosure integrity", () => {
  it("a verified record discloses only the selected record and logs the access", async () => {
    const result = await openRecord(sb.rt, sb.services.nodes, recordId, "test supervisor");
    expect(result.allChecksPass).toBe(true);
    expect(result.recordId).toBe(recordId);
    expect(JSON.stringify(result.originator)).toContain("Mirae Robotics");
    expect(sb.rt.store.regulatorAccessLog()[0].recordId).toBe(recordId);
  });

  for (const defect of ["screening", "authority", "missing-signature", "wrong-signer", "missing-session"] as const) {
    it(`${defect} prevents plaintext disclosure and logs a denial`, async () => {
      const modified = structuredClone(session);
      if (defect === "screening") (modified.originatorScreening as { verdict: string }).verdict = "REFUSE";
      if (defect === "authority")
        (modified.authority as { authority: { maxPerPaymentUsd: string } }).authority.maxPerPaymentUsd = "999.00";
      if (defect === "missing-signature") delete modified.beneficiarySignature;
      if (defect === "wrong-signer") modified.originatorSignature = modified.beneficiarySignature;
      if (defect === "missing-session")
        sb.rt.store.db
          .prepare("DELETE FROM tr_sessions WHERE record_id=? AND institution_id=?")
          .run(recordId, "HANGANG-KR:originator");
      else sb.rt.store.saveSession(recordId, "HANGANG-KR:originator", modified);
      await expect(openRecord(sb.rt, sb.services.nodes, recordId, "test supervisor")).rejects.toThrow(
        /disclosure|integrity/i,
      );
      const log = sb.rt.store.regulatorAccessLog()[0];
      expect(log).toMatchObject({ recordId, allChecksPass: false, outcome: "denied" });
      expect(JSON.stringify(log)).not.toMatch(/Mirae Robotics|Kowloon Data Labs/);
    });
  }

  it("a caller without the regulator credential receives no plaintext", async () => {
    const token = sb.rt.keys.tokens.regulator;
    sb.rt.keys.tokens.regulator = randomUUID();
    try {
      const response = await fetch(`${sb.baseUrl}/api/regulator/open`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ recordId }),
      });
      expect(response.status).toBe(401);
      expect(await response.text()).not.toMatch(/Mirae Robotics|Kowloon Data Labs/);
    } finally {
      sb.rt.keys.tokens.regulator = token;
    }
  });
});
