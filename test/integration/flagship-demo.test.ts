import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyProofBundle } from "@travelpass/core";
import { describe, expect, it } from "vitest";

/** The flagship command a reviewer runs (`pnpm demo:isolated --once --proof-out`), end to end in its own process. */
describe("flagship demonstration", () => {
  it("runs S1 through the isolated topology and exports a v4 proof that passes every independent check", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "travelpass-flagship-")), "proof.json");
    const r = spawnSync(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "scripts/demo-isolated.ts", "--once", "--proof-out", out],
      {
        encoding: "utf8",
        timeout: 240_000,
      },
    );
    expect(r.status, `${r.stdout}\n${r.stderr}`.slice(-2000)).toBe(0);
    const verification = JSON.parse(readFileSync(`${out}.verification.json`, "utf8")) as {
      ok: boolean;
      assurance: string;
      ownerApproval: { source: string; present: boolean };
      checks: { id: string; ok: boolean }[];
    };
    expect(verification.ok).toBe(true);
    // F5: the principal-signed mandate commits to the owner approver, so the approval cannot be silently omitted.
    expect(verification.assurance).toBe("full");
    expect(verification.ownerApproval).toMatchObject({ source: "principal-signed-mandate", present: true });
    for (const id of [
      "owner-approval-commitment",
      "trusted-owner-approver",
      "ledger-version",
      "ledger-countersigned-settlement",
      "observed-block-bound",
    ])
      expect(verification.checks.find((c) => c.id === id)?.ok, id).toBe(true);
    const bundle = JSON.parse(readFileSync(out, "utf8"));
    expect(bundle.v).toBe(4);
    expect((await verifyProofBundle(bundle)).ok).toBe(true);
  }, 300_000);
});
