import { describe, expect, it } from "vitest";
import { assertSignerTopology } from "../src/index";

const base = { separateSigner: false, holdsPayerKey: true, allowInProcessSigner: false };
describe("signer topology gate", () => {
  it("allows the in-process signer only on the local sandbox", () => {
    expect(() => assertSignerTopology({ ...base, ledgerChainId: 31337, hspMode: "mock" })).not.toThrow();
    for (const t of [
      { ledgerChainId: 133, hspMode: "mcp" },
      { ledgerChainId: 177, hspMode: "mcp" },
      { ledgerChainId: 31337, hspMode: "mcp" },
      { ledgerChainId: 133, hspMode: "mock" },
    ])
      expect(() => assertSignerTopology({ ...base, ...t })).toThrow(/in-process payer signer/);
  });
  it("accepts the separate signer anywhere, and an explicit operator opt-in", () => {
    expect(() =>
      assertSignerTopology({ ...base, separateSigner: true, holdsPayerKey: false, ledgerChainId: 177, hspMode: "mcp" }),
    ).not.toThrow();
    expect(() =>
      assertSignerTopology({ ...base, allowInProcessSigner: true, ledgerChainId: 133, hspMode: "mcp" }),
    ).not.toThrow();
    expect(() =>
      assertSignerTopology({ ...base, holdsPayerKey: false, ledgerChainId: 31337, hspMode: "mock" }),
    ).toThrow(/No payer signer/);
  });
});
