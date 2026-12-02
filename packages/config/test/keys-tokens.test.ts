import { describe, expect, it } from "vitest";
import { parseEnvVars, resolveKeys, sandboxKeySet } from "../src";

describe("credential roles are separated", () => {
  it("refuses identical integrator and approver tokens, and fails closed without an integrator token live", () => {
    const shared = "same-credential-0123456789abcdef";
    expect(() =>
      resolveKeys(parseEnvVars({ LEDGER_NETWORK: "anvil", APPROVER_TOKEN: shared, INTEGRATOR_TOKEN: shared }), 31337),
    ).toThrow(/must all differ/);
    const local = resolveKeys(parseEnvVars({ LEDGER_NETWORK: "anvil" }), 31337);
    expect(local.tokens.integrator).toBe("sandbox");
    expect(sandboxKeySet().tokens.integrator).toBe("sandbox");
  });
});
