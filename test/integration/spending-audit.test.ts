import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { mockUsdcAbi } from "@travelpass/chain";
import { HspError } from "@travelpass/hsp";
import type { SpendingAudit } from "@travelpass/node";
import { createTestClient, createWalletClient, type Hex, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";

/** Chain-authoritative cumulative spending reconciliation (local anvil + mock HSP only). */
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await sb?.stop();
  sb = undefined;
});
const get = async <T>(path: string) => (await (await fetch(new URL(path, sb!.signerEndpoint))).json()) as T;
async function run() {
  const { flowId } = sb!.services.runner.start("S1");
  await sb!.services.runner.done(flowId);
  return sb!.rt.store.getFlow(flowId) as NonNullable<ReturnType<NonNullable<typeof sb>["rt"]["store"]["getFlow"]>> & {
    data: { error?: string; prepared?: { tokenTotalRaw: string } };
  };
}
const rpc = () => sb!.descriptor.ledgerRpcUrl;

describe("independent cumulative spending audit from the settlement chain", () => {
  it("reconciles a settled payment, exports no signatures, and halts signing after an off-path debit", async () => {
    sb = await startIsolatedSandbox();
    const first = await run();
    expect(first.state, first.data.error).toBe("DONE");
    const issued = await get<Record<string, unknown>[]>("/issued");
    expect(issued).toHaveLength(1);
    expect(JSON.stringify(issued)).not.toMatch(/signature"/);
    const clean = await get<SpendingAudit>("/audit");
    expect(clean.ok).toBe(true);
    expect(clean.matched).toHaveLength(1);
    expect(clean.matched[0].valueRaw).toBe(first.data.prepared?.tokenTotalRaw);
    expect(Object.values(clean.onChainDebitRawByDay)).toEqual([first.data.prepared?.tokenTotalRaw]);

    // A second holder of the payer key (simulated by reading the signer's file) spends off-path.
    const key = parseEnv(readFileSync(join(sb.signerDir, ".env.local"), "utf8")).PAYER_KEY as Hex;
    const thief = privateKeyToAccount(key);
    await createTestClient({ mode: "anvil", chain: foundry, transport: http(rpc()) }).setBalance({
      address: thief.address,
      value: parseEther("1"),
    });
    const wallet = createWalletClient({ account: thief, chain: foundry, transport: http(rpc()) });
    await wallet.writeContract({
      address: sb.descriptor.settlement.token as Hex,
      abi: mockUsdcAbi,
      functionName: "transfer",
      args: [privateKeyToAccount(generatePrivateKey()).address, 1n],
    });
    const dirty = await get<SpendingAudit>("/audit");
    expect(dirty.ok).toBe(false);
    expect(dirty.unexplained).toHaveLength(1);
    expect(dirty.unexplained[0].valueRaw).toBe("1");
    const second = await run();
    expect(second.state).toBe("VOIDED");
    expect(second.data.error).toContain("OFF_PATH_SPEND");
    expect((await get<{ issuedSignatures: number }>("/health")).issuedSignatures).toBe(1);
  }, 180_000);

  it("retains capacity for an issued-but-unsubmitted authorization until chain time proves it expired unused", async () => {
    sb = await startIsolatedSandbox({}, { dailyBudgetRaw: 1_000_000n });
    vi.spyOn(sb.rt.hsp, "finalizePayment").mockRejectedValueOnce(new HspError("30043", "quote expired"));
    const first = await run();
    // F2: the signed authorization can still execute until validBefore, so the record is NOT voided yet: it stays open,
    // marked interrupted, with the intended void kept for the recovery sweep.
    expect(first.state).not.toBe("VOIDED");
    expect(["DONE", "FAILED", "REFUSED"]).not.toContain(first.state);
    const held = first.data as { interrupted?: unknown; pendingVoid?: { code: string; detail: string } };
    expect(held.interrupted).toBeDefined();
    expect(held.pendingVoid?.code).toBe("EXPIRED");
    expect(held.pendingVoid?.detail).toContain("quote expired after signing");
    expect(sb.rt.store.events(first.id).some((e) => e.state === "SIGNED")).toBe(true);
    const raw = first.data.prepared?.tokenTotalRaw as string;
    let h = await get<{ spentTodayRaw: string }>("/health");
    expect(h.spentTodayRaw).toBe(raw);
    // Conservative: a signature left the boundary with unknown fate, so the next payment cannot fit.
    const second = await run();
    expect(second.state).toBe("VOIDED");
    expect(second.data.error).toContain("BUDGET_EXCEEDED");
    let audit = await get<SpendingAudit>("/audit");
    expect(audit.outstanding).toHaveLength(1);
    expect(audit.outstanding[0].releasable).toBe(false);
    // While the authorization is live, the sweep must leave the held record untouched.
    const early = await sb.services.runner.recoverInterrupted();
    expect(early.find((r) => r.id === first.id)?.action).toBe("waiting-authorization-still-usable");
    expect(sb.rt.store.getFlow(first.id)?.state).toBe(first.state);
    // Advance the settlement chain's clock past validBefore; the authorization can now never execute.
    const test = createTestClient({ mode: "anvil", chain: foundry, transport: http(rpc()) });
    await test.increaseTime({ seconds: 4_000 });
    await test.mine({ blocks: 1 });
    audit = await get<SpendingAudit>("/audit");
    expect(audit.outstanding[0].releasable).toBe(true);
    expect(audit.outstanding[0].usedOnChain).toBe(false);
    h = await get<{ spentTodayRaw: string }>("/health");
    expect(h.spentTodayRaw).toBe("0");
    // Now the chain proves it dead: the sweep applies the kept void with its original reason.
    const late = await sb.services.runner.recoverInterrupted();
    expect(late.find((r) => r.id === first.id)?.action).toBe("voided-authorization-expired-unused");
    const voided = sb.rt.store.getFlow(first.id);
    expect(voided?.state).toBe("VOIDED");
    expect(sb.rt.store.events(first.id).some((e) => (e.detail ?? "").includes("quote expired after signing"))).toBe(
      true,
    );
  }, 180_000);

  it("keeps issued history, budget and audit window across a signer process restart", async () => {
    sb = await startIsolatedSandbox({}, { dailyBudgetRaw: 1_000_000n });
    const first = await run();
    expect(first.state, first.data.error).toBe("DONE");
    const before = await get<{ pid: number; spentTodayRaw: string; issuedSignatures: number }>("/health");
    await sb.restartSigner();
    const after = await get<{ pid: number; spentTodayRaw: string; issuedSignatures: number }>("/health");
    expect(after.pid).not.toBe(before.pid);
    expect(after.issuedSignatures).toBe(1);
    expect(after.spentTodayRaw).toBe(before.spentTodayRaw);
    const audit = await get<SpendingAudit>("/audit");
    expect(audit.ok).toBe(true);
    expect(audit.matched).toHaveLength(1);
    const second = await run();
    expect(second.state).toBe("VOIDED");
    expect(second.data.error).toContain("BUDGET_EXCEEDED");
  }, 180_000);
});
