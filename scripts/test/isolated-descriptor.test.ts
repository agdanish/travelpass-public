import { sandboxKeySet } from "@travelpass/config";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { buildIsolatedDescriptor } from "../lib/isolated-descriptor";

const deployment = {
  chainId: 133,
  registry: "0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9",
  ledger: "0x5442BB241037057Ea47B2D5f1512413857C1e53d",
  mockUsdc: null,
  deployer: "0xC95C3D64F912B31f1C3c11C5fA69648F39Bf5cbf",
  regulator: "0x753262c42B791f83Db8F66c0907CD479193971a3",
  deployBlock: 36209303,
  gitCommit: "d9090db",
  deployedAt: "2026-11-25T11:14:27.006Z",
  txs: { registry: `0x${"1".repeat(64)}`, ledger: `0x${"2".repeat(64)}`, mockUsdc: null },
};
const keys = () => {
  const k = sandboxKeySet();
  for (const r of Object.keys(k.evm) as (keyof typeof k.evm)[]) k.evm[r] = generatePrivateKey();
  return k;
};

describe("isolated public descriptor builder", () => {
  it("emits a schema-valid testnet descriptor with a payer-signer endpoint and no secret", () => {
    const k = keys();
    const d = buildIsolatedDescriptor({ deployment: deployment as never, keys: k, settlementChainId: 11155111 });
    expect(d.payerSigner?.endpoint).toBe("http://127.0.0.1:4103/");
    expect(d.vendorSigner?.endpoint).toBe("http://127.0.0.1:4104/");
    expect(d.settlement.chainId).toBe(11155111);
    const text = JSON.stringify(d).toLowerCase();
    for (const secret of Object.values(k.evm)) expect(text).not.toContain(secret.slice(2).toLowerCase());
  });
  it("refuses anvil, unpinned settlement chains and colliding ports", () => {
    const k = keys();
    expect(() =>
      buildIsolatedDescriptor({
        deployment: { ...deployment, chainId: 31337 } as never,
        keys: k,
        settlementChainId: 31337,
      }),
    ).toThrow();
    expect(() => buildIsolatedDescriptor({ deployment: deployment as never, keys: k, settlementChainId: 1 })).toThrow();
    expect(() =>
      buildIsolatedDescriptor({
        deployment: deployment as never,
        keys: k,
        settlementChainId: 11155111,
        ports: { coordinator: 4000, hangang: 4000, harbour: 4102, signer: 4103 },
      }),
    ).toThrow();
  });
});
