/**
 * pnpm hsp:smoke - pays 0.01 USD end-to-end through HSP QA (SDD §7.7), following the official guide:
 * confirm merchant_name, pay_to and the payer one at a time; show recipient, payer and token_total_raw
 * and require a human "yes" before signing AND before submitting; poll every 15 s; verify on-chain;
 * print the guide's result report. Aborts without a TTY. The agent never answers these prompts.
 * `pnpm hsp:batch` runs this several times and asks the three identity checks only once (payment 1).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fromRoot } from "@travelpass/config";
import { formatTokenRaw, parseUsd, sameAddress, verifyBeforeSign } from "@travelpass/core";
import {
  formatResultReport,
  pollPayment,
  STATUS_REPORT,
  signReturnedTypedData,
  verifySettlement,
} from "@travelpass/hsp";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { liveSession } from "./hsp-common";
import { confirmYes, info, env as loadEnv, ok, warn } from "./lib";

const env = loadEnv();
if (!process.stdin.isTTY) {
  warn("hsp:smoke needs a human at an interactive terminal.");
  process.exit(1);
}
const s = await liveSession(env);
// A single `pnpm hsp:smoke` always asks all three. `pnpm hsp:batch` sets TP_BATCH_IDENTITY_CONFIRMED for payments 2..N,
// after the human confirmed the same three values on payment 1. APPROVAL 1 and APPROVAL 2 are never skipped.
if (process.env.TP_BATCH_IDENTITY_CONFIRMED !== "1") {
  if (!(await confirmYes(`merchant_name (team reporting name) = "${env.HSP_MERCHANT_NAME}"?`))) process.exit(1);
  if (!(await confirmYes(`Recipient pay_to = ${s.vendor} (Kowloon Data Labs agent, fictional)?`))) process.exit(1);
  if (
    !(await confirmYes(
      `Payer = ${s.payer} (Mirae procurement agent, fictional)? It must already hold test USDC - the agent never funds it.`,
    ))
  )
    process.exit(1);
}

const cfg = await s.hsp.getChainConfig();
const network = cfg.networks.find((n) => n.chainId === s.settlement.chainId);
const token = cfg.tokens.find(
  (t) => t.chainId === s.settlement.chainId && sameAddress(t.address, s.settlement.token.address),
);
if (!network || !token) throw new Error("HSP QA does not offer the pinned settlement token on this network");
const ref = `smoke-${Date.now()}`;
const created = await s.hsp.createOrder({
  merchantName: env.HSP_MERCHANT_NAME,
  payTo: s.vendor,
  cart: {
    contentsId: `tp-${ref}`,
    paymentRequestId: `tp-pr-${ref}`,
    cartExpiry: new Date(Date.now() + 30 * 60_000),
    items: [{ label: "TravelPass smoke test (0.01 USD)", usd: "0.01" }],
    totalUsd: "0.01",
    network,
    token,
  },
});
ok(`order: flow_id ${created.flowId} · payment_request_id ${created.paymentRequestId}`);
const order = await s.hsp.getOrder(created.flowId);
const gfa = order.gasFeeAdvanced[s.settlement.chainId] ?? false;
const account = privateKeyToAccount(s.keys.evm.agentProcurement);
let submitted = false;
let prepared = await s.hsp.preparePayment({ flowId: created.flowId, payer: s.payer, protocol: token.protocol });
for (let attempt = 0; attempt < 3 && !submitted; attempt++) {
  if (attempt > 0)
    prepared = await s.hsp.preparePayment({ flowId: created.flowId, payer: s.payer, protocol: token.protocol });
  if (prepared.paymentRequestId !== created.paymentRequestId)
    throw new Error("Prepared payment request mismatch; not signing");
  await s.hsp.estimateFee({
    paymentRequestId: created.paymentRequestId,
    merchantName: env.HSP_MERCHANT_NAME,
    paymentPayload: prepared.paymentPayload,
  });
  const [name, version, balance] = await Promise.all([
    s.settlement.reader.name(),
    s.settlement.reader.version(),
    s.settlement.reader.balanceOf(s.payer),
  ]);
  const vbs = verifyBeforeSign({
    prepared,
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
  if (!vbs.ok) {
    warn(
      `verify-before-sign failed (${vbs.firstFailure?.id}). Not signing.${vbs.firstFailure?.id === "VBS-10" ? " Fund the payer by hand." : ""}`,
    );
    process.exit(1);
  }
  const shown = `Recipient: ${prepared.payTo}\nPayer: ${prepared.payer}\nRaw authorization amount (raw units): ${prepared.tokenTotalRaw} (${formatTokenRaw(prepared.tokenTotalRaw, token.decimals, token.symbol)})\nQuote expires: ${prepared.quoteExpiresAt.toISOString()}`;
  if (!(await confirmYes(`APPROVAL 1 - sign this authorization?\n${shown}`))) process.exit(1);
  if (prepared.quoteExpiresAt.getTime() <= Date.now()) {
    warn("quote expired - preparing again (old signature never reused)");
    continue;
  }
  const signature = await signReturnedTypedData(account, prepared.eip712);
  let mandate: unknown;
  try {
    mandate = (
      await s.hsp.finalizePayment({
        signature,
        paymentPayload: prepared.paymentPayload,
        paymentMandateContents: prepared.paymentMandateContents,
        cartHash: prepared.cartHash,
      })
    ).paymentMandateJson;
  } catch (e) {
    if ((e as { code?: string }).code === "30043") {
      warn("30043 quote expired - preparing again");
      continue;
    }
    throw e;
  }
  if (!(await confirmYes(`APPROVAL 2 - submit this payment?\n${shown}`))) process.exit(1);
  if (prepared.quoteExpiresAt.getTime() <= Date.now()) {
    warn("quote expired before submission - preparing again");
    continue;
  }
  const sub = await s.hsp.submitPayment({ paymentMandateJson: mandate });
  ok(`submit_payment → ${sub.status} (not final)`);
  submitted = true;
}
if (!submitted) throw new Error("not submitted");
const outcome = await pollPayment({
  client: s.hsp,
  flowId: created.flowId,
  paymentRequestId: created.paymentRequestId,
  expectedMerchantName: env.HSP_MERCHANT_NAME,
  onUpdate: (u) =>
    info(
      u.kind === "status"
        ? `${new Date().toISOString()} ${u.status.status} - ${STATUS_REPORT[u.status.status]?.en ?? "as returned"}`
        : `query error ${u.code}: ${u.message}`,
    ),
  onPending: () =>
    warn(
      `Pending confirmation - flow_id ${created.flowId} · payment_request_id ${created.paymentRequestId} (still polling)`,
    ),
});
const last =
  outcome.kind === "success" || outcome.kind === "failed"
    ? outcome.status
    : outcome.kind === "unresolved"
      ? outcome.last
      : undefined;
const check = await verifySettlement({
  pub: s.settlement.pub,
  sources: s.settlement.sources,
  expectedChainId: s.settlement.chainId,
  token: token.address,
  payer: s.payer,
  payTo: prepared.payTo,
  value: BigInt(prepared.tokenTotalRaw),
  nonce: String(prepared.eip712.message.nonce) as Hex,
  txHash: last?.txHash ?? null,
});
info(
  `HSP reported: ${last?.status ?? "unavailable"} · Verified by TravelPass on-chain: ${check.ok ? "✓" : "✗"} (${check.detail})`,
);
const report = formatResultReport({
  status: last?.status ?? null,
  merchantName: env.HSP_MERCHANT_NAME,
  attributionVerified: last?.attributionVerified ?? null,
  network: last?.network ?? null,
  tokenTotalRaw: prepared.tokenTotalRaw,
  toPayAddress: last?.toPayAddress ?? null,
  payerAddress: last?.payerAddress ?? null,
  txHash: last?.txHash ?? check.txHash,
});
console.log(`\n${report}\n`);
const file = fromRoot("docs", "proof", "hsp-receipts.json");
mkdirSync(dirname(file), { recursive: true });
const receipts = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
receipts.push({
  at: new Date().toISOString(),
  source: "hsp:smoke",
  flowId: created.flowId,
  paymentRequestId: created.paymentRequestId,
  status: last?.status ?? null,
  attributionVerified: last?.attributionVerified ?? null,
  tokenTotalRaw: prepared.tokenTotalRaw,
  txHash: last?.txHash ?? check.txHash,
  verifiedOnChain: check.ok,
  network: last?.network ?? null,
});
writeFileSync(file, `${JSON.stringify(receipts, null, 2)}\n`);
ok(`receipt appended to docs/proof/hsp-receipts.json`);
await s.hsp.close?.();
