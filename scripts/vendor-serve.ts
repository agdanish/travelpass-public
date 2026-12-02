import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import { publicClientFor, RegistryClient } from "@travelpass/chain";
import { sameAddress } from "@travelpass/core";
import type { Address, Hex, LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { SqliteVendorDeskStore, startVendorSigner, VendorDesk } from "../services/node/src/vendor-signer";
import { AGENTS, type AgentId } from "../services/node/src/world";
import { vendorSecretsSchema } from "./lib/role-config";

/**
 * Separately provisioned vendor signing process (F7). It reads ONLY its own credential file, holds the registered
 * vendor agents' keys (kowloon, shadow, busan), and signs their orders under the vendor's own policy. The coordinator
 * reaches it only over the mutually authenticated loopback transport and holds no vendor key.
 *
 *   tsx scripts/vendor-serve.ts --secrets <VENDOR-SIGNER>/.env.local --store <VENDOR-SIGNER>/vendor.db --port <n>
 */
const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const KEY_OF: Record<"kowloon" | "shadow" | "busan", "AGENT_KOWLOON_PK" | "AGENT_SHADOW_PK" | "AGENT_BUSAN_PK"> = {
  kowloon: "AGENT_KOWLOON_PK",
  shadow: "AGENT_SHADOW_PK",
  busan: "AGENT_BUSAN_PK",
};

let stage = "arguments";
async function main() {
  const file = arg("--secrets");
  const port = Number(arg("--port"));
  if (!file || basename(file) !== ".env.local")
    throw new Error("secrets must be in the vendor signer's own .env.local");
  if (!Number.isInteger(port) || port <= 0) throw new Error("port required");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("secret file must have mode 600");
  stage = "own credential schema";
  const raw = parseEnv(readFileSync(file, "utf8"));
  const parsed = vendorSecretsSchema.safeParse(raw);
  if (!parsed.success) {
    stage = `own credential schema (fields: ${[...new Set(parsed.error.issues.map((i) => i.path.join(".") || "root"))].join(", ")})`;
    throw new Error(stage);
  }
  const s = parsed.data;
  const chainId = Number(s.LEDGER_CHAIN_ID);
  const pub = publicClientFor(chainId, s.LEDGER_RPC_URL);
  stage = "ledger chain identity";
  if ((await pub.getChainId()) !== chainId) throw new Error("ledger RPC chain mismatch");
  const registry = new RegistryClient(pub, s.REGISTRY_ADDRESS as Address);
  const accounts: Partial<Record<AgentId, LocalAccount>> = {};
  stage = "registered vendor identities";
  for (const [vendor, name] of Object.entries(KEY_OF) as [
    keyof typeof KEY_OF,
    (typeof KEY_OF)[keyof typeof KEY_OF],
  ][]) {
    const account = privateKeyToAccount(s[name] as Hex);
    const registered = await registry.getAgent(account.address);
    if (registered.status === "None" || registered.institutionId !== AGENTS[vendor].institutionId)
      throw new Error("vendor key does not match a registered vendor agent of its institution");
    accounts[vendor] = account;
  }
  const transport = privateKeyToAccount(s.TRANSPORT_KEY as Hex);
  if (Object.values(accounts).some((a) => sameAddress((a as LocalAccount).address, transport.address)))
    throw new Error("transport key must not be a vendor agent key");
  const store = new SqliteVendorDeskStore(arg("--store"));
  const desk = new VendorDesk({
    accounts,
    scope: { chainId, registry: s.REGISTRY_ADDRESS },
    now: () => new Date(),
    store,
  });
  stage = "HTTP listener";
  const service = await startVendorSigner(desk, {
    transport: { account: transport, pinnedClient: s.COORDINATOR_IDENTITY_ADDRESS as Address, nonces: store },
    port,
    operatorToken: s.OPERATOR_TOKEN,
    loadedSecretNames: Object.keys(raw).sort(),
  });
  console.log(
    JSON.stringify({
      ready: true,
      service: "vendor-signer",
      pid: process.pid,
      port: service.port,
      vendors: Object.fromEntries(desk.vendors().map((v) => [v, desk.address(v)])),
    }),
  );
  const close = async () => {
    await service.close();
    store.db.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void close());
  process.on("SIGINT", () => void close());
}
void main().catch((error: { code?: string; name?: string }) => {
  console.error(
    `Vendor signer startup refused at ${stage} [${error?.code ?? error?.name ?? "error"}]; check configuration locally. No credential values are logged.`,
  );
  process.exitCode = 1;
});
