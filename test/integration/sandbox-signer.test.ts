import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addressOf, type EvmRole, type KeySet, parseEnvVars, sandboxKeySet } from "@travelpass/config";
import { ensureAnvilDeployment, type FlowData, Store, startNode, startSandboxSignerProcess } from "@travelpass/node";
import type { Address } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startAnvil } from "./harness";

/** The judge-facing sandbox (`pnpm demo`) signs only through a separate signer process (services/node/src/sandbox-signer.ts). */
let anvil: Awaited<ReturnType<typeof startAnvil>>;
let root: string;
let keys: KeySet;
let deployment: Awaited<ReturnType<typeof ensureAnvilDeployment>>;
const env = parseEnvVars({ HSP_MODE: "mock", APPROVAL_MODE: "auto", LEDGER_NETWORK: "anvil" });
beforeAll(async () => {
  anvil = await startAnvil(18741);
  root = mkdtempSync(join(tmpdir(), "travelpass-sandbox-signer-"));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "");
  keys = sandboxKeySet();
  deployment = await ensureAnvilDeployment({ keys, rpcUrl: anvil.url, baseUrl: "http://localhost:4000", root });
}, 120_000);
afterAll(() => anvil?.stop());

const publicAddresses = () =>
  Object.fromEntries(Object.entries(keys.evm).map(([r, k]) => [r, addressOf(k)])) as Record<EvmRole, Address>;
const withoutPayer = (): KeySet => ({
  ...keys,
  evm: Object.fromEntries(Object.entries(keys.evm).filter(([r]) => r !== "agentProcurement")) as KeySet["evm"],
});
const nodeOptions = {
  env,
  deployment: undefined as unknown as typeof deployment,
  port: 0,
  host: "127.0.0.1",
  ledgerRpcUrl: "",
  hsp: {
    mode: "mock" as const,
    options: { progression: { verifiedMs: 40, processingMs: 80, includedMs: 120, safeMs: 250 } },
  },
  approvalMode: "auto" as const,
  pollMs: 100,
};

describe("sandbox payer signer in its own process", () => {
  it("the coordinator holds no payer key; S1 signs only through the signer process; outage fails closed", async () => {
    const signer = await startSandboxSignerProcess({
      dataDir: root,
      keys,
      deployment,
      rpcUrl: anvil.url,
      principalSigner: publicAddresses().principalMirae,
    });
    const node = await startNode({
      ...nodeOptions,
      deployment,
      ledgerRpcUrl: anvil.url,
      settlement: { chainId: 31337, rpcUrl: anvil.url },
      keys: withoutPayer(),
      store: new Store(":memory:"),
      isolatedPayerSigner: signer.config,
      publicAddresses: publicAddresses(),
    });
    try {
      expect("agentProcurement" in node.rt.accounts).toBe(false);
      expect("agentProcurement" in node.rt.keys.evm).toBe(false);
      expect(node.services.payerSigner.kind).toBe("isolated-process");
      expect(signer.pid).not.toBe(process.pid);
      const { flowId } = node.services.runner.start("S1");
      await node.services.runner.done(flowId);
      const flow = node.rt.store.getFlow(flowId)!;
      expect(flow.state, (flow.data as FlowData).error).toBe("DONE");
      expect(
        (node.rt.store.events(flowId).find((e) => e.state === "SIGNED")?.data as { signer?: string })?.signer,
      ).toBe("isolated-process");
      expect((flow.data as FlowData).ownerApproval?.approval.signingDigest).toMatch(/^0x[0-9a-f]{64}$/);
      expect(signer.approvedCount()).toBe(1);
      const health = (await (await fetch(new URL("/health", signer.endpoint))).json()) as { issuedSignatures: number };
      expect(health.issuedSignatures).toBe(1);

      await signer.stop();
      node.rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");
      const second = node.services.runner.start("S1");
      await node.services.runner.done(second.flowId);
      const failed = node.rt.store.getFlow(second.flowId)!;
      // F2: with the signer down its chain audit cannot be read, so the record is not voided on a guess: the flow ends
      // (VOIDED/FAILED) or stays open, marked interrupted, with its intended void kept for the recovery sweep.
      const fd = failed.data as FlowData;
      if (["VOIDED", "FAILED"].includes(failed.state)) expect(fd.error).toContain("UNAVAILABLE");
      else expect(fd.interrupted && fd.pendingVoid?.detail).toContain("UNAVAILABLE");
      expect(node.rt.store.hspCalls(second.flowId).map((c) => c.tool)).not.toContain("submit_payment");
    } finally {
      await signer.stop();
      await node.close();
    }
  }, 180_000);
});
