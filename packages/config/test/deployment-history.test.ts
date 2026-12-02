import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { archiveDeployment, type Deployment, knownDeployments, writeDeployment } from "../src/deployments";

const dep = (ledger: string, block: number): Deployment => ({
  chainId: 133,
  registry: `0x${"1".repeat(40)}`,
  ledger,
  mockUsdc: null,
  deployer: `0x${"2".repeat(40)}`,
  regulator: `0x${"3".repeat(40)}`,
  deployBlock: block,
  gitCommit: "test",
  deployedAt: "2026-11-27T00:00:00.000Z",
  txs: { registry: `0x${"a".repeat(64)}`, ledger: `0x${"b".repeat(64)}`, mockUsdc: null },
});

describe("deployment history keeps historical proof anchors", () => {
  it("archives the superseded deployment once and lists current plus archived anchors", () => {
    const root = mkdtempSync(join(tmpdir(), "tp-deploy-"));
    const oldLedger = `0x${"4".repeat(40)}`;
    writeDeployment(dep(oldLedger, 1), root);
    const archived = archiveDeployment(133, root);
    expect(archived).toContain(`133-${oldLedger}.json`);
    writeDeployment(dep(`0x${"5".repeat(40)}`, 2), root);
    // Re-archiving the new deployment does not touch the old archive.
    archiveDeployment(133, root);
    expect(JSON.parse(readFileSync(archived as string, "utf8")).deployBlock).toBe(1);
    const known = knownDeployments(133, root).map((k) => k.deployment.ledger);
    expect(known[0]).toBe(`0x${"5".repeat(40)}`);
    expect(known).toContain(oldLedger);
    expect(knownDeployments(177, root)).toEqual([]);
    expect(archiveDeployment(177, root)).toBeNull();
  });
});
