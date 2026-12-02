import { expect, it } from "vitest";
import {
  ANVIL_ID,
  EVM_ROLES,
  HSK_MAINNET_ID,
  parseEnvVars,
  resolveKeys,
  sandboxKeySet,
  TOKEN_ROLES,
} from "../src/index";

it("coordinator resolution omits both institution credentials and rejects accidental loading", () => {
  const keys = resolveKeys(parseEnvVars({}), ANVIL_ID, "coordinator");
  expect(Object.keys(keys.evm)).not.toContain("instHangang");
  expect(Object.keys(keys.evm)).not.toContain("instHarbour");
  expect(Object.keys(keys.x25519)).toEqual(["REGULATOR"]);
  expect(() =>
    resolveKeys(parseEnvVars({ INST_HANGANG_PK: sandboxKeySet().evm.instHangang }), ANVIL_ID, "coordinator"),
  ).toThrow("must not contain");
});
it("public-network coordinator has no sandbox fallback and refuses publicly known keys", () => {
  expect(() => resolveKeys(parseEnvVars({}), HSK_MAINNET_ID, "coordinator")).toThrow("Missing keys");
  const keys = sandboxKeySet();
  const raw: Record<string, string> = Object.fromEntries(
    Object.entries(EVM_ROLES)
      .filter(([role]) => !["instHangang", "instHarbour", "deployer"].includes(role))
      .map(([role, name]) => [name, keys.evm[role as keyof typeof keys.evm]]),
  );
  for (const name of Object.values(TOKEN_ROLES)) raw[name] = "test-only-token-value";
  raw.X25519_REGULATOR_SK = keys.x25519.REGULATOR;
  expect(() => resolveKeys(parseEnvVars(raw), HSK_MAINNET_ID, "coordinator")).toThrow("public sandbox key");
});

it("a live coordinator cannot load the registry deployment administrator", () => {
  expect(() =>
    resolveKeys(parseEnvVars({ DEPLOYER_PK: sandboxKeySet().evm.deployer }), HSK_MAINNET_ID, "coordinator"),
  ).toThrow("registry admin");
});
