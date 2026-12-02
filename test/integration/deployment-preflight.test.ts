import { deploymentPreflight } from "@travelpass/chain";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startSandbox } from "./harness";

let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(18679);
});
afterAll(async () => {
  await sb?.stop();
});
it("deployment preflight measures actual creation gas without signing, funding or sending a transaction", async () => {
  const pub = sb.rt.ledger.pub;
  const deployer = sb.rt.address("deployer");
  const before = await pub.getTransactionCount({ address: deployer, blockTag: "pending" });
  const report = await deploymentPreflight(pub, {
    expectedChainId: sb.rt.ledger.chainId,
    deployer,
    regulator: sb.rt.address("regulator"),
  });
  expect(report.writePerformed).toBe(false);
  expect(report.gasStatus).toBe("estimated");
  expect(BigInt(report.registryGas ?? "0")).toBeGreaterThan(0n);
  expect(BigInt(report.ledgerGas ?? "0")).toBeGreaterThan(0n);
  expect(await pub.getTransactionCount({ address: deployer, blockTag: "pending" })).toBe(before);
  expect(await pub.getCode({ address: report.predictedRegistry })).toBeUndefined();
  await expect(
    deploymentPreflight(pub, {
      expectedChainId: sb.rt.ledger.chainId + 1,
      deployer,
      regulator: sb.rt.address("regulator"),
    }),
  ).rejects.toThrow("network mismatch");
});
