import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertSettlementChain, settlementClientSet, TokenReader } from "@travelpass/chain";
import { addressOf, type Env, fromRoot, resolveKeys, settlementRpcUrls, settlementTokens } from "@travelpass/config";
import { HspAdapter, type HspCallRecord, McpTransport, publicHspRecord } from "@travelpass/hsp";

/** Live HSP session for the scripts: allowlisted machine only; stops on the first connection error. */
export async function liveSession(env: Env) {
  if (!env.HSP_MERCHANT_NAME) throw new Error("Set HSP_MERCHANT_NAME (exact DoraHacks team name) in .env.local");
  const keys = resolveKeys(env, 177);
  const chainId = env.SETTLEMENT_CHAIN_ID ?? 11155111;
  const token = settlementTokens(chainId).find((t) => t.protocols.includes("eip3009"));
  if (!token) throw new Error(`no pinned EIP-3009 token on chain ${chainId}`);
  // Primary plus pinned same-chain fallbacks (historical receipts and logs; see receipt-evidence.ts).
  const set = settlementClientSet(
    chainId,
    settlementRpcUrls(chainId, env.SETTLEMENT_RPC_URL, env.SETTLEMENT_RPC_FALLBACK_URLS),
  );
  await assertSettlementChain(set, chainId);
  const pub = set.pub;
  const dir = fromRoot("packages", "hsp", "fixtures", "live");
  mkdirSync(dir, { recursive: true });
  const record = (r: HspCallRecord) => {
    if (env.HSP_RECORD !== "1") return;
    writeFileSync(
      join(dir, `${r.startedAt.replace(/[:.]/g, "-")}-${r.tool}.json`),
      `${JSON.stringify(publicHspRecord(r), null, 2)}\n`,
    );
  };
  const transport = new McpTransport({ url: env.HSP_MCP_URL });
  const hsp = new HspAdapter(transport, { onCall: record });
  return {
    hsp,
    transport,
    dir,
    keys,
    payer: addressOf(keys.evm.agentProcurement),
    vendor: addressOf(keys.evm.agentKowloon),
    settlement: { chainId, token, pub, sources: set.sources, reader: new TokenReader(pub, token.address) },
  };
}
