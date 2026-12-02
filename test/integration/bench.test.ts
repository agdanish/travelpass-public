import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, runBench } from "../../scripts/lib/bench";

/** Recorded mainnet fee inputs: private funding research, withheld from the sanitized public export. */
const FEE_INPUTS = resolve(import.meta.dirname, "../../docs/research/funding/hsk-mainnet-budget-2026-11-28-t76.json");

/** Reduced `pnpm bench` configuration so the benchmark script cannot rot. Local anvil + mock HSP, free ports only. */
describe("benchmark script (reduced configuration)", () => {
  it("measures throughput, stages, signer safety, proof, recovery and gas", async () => {
    const r = await runBench(
      {
        ...DEFAULT_CONFIG,
        sequential: 1,
        concurrency: [2],
        isolatedSequential: 2,
        isolatedConcurrent: 2,
        signerDuplicates: 2,
        proofIterations: 1,
        recoveryIterations: 1,
        lowMemory: false,
      },
      () => undefined,
    );
    expect(r.environment.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(r.inProcess?.sequential.settled).toBe(1);
    expect(r.inProcess?.concurrent[0]?.settled).toBe(2);
    expect(r.inProcess?.anchorRecovery.outcomes).toEqual(["dry-run->anchored (ledger Settled)"]);
    expect(r.isolated?.sequential.settled).toBe(2);
    expect(r.isolated?.proof?.allOfflineOk).toBe(true);
    expect(r.isolated?.proof?.allOnchainOk).toBe(true);
    // Signer safety must hold under concurrent duplicated requests and a budget that fits one payment.
    expect(r.signer?.allAssertionsHold, JSON.stringify(r.signer?.assertions)).toBe(true);
    expect(r.signer?.issuedSignatures).toBe(1);
    const gas = r.gasFromReceipts.byKind as Record<string, { samples: number }>;
    for (const k of ["attest", "settle", "void"]) expect(gas[k]?.samples).toBeGreaterThan(0);
    if (existsSync(FEE_INPUTS))
      expect(r.costModel.perPath?.["settled payment (attest + settle)"]?.gas).toBeGreaterThan(0);
    // Public export: no recorded price, so nothing is priced and the report says why (measured gas is still reported).
    else
      expect(r.costModel).toMatchObject({
        perPath: null,
        unavailable: expect.stringMatching(/private funding research/),
        measuredGasUsed: { attest: expect.any(Number), settle: expect.any(Number) },
      });
  }, 240_000);
});
