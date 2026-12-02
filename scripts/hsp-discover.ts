/**
 * pnpm hsp:discover - allowlisted machine only (SDD §7.7). health → tools (saved) → get_chain_config →
 * create_order 0.01 USD → get_order → estimate_fee → prepare_payment → verify-before-sign report.
 * NEVER signs or submits. Stops on the first connection error and does not retry (guide).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseUsd, sameAddress, verifyBeforeSign } from "@travelpass/core";
import { args, HSP_TOOLS, HspUnavailableError } from "@travelpass/hsp";
import { liveSession } from "./hsp-common";
import { info, env as loadEnv, ok, warn } from "./lib";

const env = loadEnv();
const s = await liveSession(env);
const health = await s.transport.health();
info(`health: ${health.ok ? "ok" : "NOT ok"} - ${health.detail ?? ""}`);
if (!health.ok) {
  warn("HSP endpoint not reachable. Confirm IP allowlisting with HSP Operations; do not retry in a loop.");
  process.exit(2);
}
let tools: { name: string; inputSchema: unknown }[];
try {
  tools = await s.transport.listTools();
} catch (e) {
  if (e instanceof HspUnavailableError) warn(e.message);
  throw e;
}
writeFileSync(join(s.dir, "tools.json"), `${JSON.stringify(tools, null, 2)}\n`);
ok(`tools (${tools.length}) saved to packages/hsp/fixtures/live/tools.json`);
for (const t of HSP_TOOLS) {
  const hit = tools.find((x) => x.name === t || x.name.endsWith(t));
  const props = Object.keys((hit?.inputSchema as { properties?: object } | undefined)?.properties ?? {});
  info(
    `${hit ? "✓" : "✗ MISSING"} ${t}${hit && hit.name !== t ? ` (as ${hit.name})` : ""} - inputs: ${props.join(", ") || "none"}`,
  );
}
const schemas = Object.fromEntries(
  tools.map((t) => [HSP_TOOLS.find((n) => t.name.endsWith(n)) ?? t.name, t.inputSchema]),
);
for (const [label, build] of [
  [
    "create_order",
    () =>
      args.createOrder(schemas, {
        merchantName: "x",
        payTo: s.vendor,
        cart: { cartExpiry: new Date(), items: [], network: {}, token: {} } as never,
      }),
  ],
  ["prepare_payment", () => args.preparePayment(schemas, { flowId: "x", payer: s.payer, protocol: "eip3009" })],
  [
    "finalize_payment",
    () =>
      args.finalizePayment(schemas, { signature: "0x", paymentPayload: {}, paymentMandateContents: {}, cartHash: "" }),
  ],
  ["submit_payment", () => args.submitPayment(schemas, { paymentMandateJson: "" })],
  ["query_payment", () => args.queryPayment(schemas, { flowId: "x", expectedMerchantName: "x" })],
] as const) {
  try {
    build();
    ok(`args.ts matches the live ${label} schema`);
  } catch (e) {
    warn(`${label}: ${(e as Error).message}`);
  }
}

const cfg = await s.hsp.getChainConfig();
for (const n of cfg.networks) info(`network ${n.network} chain ${n.chainId} ${n.coin ?? ""}`);
for (const t of cfg.tokens) {
  const pinned = t.chainId === s.settlement.chainId && sameAddress(t.address, s.settlement.token.address);
  info(
    `token ${t.symbol} ${t.address} chain ${t.chainId} decimals ${t.decimals} ${t.protocol}${pinned ? "  ← pinned settlement token" : ""}`,
  );
}
const network = cfg.networks.find((n) => n.chainId === s.settlement.chainId);
const token = cfg.tokens.find(
  (t) => t.chainId === s.settlement.chainId && sameAddress(t.address, s.settlement.token.address),
);
if (!network || !token) {
  warn(
    `HSP QA does not offer the pinned token on chain ${s.settlement.chainId}. Set SETTLEMENT_CHAIN_ID to an offered network that is pinned in packages/config.`,
  );
  process.exit(3);
}
const flowRef = `discover-${Date.now()}`;
const created = await s.hsp.createOrder({
  merchantName: env.HSP_MERCHANT_NAME,
  payTo: s.vendor,
  cart: {
    contentsId: `tp-${flowRef}`,
    paymentRequestId: `tp-pr-${flowRef}`,
    cartExpiry: new Date(Date.now() + 15 * 60_000),
    items: [{ label: "TravelPass discovery order (0.01 USD)", usd: "0.01" }],
    totalUsd: "0.01",
    network,
    token,
  },
});
ok(`create_order → flow_id ${created.flowId} · payment_request_id ${created.paymentRequestId}`);
const order = await s.hsp.getOrder(created.flowId);
info(
  `get_order → pay_to ${order.payTo} · total ${order.totalUsd} USD · gas_fee_advanced ${JSON.stringify(order.gasFeeAdvanced)}`,
);
const p = await s.hsp.preparePayment({ flowId: created.flowId, payer: s.payer, protocol: token.protocol });
let feeAvailable = false;
try {
  const fee = await s.hsp.estimateFee({
    paymentRequestId: created.paymentRequestId,
    merchantName: env.HSP_MERCHANT_NAME,
    paymentPayload: p.paymentPayload,
  });
  info(`estimate_fee → ${JSON.stringify(fee)}`);
  feeAvailable = true;
} catch {
  warn("estimate_fee unavailable: discovery is incomplete; do not sign or submit.");
  process.exitCode = 4;
}
info(
  `prepare_payment → token_total_raw ${p.tokenTotalRaw} · quote_expires_at ${p.quoteExpiresAt.toISOString()} · primaryType ${p.eip712.primaryType}`,
);
info(`eip712.domain ${JSON.stringify(p.eip712.domain)}`);
const [name, version, balance] = await Promise.all([
  s.settlement.reader.name(),
  s.settlement.reader.version(),
  s.settlement.reader.balanceOf(s.payer),
]);
const gfa = order.gasFeeAdvanced[s.settlement.chainId] ?? false;
const vbs = verifyBeforeSign({
  prepared: p,
  network: {
    chainId: s.settlement.chainId,
    tokenAddress: token.address,
    decimals: token.decimals,
    protocol: token.protocol,
  },
  allowlisted: {
    address: s.settlement.token.address,
    decimals: s.settlement.token.decimals,
    protocols: s.settlement.token.protocols,
  },
  protocol: token.protocol,
  expected: {
    vendorRegisteredAddress: s.vendor,
    attestationBeneficiaryAgent: s.vendor,
    payer: s.payer,
    orderUsd6: parseUsd("0.01"),
    allowedUsd6: parseUsd("1.00"),
  },
  slippageBps: env.HSP_MAX_RATE_SLIPPAGE_BPS,
  feeCeilingRaw: gfa ? null : (parseUsd(env.HSP_MAX_FEE_USD) * 10n ** BigInt(token.decimals)) / 1_000_000n,
  now: new Date(),
  nonceUsed: () => false,
  onchain: { name, version, balance },
});
for (const r of vbs.results) info(`${r.ok ? "✓" : "✗"} ${r.id} ${r.label} - ${r.detail}`);
if (feeAvailable && vbs.ok)
  ok("discovery complete - nothing signed or submitted. Sanitized calls saved under packages/hsp/fixtures/live/");
else {
  warn("discovery incomplete: resolve fee/VBS checks before any live signing. Nothing signed or submitted.");
  process.exitCode = 4;
}
await s.hsp.close?.();
