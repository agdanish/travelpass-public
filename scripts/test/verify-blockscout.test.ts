import { describe, expect, it } from "vitest";
import { succeeded, type VerifyDeps, verifyContract } from "../verify-blockscout";

/**
 * pnpm verify:blockscout (B2): a submission is not a verification. The script reports success only when Blockscout's
 * own GET /api/v2/smart-contracts/<address> answers is_verified: true, and fails on an HTTP error. No network: a fake
 * explorer answers.
 */
const EXPLORER = "https://explorer.example";
const ADDRESS = "0x00000000000000000000000000000000000000aa";
const silent = { ok: () => undefined, info: () => undefined, warn: () => undefined };

function explorer(o: { verifiedAfterPolls?: number; alreadyVerified?: boolean; postStatus?: number }) {
  const calls: string[] = [];
  let polls = 0;
  let submitted = false;
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url.replace(EXPLORER, "")}`);
    if (init?.method === "POST") {
      submitted = true;
      const status = o.postStatus ?? 200;
      return new Response(status === 200 ? '{"message":"Smart-contract verification started"}' : "Bad Request", {
        status,
      });
    }
    if (submitted) polls++;
    const verified =
      o.alreadyVerified === true || (submitted && o.verifiedAfterPolls !== undefined && polls >= o.verifiedAfterPolls);
    return new Response(JSON.stringify({ is_verified: verified }), { status: 200 });
  }) as typeof fetch;
  const deps: VerifyDeps = {
    explorer: EXPLORER,
    fetch: fake,
    sleep: async () => undefined,
    form: () => new FormData(),
    maxPolls: 5,
    log: silent,
  };
  return { deps, calls };
}

describe("verify:blockscout reports verified only when Blockscout says so", () => {
  it("polls after the submission until is_verified is true", async () => {
    const { deps, calls } = explorer({ verifiedAfterPolls: 3 });
    const r = await verifyContract(deps, "ComplianceLedger", ADDRESS, "0x");
    expect(r).toBe("verified");
    expect(succeeded(r)).toBe(true);
    expect(calls.filter((c) => c.startsWith("POST")).length).toBe(1);
    expect(calls.filter((c) => c === `GET /api/v2/smart-contracts/${ADDRESS}`).length).toBe(4); // pre-check + 3 polls
  });
  it("fails when the submission is accepted but the contract never becomes verified (bounded)", async () => {
    const { deps, calls } = explorer({});
    const r = await verifyContract(deps, "ComplianceLedger", ADDRESS, "0x");
    expect(r).toBe("not-verified-in-time");
    expect(succeeded(r)).toBe(false);
    expect(calls.length).toBe(1 + 1 + 5);
  });
  it("fails on an HTTP error instead of only warning", async () => {
    const { deps } = explorer({ postStatus: 422, verifiedAfterPolls: 1 });
    const r = await verifyContract(deps, "TravelPassRegistry", ADDRESS, "0x");
    expect(r).toBe("http-error");
    expect(succeeded(r)).toBe(false);
  });
  it("does not resubmit an already verified contract (idempotent stage retry)", async () => {
    const { deps, calls } = explorer({ alreadyVerified: true });
    expect(await verifyContract(deps, "TravelPassRegistry", ADDRESS, "0x")).toBe("already-verified");
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });
  it("treats an unreachable explorer as not verified", async () => {
    const { deps } = explorer({});
    deps.fetch = (async () => {
      throw new Error("ECONNRESET");
    }) as typeof fetch;
    expect(await verifyContract(deps, "TravelPassRegistry", ADDRESS, "0x")).toBe("http-error");
  });
});
