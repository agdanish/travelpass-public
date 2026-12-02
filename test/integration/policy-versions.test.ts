import type { FlowData } from "@travelpass/node";
import { afterEach, describe, expect, it } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";
import { institutionPolicyHashOf } from "../../scripts/lib/policy-hash";
import { defaultInstitutionPolicy } from "../../services/node/src/institution-context";

/** A41: the receiving institution (separate process) applies the policy version in force and binds its hash. */
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  await sb?.stop();
  sb = undefined;
});
const hour = 3_600_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();
async function run() {
  const { flowId } = sb!.services.runner.start("S1");
  await sb!.services.runner.done(flowId);
  const row = sb!.rt.store.getFlow(flowId)!;
  return { row, data: row.data as FlowData };
}

describe("versioned, effective-dated receiving-institution policy", () => {
  it("a superseded strict version no longer applies; the version in force is applied and bound into consent", async () => {
    const v1 = {
      ...defaultInstitutionPolicy(),
      version: "HK-2026-11",
      maxPaymentUsd: "0.40",
      effectiveUntil: iso(-hour),
    };
    const v2 = {
      ...defaultInstitutionPolicy(),
      version: "HK-2026-12",
      maxPaymentUsd: "1.00",
      effectiveFrom: iso(-hour),
      institutionType: "custodian" as const,
      allowedPurposes: ["dataset"],
    };
    sb = await startIsolatedSandbox({}, {}, [v1, v2]);
    const { row, data } = await run();
    expect(row.state, data.error).toBe("DONE");
    const receiverConsent = data.authorization?.consents?.find((c) => c.institutionId.startsWith("0x484152424f5552"));
    expect(receiverConsent?.policyHash).toBe(institutionPolicyHashOf(v2));
  }, 180_000);

  it("a not-yet-effective relaxation does not apply early; a purpose outside the version in force is refused", async () => {
    const strict = {
      ...defaultInstitutionPolicy(),
      version: "HK-now",
      allowedPurposes: ["data-feed"],
      effectiveUntil: iso(hour),
    };
    const later = { ...defaultInstitutionPolicy(), version: "HK-later", effectiveFrom: iso(hour) };
    sb = await startIsolatedSandbox({}, {}, [strict, later]);
    const { row } = await run();
    expect(row.state).toBe("VOIDED");
    expect(sb.rt.store.events(row.id).some((e) => e.state === "SIGNED")).toBe(false);
  }, 180_000);
});
