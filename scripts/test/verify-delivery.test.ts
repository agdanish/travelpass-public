import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDelivery } from "../../services/node/src/delivery";

describe("standalone delivery verification", () => {
  it("verifies the received artifact against an independently supplied commitment and rejects tampering", () => {
    const dir = mkdtempSync(join(tmpdir(), "travelpass-delivery-"));
    try {
      const artifact = createDelivery(
        { sku: "fictional", payerFlowId: "flow", paymentRequestId: "request" },
        { rows: [1] },
      );
      const artifactFile = join(dir, "artifact.json");
      const commitmentFile = join(dir, "commitment.json");
      writeFileSync(artifactFile, JSON.stringify(artifact));
      writeFileSync(
        commitmentFile,
        JSON.stringify({
          sku: artifact.sku,
          payerFlowId: artifact.payerFlowId,
          paymentRequestId: artifact.paymentRequestId,
          contentHash: artifact.contentHash,
        }),
      );
      const run = () =>
        spawnSync(process.execPath, ["--import", "tsx", "scripts/verify-delivery.ts", artifactFile, commitmentFile], {
          encoding: "utf8",
          timeout: 10_000,
        });
      const valid = run();
      expect(valid.status, valid.stderr).toBe(0);
      expect(JSON.parse(valid.stdout).status).toBe("integrity-verified");
      writeFileSync(artifactFile, JSON.stringify({ ...artifact, content: { rows: [2] } }));
      expect(run().status).toBe(1);
      writeFileSync(commitmentFile, "{}");
      expect(run().status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
