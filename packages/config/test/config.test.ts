import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertWriteAllowed,
  chainInfo,
  containsSecret,
  explorerTxUrl,
  findPinnedToken,
  isLookalike,
  ledgerChainId,
  MULTICALL3,
  mockSettlementToken,
  PERMIT2,
  parseEnvVars,
  readDeployment,
  resolveKeys,
  sandboxKeySet,
  secretValues,
  settlementTokens,
  writeDeployment,
} from "../src/index";

describe("pinned networks and addresses (SDD §12.1)", () => {
  it("pins HSK mainnet/testnet and explorers", () => {
    expect(chainInfo(177)).toMatchObject({ rpcUrl: "https://mainnet.hsk.xyz", explorer: "https://hsk.blockscout.com" });
    expect(chainInfo(133).rpcUrl).toBe("https://testnet.hsk.xyz");
    expect(chainInfo(177).chain.id).toBe(177);
    expect(chainInfo(133).chain.id).toBe(133);
    expect(ledgerChainId("hsk-mainnet")).toBe(177);
    expect(ledgerChainId("anvil")).toBe(31337);
    expect(explorerTxUrl(177, "0xabc")).toBe("https://hsk.blockscout.com/tx/0xabc");
    expect(explorerTxUrl(31337, "0xabc")).toBeUndefined();
    expect(() => chainInfo(1)).toThrow(/Unsupported/);
  });

  it("pins tokens and never trusts look-alikes", () => {
    expect(MULTICALL3).toBe("0xcA11bde05977b3631167028862bE2a173976CA11");
    expect(PERMIT2).toBe("0x000000000022D473030F116dDEE9F6B43aC78BA3");
    const usdc = findPinnedToken(11155111, "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238");
    expect(usdc).toMatchObject({ decimals: 6, domainName: "USDC", domainVersion: "2", settlement: true });
    expect(findPinnedToken(421614, "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d")?.domainName).toBe("USD Coin");
    expect(settlementTokens(177)).toEqual([]);
    expect(isLookalike(177, "0xd4b119a794f660020b7445b1acc18b143e0a3e14")).toBe(true);
    expect(findPinnedToken(177, "0xD4B119A794f660020B7445b1ACC18B143e0a3E14")).toBeUndefined();
    expect(() => mockSettlementToken(177, "0x0000000000000000000000000000000000000001")).toThrow(/anvil/);
  });

  it("refuses mainnet writes without CONFIRM_MAINNET=yes", () => {
    expect(() => assertWriteAllowed(177, undefined)).toThrow(/CONFIRM_MAINNET/);
    expect(() => assertWriteAllowed(177, "true")).toThrow();
    expect(() => assertWriteAllowed(177, "yes")).not.toThrow();
    expect(() => assertWriteAllowed(133, undefined)).not.toThrow();
  });
});

describe("environment", () => {
  it("defaults to the sandbox and treats empty values as unset", () => {
    const env = parseEnvVars({ HSP_MODE: "", CONFIRM_MAINNET: "", DEPLOYER_PK: "" });
    expect(env).toMatchObject({ HSP_MODE: "mock", LEDGER_NETWORK: "anvil", APPROVAL_MODE: "interactive" });
    expect(env.HSP_MAX_RATE_SLIPPAGE_BPS).toBe(100);
    expect(env.DEPLOYER_PK).toBeUndefined();
  });

  it("gives readable errors", () => {
    expect(() => parseEnvVars({ APPROVAL_MODE: "auto", HSP_MODE: "mcp", HSP_MERCHANT_NAME: "TravelPass" })).toThrow(
      /APPROVAL_MODE=auto is only allowed with HSP_MODE=mock/,
    );
    expect(() => parseEnvVars({ HSP_MODE: "mcp" })).toThrow(/HSP_MERCHANT_NAME/);
    expect(() => parseEnvVars({ DEPLOYER_PK: "0x1234" })).toThrow(/DEPLOYER_PK/);
    expect(() => parseEnvVars({ HSP_MODE: "direct" })).toThrow(/HSP_MODE/);
  });
});

describe("keys", () => {
  it("uses public sandbox keys on anvil only", () => {
    const env = parseEnvVars({});
    const ks = resolveKeys(env, 31337);
    expect(ks.source).toBe("sandbox");
    expect(ks.evm.deployer).toBe(sandboxKeySet().evm.deployer);
    expect(() => resolveKeys(env, 133)).toThrow(/Missing keys/);
    const leaked = parseEnvVars({ DEPLOYER_PK: sandboxKeySet().evm.deployer });
    expect(() => resolveKeys(leaked, 177)).toThrow(/public sandbox key/);
  });
});

describe("deployments", () => {
  it("round-trips deployments/<chainId>.json", () => {
    const root = mkdtempSync(join(tmpdir(), "tp-"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "");
    expect(readDeployment(31337, root)).toBeNull();
    const d = {
      chainId: 31337,
      registry: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      ledger: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
      mockUsdc: null,
      deployer: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      regulator: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      deployBlock: 1,
      gitCommit: "abc",
      deployedAt: "2026-11-24T00:00:00.000Z",
      txs: { registry: `0x${"11".repeat(32)}`, ledger: `0x${"22".repeat(32)}`, mockUsdc: null },
    };
    writeDeployment(d, root);
    expect(readDeployment(31337, root)).toEqual(d);
    expect(() => writeDeployment({ ...d, registry: "0x12" }, root)).toThrow();
  });
});

describe("keys:generate (fillEnvSecrets)", () => {
  it("fills empty keys once, keeps comments, never overwrites", async () => {
    const { fillEnvSecrets } = await import("../src/keygen");
    const base =
      "HSP_MODE=mock\nDEPLOYER_PK=\nPRINCIPAL_MIRAE_PK=              # signs the mandate\nADMIN_TOKEN=keep-this-token-value\n";
    const first = fillEnvSecrets(base);
    expect(first.generated).toContain("DEPLOYER_PK");
    expect(first.generated).not.toContain("ADMIN_TOKEN");
    expect(first.text).toMatch(/^PRINCIPAL_MIRAE_PK=0x[0-9a-f]{64} {2}# signs the mandate$/m);
    expect(first.text).toContain("ADMIN_TOKEN=keep-this-token-value");
    expect(first.text).toMatch(/^X25519_REGULATOR_SK=0x[0-9a-f]{64}$/m);
    const second = fillEnvSecrets(first.text);
    expect(second.generated).toEqual([]);
    expect(second.text).toBe(first.text);
    const env = parseEnvVars(
      Object.fromEntries(
        first.text
          .split("\n")
          .filter((l) => l.includes("="))
          .map((l) => {
            const [k, ...rest] = l.split("=");
            return [k, rest.join("=").split("#")[0]?.trim()];
          }),
      ),
    );
    expect(resolveKeys(env, 177).source).toBe("env");
  });
});

describe("secret scan for proof:push", () => {
  const pk = `0x${"ab".repeat(32)}`;
  const envText = [
    `DEPLOYER_PK=${pk}`,
    "X25519_HANGANG_SK=c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0",
    "ADMIN_TOKEN=tok_1234567890abcdef",
    "SETTLEMENT_RPC_URL=https://eth-sepolia.example.com/v2/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    "HSP_MERCHANT_NAME=TravelPass",
    "HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/",
    "LLM_API_KEY=",
  ].join("\n");
  const secrets = secretValues(envText);

  it("collects keys, tokens and URL-embedded API keys - and nothing public", () => {
    expect(secrets).toContain("ab".repeat(32));
    expect(secrets).toContain("tok_1234567890abcdef");
    expect(secrets).toContain("abcdefghijklmnopqrstuvwxyz012345");
    expect(secrets.some((s) => s.includes("travelpass"))).toBe(false);
    expect(secrets.some((s) => s.includes("hashkeymerchant"))).toBe(false);
  });

  it("finds a leaked key regardless of case or 0x prefix, and passes clean text", () => {
    expect(containsSecret(`"signer": "0x${"AB".repeat(32)}"`, secrets)).toBe(true);
    expect(containsSecret("rpc https://eth-sepolia.example.com/v2/abcdefghijklmnopqrstuvwxyz012345", secrets)).toBe(
      true,
    );
    expect(containsSecret(`{"txHash":"0x${"cd".repeat(32)}","merchant":"TravelPass"}`, secrets)).toBe(false);
  });
});
