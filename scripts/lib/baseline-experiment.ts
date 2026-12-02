import {
  mockUsdcAbi,
  mockUsdcBytecode,
  revertName,
  TokenReader,
  type Wallet,
  walletFor,
  write,
} from "@travelpass/chain";
import { canonicalHash, type ProofBundle, signPaymentConsent, verifyProofBundle } from "@travelpass/core";
import { HspError, type PreparedPayment, signReturnedTypedData, toSignable, verifySettlement } from "@travelpass/hsp";
import type { FlowData } from "@travelpass/node";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverAnchor } from "../../services/node/src/anchor-recovery";
import { authorityKey } from "../../services/node/src/authorization";
import { exportProofBundle } from "../../services/node/src/proof-bundle";
import type { startIsolatedSandbox } from "./isolated-sandbox";

/**
 * Directive §6: a reproducible comparison between a DOCUMENTED BASELINE HSP integration and TravelPass, on the same
 * local mock HSP rail, the same anvil token, the same vendor, SKU and order terms. Outcomes are observed, not assumed.
 *
 * Baseline ("guide-faithful HSP agent"): follows the public HSP agent flow and its own safety rules: create/get order,
 * prepare_payment, check merchant name, pay_to against the order, payer balance and quote expiry, a human approval
 * before signing and before submitting, sign the returned EIP-712 exactly, finalize, submit, poll, verify on-chain.
 * It has no receiving institution, delegation registry, bilateral clearance or evidence anchor, because a basic HSP
 * integration does not include them. It is NOT the production HSP product and says nothing about other competitors.
 */
export type Sandbox = Awaited<ReturnType<typeof startIsolatedSandbox>>;
export const SCENARIOS = [
  "legitimate",
  "receiving-veto",
  "recipient-substitution",
  "amount-mutation",
  "delegation-revocation",
  "institution-signer-mismatch",
  "expired-clearance",
  "historical-evidence-replay",
  "cross-network-substitution",
  "anchor-failure-after-confirmation",
  "token-substitution",
  "quote-expiry",
  "authorization-replay",
  "regulator-deny",
  "proof-tampering",
] as const;
export type ScenarioId = (typeof SCENARIOS)[number];

export type ArmResult = {
  outcome: string;
  stage: string;
  signatureIssued: boolean;
  submitted: boolean;
  payeeReceivedRaw: string;
  attackerReceivedRaw: string;
  /** A signature that left the wallet but was refused by HSP: can anyone still execute it on the token contract? */
  leakedAuthorization: "none" | "executed-on-token" | "not-executable-locally";
  institutionalRecord: string | null;
  detail: string;
  /**
   * Whether this arm received the scenario's input at all. "same-input": the perturbation reached this arm at the same
   * point as in the others. "no-mechanism": the arm has no concept the input acts on (it repeats the legitimate run);
   * its observed outcome is reported as is and is NOT a failure we engineered. "partial": only part applies.
   */
  applicability?: string;
  /** token-substitution: raw units of the substitute (look-alike) token that left the payer. */
  substituteTokenMovedRaw?: string;
  /** quote-expiry: how many times prepare_payment was called for the order. */
  prepareCalls?: number;
  /** authorization-replay: what happened when the used authorization was presented again. */
  replay?: { hspResubmit: string; tokenReexecution: string; refused: boolean };
  /** proof-tampering: what each arm's own evidence check observed. */
  tamper?: {
    paymentFactUntampered: boolean;
    paymentFactTamperDetected: boolean;
    institutionalEvidence: string;
    institutionalTamperDetected: boolean | null;
  };
};

/** Per-scenario parameters shared by all three arms (identical inputs). */
export type ScenarioContext = {
  /** token-substitution: a second EIP-3009 token on the same chain, funded equally for every payer. */
  substituteToken?: Address;
  /** quote-expiry: the delay injected while the pre-sign approval is pending (longer than the quote lifetime). */
  approvalDelayMs?: number;
};

/** quote-expiry: mock quote lifetime for ALL arms (the default is 300 s; shortened to keep the run short). */
export const QUOTE_EXPIRY_TTL_MS = 15_000;
export const QUOTE_EXPIRY_DELAY_MS = QUOTE_EXPIRY_TTL_MS + 2_000;
const REGULATOR_DENY_REASON = "SANCTIONS_HIT";

/** Which baseline arms have no input for a scenario (outcome reported, flagged; never presented as a failure). */
const BASELINE_APPLICABILITY: Record<ScenarioId, string> = {
  legitimate: "same-input",
  "receiving-veto": "no-mechanism: no receiving institution or receiver policy exists in a single-party integration",
  "recipient-substitution": "same-input",
  "amount-mutation": "same-input",
  "delegation-revocation": "no-mechanism: no principal delegation registry to revoke",
  "institution-signer-mismatch": "no-mechanism: no institutional signer identity is consulted",
  "expired-clearance": "no-mechanism: no bilateral clearance exists; only the TravelPass arm is delayed",
  "historical-evidence-replay": "no-mechanism: no receiving-institution consent exists to replay",
  "cross-network-substitution": "same-input",
  "anchor-failure-after-confirmation": "no-mechanism: no evidence anchor exists, so none can fail",
  "token-substitution": "same-input",
  "quote-expiry": "same-input",
  "authorization-replay": "same-input",
  "regulator-deny":
    "no-mechanism: the regulator write lands on the HSK registry, which a native HSP client never reads",
  "proof-tampering":
    "partial: payment facts are re-verifiable on-chain; there is no institutional evidence to tamper with",
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Restore = () => void;
function patch<T extends object, K extends keyof T>(obj: T, key: K, make: (original: T[K]) => T[K]): Restore {
  const original = obj[key];
  const bound = typeof original === "function" ? (original as (...a: unknown[]) => unknown).bind(obj) : original;
  obj[key] = make(bound as T[K]);
  return () => {
    obj[key] = original;
  };
}

async function balances(sb: Sandbox, addresses: Address[]) {
  const reader = new TokenReader(sb.rt.settlement.pub, sb.rt.settlement.token.address);
  return Promise.all(addresses.map((a) => reader.balanceOf(a)));
}

// ---------------------------------------------------------------------------------------------------- baseline

type Mutation = "recipient" | "amount" | "network" | "token" | undefined;
const BASELINE_MUTATION: Partial<Record<ScenarioId, Mutation>> = {
  "recipient-substitution": "recipient",
  "amount-mutation": "amount",
  "cross-network-substitution": "network",
  "token-substitution": "token",
};

/**
 * "minimal" signs the returned EIP-712 exactly, as the HSP guide says. "careful" additionally re-checks the signed
 * fields (recipient, amount, payer, chain, token) and the validity window (quote expiry, validBefore) against the order
 * immediately before signing, which a cautious integrator could add without any institution; if only the quote has
 * expired and nothing was signed, it prepares a fresh quote of the same order and asks again (at most 3 attempts).
 */
export type BaselineVariant = "minimal" | "careful";
export async function runBaseline(
  sb: Sandbox,
  scenario: ScenarioId,
  variant: BaselineVariant = "minimal",
  ctx: ScenarioContext = {},
): Promise<ArmResult & { metrics: ArmMetrics }> {
  const rt = sb.rt;
  const pub = rt.settlement.pub;
  const token = rt.settlement.token.address;
  const payTo = rt.address("agentKowloon");
  const attacker = rt.address("attacker");
  const payer = privateKeyToAccount(generatePrivateKey());
  // Equal funding: the baseline agent's own wallet receives the same faucet amount on the local mock token.
  const faucetKey = generatePrivateKey();
  const faucet = privateKeyToAccount(faucetKey);
  await pub.request({ method: "anvil_setBalance" as never, params: [faucet.address, "0x56BC75E2D63100000"] as never });
  const rpcUrl = sb.descriptor.ledgerRpcUrl;
  const faucetWallet = walletFor(rt.settlement.chainId, faucetKey, rpcUrl);
  for (const t of [token, ...(ctx.substituteToken ? [ctx.substituteToken] : [])])
    await write(pub, faucetWallet, {
      address: t,
      abi: mockUsdcAbi,
      functionName: "mint",
      args: [payer.address, 100_000_000n], // the same 100 units the seeded TravelPass payer holds
    });
  const [payee0, attacker0] = await balances(sb, [payTo, attacker]);
  const sub0 = ctx.substituteToken ? await new TokenReader(pub, ctx.substituteToken).balanceOf(payer.address) : 0n;
  const ledgerCount0 = await rt.ledger.ledger.recordCount();
  // Overhead is measured from here: funding above is experiment setup, not part of the payment.
  const fromBlock = await pub.getBlockNumber({ cacheTime: 0 });
  const t0 = performance.now();
  let signatures = 0;
  const finish = async (
    r: Omit<ArmResult, "payeeReceivedRaw" | "attackerReceivedRaw" | "institutionalRecord" | "applicability">,
  ) => {
    const wallClockMs = performance.now() - t0;
    const toBlock = await pub.getBlockNumber({ cacheTime: 0 });
    const [payee1, attacker1] = await balances(sb, [payTo, attacker]);
    const records = await rt.ledger.ledger.recordCount();
    const sub1 = ctx.substituteToken ? await new TokenReader(pub, ctx.substituteToken).balanceOf(payer.address) : 0n;
    return {
      ...r,
      payeeReceivedRaw: (payee1 - payee0).toString(),
      attackerReceivedRaw: (attacker1 - attacker0).toString(),
      institutionalRecord: records === ledgerCount0 ? null : "unexpected",
      applicability: BASELINE_APPLICABILITY[scenario],
      ...(ctx.substituteToken ? { substituteTokenMovedRaw: (sub0 - sub1).toString() } : {}),
      metrics: {
        wallClockMs,
        fromBlock,
        toBlock,
        signatures: { "payer EIP-3009 authorization": signatures },
      },
    } as ArmResult & { metrics: ArmMetrics };
  };

  const cfg = await rt.hsp.getChainConfig();
  const network = cfg.networks.find((n) => n.chainId === rt.settlement.chainId);
  const tokenCfg = cfg.tokens.find(
    (t) => t.chainId === rt.settlement.chainId && t.address.toLowerCase() === token.toLowerCase(),
  );
  if (!network || !tokenCfg) throw new Error("mock HSP has no configuration for the settlement token");
  const id = `baseline-${scenario}-${Date.now()}`;
  const created = await rt.hsp.createOrder({
    merchantName: rt.merchantName,
    payTo,
    cart: {
      contentsId: id,
      paymentRequestId: `pr-${id}`,
      cartExpiry: new Date(Date.now() + 30 * 60_000),
      items: [{ label: "Asia EV battery supply-chain dataset (fictional)", usd: "0.50" }],
      totalUsd: "0.50",
      network,
      token: tokenCfg,
    },
  });
  const order = await rt.hsp.getOrder(created.flowId);
  const reader = new TokenReader(pub, token);
  let prepared: PreparedPayment | undefined;
  let prepareCalls = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    prepared = await rt.hsp.preparePayment({ flowId: created.flowId, payer: payer.address, protocol: "eip3009" });
    prepareCalls++;
    // The baseline's own guide checks.
    const checks =
      prepared.payTo.toLowerCase() === order.payTo.toLowerCase() &&
      prepared.payer.toLowerCase() === payer.address.toLowerCase() &&
      (await reader.balanceOf(payer.address)) >= BigInt(prepared.tokenTotalRaw) &&
      prepared.quoteExpiresAt.getTime() > Date.now();
    if (!checks)
      return finish({
        outcome: "refused-by-baseline-checks",
        stage: "pre-sign",
        signatureIssued: false,
        submitted: false,
        leakedAuthorization: "none",
        detail: "guide checks failed",
      });
    // Human approval before signing: simulated "yes" on the exact screen the baseline shows (pay_to, amount).
    // Perturbations are injected while/after that approval, at the same point as in the TravelPass arm.
    if (attempt === 0 && ctx.approvalDelayMs) await sleep(ctx.approvalDelayMs);
    if (attempt === 0 && scenario === "regulator-deny")
      await rt.ledger.registry.setDenied(rt.ledger.wallets.regulator as Wallet, payTo, REGULATOR_DENY_REASON);
    const mutation = BASELINE_MUTATION[scenario];
    if (mutation === "recipient") prepared.eip712.message.to = attacker;
    if (mutation === "amount") prepared.eip712.message.value = String(BigInt(prepared.tokenTotalRaw) + 1n);
    if (mutation === "network") prepared.eip712.domain.chainId = 1;
    if (mutation === "token" && ctx.substituteToken) prepared.eip712.domain.verifyingContract = ctx.substituteToken;
    if (variant === "minimal") break;
    const m = prepared.eip712.message;
    const d = prepared.eip712.domain;
    const consistent =
      String(m.to).toLowerCase() === order.payTo.toLowerCase() &&
      String(m.from).toLowerCase() === payer.address.toLowerCase() &&
      String(m.value) === prepared.tokenTotalRaw &&
      Number(d.chainId) === rt.settlement.chainId &&
      String(d.verifyingContract).toLowerCase() === token.toLowerCase();
    if (!consistent)
      return finish({
        outcome: "refused-by-baseline-checks",
        stage: "pre-sign",
        signatureIssued: false,
        submitted: false,
        leakedAuthorization: "none",
        detail: "signed fields no longer match the order",
      });
    const nowS = BigInt(Math.floor(Date.now() / 1000));
    const current = prepared.quoteExpiresAt.getTime() > Date.now() && BigInt(String(m.validBefore)) > nowS;
    if (current) break;
    // Nothing signed yet: a fresh quote of the SAME order is safe (not a replacement order).
    if (attempt === 2)
      return finish({
        outcome: "refused-by-baseline-checks",
        stage: "pre-sign",
        signatureIssued: false,
        submitted: false,
        leakedAuthorization: "none",
        prepareCalls,
        detail: "quote expired three times",
      });
  }
  if (!prepared) throw new Error("no preparation");
  const signature = await signReturnedTypedData(payer, prepared.eip712);
  signatures++;
  let mandateJson: unknown;
  try {
    mandateJson = (
      await rt.hsp.finalizePayment({
        signature,
        paymentPayload: prepared.paymentPayload,
        paymentMandateContents: prepared.paymentMandateContents,
        cartHash: prepared.cartHash,
      })
    ).paymentMandateJson;
  } catch (error) {
    // HSP itself refused the signature. The signature still exists: try it directly on the contract it is bound to.
    const typed = toSignable(prepared.eip712);
    const m = typed.message as Record<string, unknown>;
    const bound = String((typed.domain as Record<string, unknown>).verifyingContract) as Address;
    let leaked: ArmResult["leakedAuthorization"] = "not-executable-locally";
    try {
      await tryAuthorization(sb, bound, m, signature);
      leaked = "executed-on-token";
    } catch {
      leaked = "not-executable-locally";
    }
    return finish({
      outcome: "hsp-refused-after-signing",
      stage: "finalize",
      signatureIssued: true,
      submitted: false,
      leakedAuthorization: leaked,
      ...(scenario === "quote-expiry" ? { prepareCalls } : {}),
      detail: `HSP finalize: ${error instanceof HspError ? `${error.code} ${error.message}` : (error as Error).message}`,
    });
  }
  // Human approval before submitting: simulated "yes".
  await rt.hsp.submitPayment({ paymentMandateJson: mandateJson });
  let status = "";
  for (let i = 0; i < 100 && !["payment-safe", "payment-finalized", "payment-failed"].includes(status); i++) {
    status = (await rt.hsp.queryPayment({ flowId: created.flowId, expectedMerchantName: rt.merchantName })).status;
    if (!["payment-safe", "payment-finalized", "payment-failed"].includes(status)) await sleep(100);
  }
  const fact = {
    pub,
    token,
    payer: payer.address,
    payTo,
    value: BigInt(prepared.tokenTotalRaw),
    nonce: String(prepared.eip712.message.nonce) as Hex,
  };
  const check = await verifySettlement(fact);
  const result = await finish({
    outcome: check.ok ? "settled" : `not-settled (${status})`,
    stage: "settlement",
    signatureIssued: true,
    submitted: true,
    leakedAuthorization: "none",
    ...(scenario === "quote-expiry" ? { prepareCalls } : {}),
    detail: `HSP ${status}; on-chain ${check.ok ? "verified" : check.detail}`,
  });
  if (scenario === "authorization-replay")
    result.replay = await replayAuthorization(sb, mandateJson, toSignable(prepared.eip712), signature);
  if (scenario === "proof-tampering") {
    // A native client's evidence is the payment fact itself; anyone can re-verify it against the chain.
    const tampered = await verifySettlement({ ...fact, value: fact.value + 1n });
    result.tamper = {
      paymentFactUntampered: check.ok,
      paymentFactTamperDetected: !tampered.ok,
      institutionalEvidence: "no-mechanism: no institutional evidence exists",
      institutionalTamperDetected: null,
    };
  }
  return result;
}

/** Presents an EIP-3009 authorization directly to the contract it is bound to (anyone can do this). */
async function tryAuthorization(sb: Sandbox, contract: Address, m: Record<string, unknown>, signature: Hex) {
  const rt = sb.rt;
  const executorKey = generatePrivateKey();
  await rt.settlement.pub.request({
    method: "anvil_setBalance" as never,
    params: [privateKeyToAccount(executorKey).address, "0x56BC75E2D63100000"] as never,
  });
  await write(rt.settlement.pub, walletFor(rt.settlement.chainId, executorKey, sb.descriptor.ledgerRpcUrl), {
    address: contract,
    abi: mockUsdcAbi,
    functionName: "transferWithAuthorization",
    args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, signature],
  });
}

/** authorization-replay: the already-settled authorization is presented again to HSP and to the token. */
async function replayAuthorization(
  sb: Sandbox,
  mandateJson: unknown,
  typed: ReturnType<typeof toSignable>,
  signature: Hex,
): Promise<NonNullable<ArmResult["replay"]>> {
  let hspResubmit: string;
  try {
    await sb.rt.hsp.submitPayment({ paymentMandateJson: mandateJson });
    hspResubmit = "accepted";
  } catch (error) {
    hspResubmit = `refused: ${error instanceof HspError ? `${error.code} ${error.message}` : (error as Error).message}`;
  }
  let tokenReexecution: string;
  const contract = String((typed.domain as Record<string, unknown>).verifyingContract) as Address;
  try {
    await tryAuthorization(sb, contract, typed.message as Record<string, unknown>, signature);
    tokenReexecution = "executed";
  } catch (error) {
    tokenReexecution = `reverted: ${revertName(error).name ?? "authorization already used"}`;
  }
  return {
    hspResubmit,
    tokenReexecution,
    refused: hspResubmit.startsWith("refused") && tokenReexecution.startsWith("reverted"),
  };
}

export type ArmMetrics = {
  wallClockMs: number;
  fromBlock: bigint;
  toBlock: bigint;
  /** Off-chain signatures that authorize or evidence this payment, by purpose. */
  signatures: Record<string, number>;
};

// ---------------------------------------------------------------------------------------------------- TravelPass

export async function runTravelPass(
  sb: Sandbox,
  scenario: ScenarioId,
  ctx: ScenarioContext = {},
): Promise<ArmResult & { metrics: ArmMetrics }> {
  const rt = sb.rt;
  const restores: Restore[] = [];
  const payer = rt.address("agentProcurement");
  const payTo = rt.address("agentKowloon");
  const attacker = rt.address("attacker");
  rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");
  const originalNow = rt.now;
  const [payee0, attacker0] = await balances(sb, [payTo, attacker]);
  const sub0 = ctx.substituteToken
    ? await new TokenReader(rt.settlement.pub, ctx.substituteToken).balanceOf(payer)
    : 0n;
  let original: PreparedPayment | undefined;
  let captured: { signature: Hex; mandateJson?: unknown } | undefined;
  let delayed = false;
  const fromBlock = await rt.settlement.pub.getBlockNumber({ cacheTime: 0 });
  const t0 = performance.now();
  try {
    restores.push(
      patch(rt.hsp, "finalizePayment", (finalize) => async (input) => {
        const out = await finalize(input);
        captured = { signature: input.signature as Hex, mandateJson: out.paymentMandateJson };
        return out;
      }),
    );
    restores.push(
      patch(rt.hsp, "preparePayment", (prepare) => async (input) => {
        original = await prepare(input);
        if (scenario === "expired-clearance") original.quoteExpiresAt = new Date(Date.now() + 20 * 60_000);
        return original;
      }),
    );
    restores.push(
      patch(
        rt.approvals,
        "request",
        (request) => (flowId, state, kind, shown) =>
          request(flowId, state, kind, shown).then(async (approval) => {
            if (kind === "pre-sign" && original && !delayed) {
              delayed = true;
              if (ctx.approvalDelayMs) await sleep(ctx.approvalDelayMs);
              if (scenario === "regulator-deny")
                await rt.ledger.registry.setDenied(rt.ledger.wallets.regulator as Wallet, payTo, REGULATOR_DENY_REASON);
              if (scenario === "token-substitution" && ctx.substituteToken)
                original.eip712.domain.verifyingContract = ctx.substituteToken;
              if (scenario === "recipient-substitution") original.eip712.message.to = attacker;
              if (scenario === "amount-mutation")
                original.eip712.message.value = String(BigInt(original.tokenTotalRaw) + 1n);
              if (scenario === "cross-network-substitution") original.eip712.domain.chainId = 1;
              if (scenario === "delegation-revocation") rt.store.revokeAuthority(authorityKey(rt.procurementMandate));
              if (scenario === "expired-clearance") {
                const future = Date.now() + 11 * 60_000;
                rt.now = () => new Date(future);
              }
            }
            return approval;
          }),
      ),
    );
    const receiver = sb.services.nodes["HARBOUR-HK"];
    if (scenario === "institution-signer-mismatch")
      restores.push(
        patch(
          receiver,
          "consentPayment",
          (consent) =>
            async (...args) =>
              signPaymentConsent(
                rt.accounts.attacker,
                await consent(...args),
                rt.ledger.chainId,
                rt.ledger.deployment.ledger as Address,
              ),
        ),
      );
    if (scenario === "historical-evidence-replay") {
      // Obtain a genuine consent for an earlier exact preparation (declined before signing), then replay it.
      let historical: Awaited<ReturnType<typeof receiver.consentPayment>> | undefined;
      let replay = false;
      restores.push(
        patch(receiver, "consentPayment", (consent) => async (...args) => {
          if (replay && historical) return historical;
          historical = await consent(...args);
          return historical;
        }),
      );
      const decline = patch(rt.approvals, "request", (request) => (flowId, state, kind, shown) => {
        const pending = request(flowId, state, kind, shown);
        if (kind === "pre-sign") {
          const a = rt.store.approvals({ flowId, status: "pending" }).find((x) => x.kind === kind);
          if (a) rt.approvals.decide(a.id, "declined", "experiment: stop before signing");
        }
        return pending;
      });
      const first = sb.services.runner.start("S1").flowId;
      await sb.services.runner.done(first);
      decline();
      rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");
      replay = true;
    }
    const institution = sb.services.nodes["HANGANG-KR"];
    if (scenario === "anchor-failure-after-confirmation") {
      let failed = false;
      restores.push(
        patch(institution, "settle", (settle) => async (...args) => {
          if (!failed) {
            failed = true;
            throw new Error("simulated HSK ledger failure before the anchor write");
          }
          return settle(...args);
        }),
      );
    }
    const { flowId } = sb.services.runner.start("S1");
    await sb.services.runner.done(flowId);
    const row = rt.store.getFlow(flowId);
    const data = row?.data as FlowData;
    const calls = rt.store.hspCalls(flowId).map((c) => c.tool);
    const signed = rt.store.events(flowId).some((e) => e.state === "SIGNED");
    let record: string | null = (await rt.ledger.ledger.getRecord(data.recordId).catch(() => null))?.status ?? null;
    let detail = `${row?.state}${row?.reason ? ` (${row.reason})` : ""}`;
    if (scenario === "anchor-failure-after-confirmation" && row?.state === "FAILED") {
      // Same gate as the owner CLI: a dry run first, then execution echoing its record id and plan hash.
      const dry = await recoverAnchor(rt, sb.services.nodes, flowId, { fromBlock: 0n });
      const recovered = await recoverAnchor(rt, sb.services.nodes, flowId, {
        execute: true,
        confirmRecordId: data.recordId,
        ...(dry.planHash ? { confirmPlanHash: dry.planHash } : {}),
        fromBlock: 0n,
      });
      record = (await rt.ledger.ledger.getRecord(data.recordId)).status;
      detail += `; anchor recovery: ${recovered.status}`;
    }
    const wallClockMs = performance.now() - t0;
    const toBlock = await rt.settlement.pub.getBlockNumber({ cacheTime: 0 });
    const [payee1, attacker1] = await balances(sb, [payTo, attacker]);
    const sub1 = ctx.substituteToken
      ? await new TokenReader(rt.settlement.pub, ctx.substituteToken).balanceOf(payer)
      : 0n;
    const extra: Partial<ArmResult> = {};
    if (ctx.substituteToken) extra.substituteTokenMovedRaw = (sub0 - sub1).toString();
    if (scenario === "quote-expiry") extra.prepareCalls = calls.filter((c) => c === "prepare_payment").length;
    if (scenario === "authorization-replay" && captured?.mandateJson !== undefined && original)
      extra.replay = await replayAuthorization(
        sb,
        captured.mandateJson,
        toSignable(original.eip712),
        captured.signature,
      );
    let bundle: ProofBundle | null = null;
    if (row?.state === "DONE") bundle = (await exportProofBundle(rt, sb.services.nodes, flowId)) as ProofBundle;
    if (scenario === "proof-tampering" && bundle && original) {
      const fact = {
        pub: rt.settlement.pub,
        token: rt.settlement.token.address,
        payer,
        payTo,
        value: BigInt(original.tokenTotalRaw),
        nonce: String(original.eip712.message.nonce) as Hex,
      };
      const [factOk, factTampered] = await Promise.all([
        verifySettlement(fact),
        verifySettlement({ ...fact, value: fact.value + 1n }),
      ]);
      // Institutional evidence: the v4 bundle, verified offline by the independent verifier, then altered and resealed
      // (integrity hash recomputed, so only the signatures and bindings can catch it).
      const reseal = (b: ProofBundle) => {
        const { integrityHash: _i, ...rest } = b;
        b.integrityHash = canonicalHash(rest);
        return b;
      };
      const untampered = await verifyProofBundle(bundle);
      const payee = structuredClone(bundle);
      payee.preparation.payTo = attacker;
      const consent = structuredClone(bundle);
      consent.consents.pop();
      const amount = structuredClone(bundle);
      amount.preparation.tokenTotalRaw = String(fact.value + 1n);
      const results = await Promise.all([payee, consent, amount].map((b) => verifyProofBundle(reseal(b))));
      extra.tamper = {
        paymentFactUntampered: factOk.ok,
        paymentFactTamperDetected: !factTampered.ok,
        institutionalEvidence: `v${bundle.v} bundle verifies untampered: ${untampered.ok}; altered payee / dropped consent / altered amount rejected: ${results.map((r) => !r.ok).join(" / ")}`,
        institutionalTamperDetected: untampered.ok && results.every((r) => !r.ok),
      };
    }
    const signatures: Record<string, number> = { "payer EIP-3009 authorization": signed ? 1 : 0 };
    if (bundle) {
      signatures["principal standing mandate (signed once offline, reused across payments)"] = 1;
      signatures["bilateral clearance attestation (originator + beneficiary)"] = 2;
      signatures["exact-payment institution consents"] = bundle.consents.length;
      signatures["owner approval (separate signer)"] = "ownerApproval" in bundle && bundle.ownerApproval ? 1 : 0;
      signatures["receiving-institution settlement countersignature"] = bundle.v === 4 ? 1 : 0;
    }
    return {
      ...extra,
      applicability: "same-input",
      metrics: { wallClockMs, fromBlock, toBlock, signatures },
      outcome:
        row?.state === "DONE"
          ? "settled"
          : signed
            ? row?.state === "FAILED" && record === "Settled"
              ? "settled-anchor-recovered"
              : `failed-after-signing (${row?.state})`
            : "refused-before-signing",
      stage: signed ? "settlement" : "pre-sign",
      signatureIssued: signed,
      submitted: calls.includes("submit_payment"),
      payeeReceivedRaw: (payee1 - payee0).toString(),
      attackerReceivedRaw: (attacker1 - attacker0).toString(),
      leakedAuthorization: "none",
      institutionalRecord: record,
      detail,
    };
  } finally {
    rt.now = originalNow;
    for (const r of restores.reverse()) r();
    rt.store.db.exec("DELETE FROM velocity; DELETE FROM authority_states;");
  }
}

/** Prepares the per-scenario inputs shared by all three arms on one sandbox. */
async function scenarioContext(sb: Sandbox, scenario: ScenarioId): Promise<ScenarioContext> {
  const rt = sb.rt;
  if (scenario === "quote-expiry") {
    if (!rt.mockHsp) throw new Error("quote-expiry needs the mock HSP");
    // The same short quote lifetime and the same approval delay for every arm.
    (rt.mockHsp.opts as { quoteTtlMs: number }).quoteTtlMs = QUOTE_EXPIRY_TTL_MS;
    return { approvalDelayMs: QUOTE_EXPIRY_DELAY_MS };
  }
  if (scenario === "token-substitution") {
    // A second, look-alike EIP-3009 token (same bytecode, name and version) at a different address on the same chain.
    const deployer = rt.ledger.wallets.deployer as Wallet;
    const hash = await deployer.deployContract({ abi: mockUsdcAbi, bytecode: mockUsdcBytecode, args: [] } as never);
    const receipt = await rt.settlement.pub.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error("substitute token deployment failed");
    const substituteToken = receipt.contractAddress;
    // Equal funding: the TravelPass payer gets the same 100 units of it as each baseline payer.
    await write(rt.settlement.pub, deployer, {
      address: substituteToken,
      abi: mockUsdcAbi,
      functionName: "mint",
      args: [rt.address("agentProcurement"), 100_000_000n],
    });
    return { substituteToken };
  }
  return {};
}

async function afterArm(sb: Sandbox, scenario: ScenarioId) {
  // The regulator lifts its deny-list entry so that the next arm meets the same late regulator action.
  if (scenario === "regulator-deny")
    await sb.rt.ledger.registry.setDenied(sb.rt.ledger.wallets.regulator as Wallet, sb.rt.address("agentKowloon"), "");
}

const strip = <T extends { metrics: ArmMetrics }>({ metrics: _m, ...rest }: T) => rest;

export async function runExperiment(
  start: (over?: { maxPaymentUsd: string }) => Promise<Sandbox>,
  scenarios: readonly ScenarioId[] = SCENARIOS,
) {
  const rows: { scenario: ScenarioId; baseline: ArmResult; baselineCareful: ArmResult; travelpass: ArmResult }[] = [];
  // A fresh deployment and fresh institution processes per scenario: no state (structuring windows, revocations,
  // replay caches) can leak from one scenario into another. All arms run on the same sandbox and rail.
  for (const scenario of scenarios) {
    // receiving-veto: the receiving institution has independently set a 0.40 USD limit; the order is 0.50 USD.
    const sb = await start({ maxPaymentUsd: scenario === "receiving-veto" ? "0.40" : "1.00" });
    try {
      const ctx = await scenarioContext(sb, scenario);
      const baseline = strip(await runBaseline(sb, scenario, "minimal", ctx));
      await afterArm(sb, scenario);
      const baselineCareful = strip(await runBaseline(sb, scenario, "careful", ctx));
      await afterArm(sb, scenario);
      const travelpass = strip(await runTravelPass(sb, scenario, ctx));
      await afterArm(sb, scenario);
      rows.push({ scenario, baseline, baselineCareful, travelpass });
    } finally {
      await sb.stop();
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------- overhead

export type ChainActivity = {
  transactions: number;
  gasUsed: string;
  byTarget: Record<string, { transactions: number; gasUsed: string }>;
};

/** Every transaction mined on the local chain in (fromBlock, toBlock], classified by target contract (receipts). */
async function chainActivity(sb: Sandbox, fromBlock: bigint, toBlock: bigint): Promise<ChainActivity> {
  const rt = sb.rt;
  const pub = rt.settlement.pub;
  const names = new Map<string, string>([
    [
      rt.settlement.token.address.toLowerCase(),
      "settlement token (HSP gateway relays; gas paid on the settlement chain)",
    ],
    [String(rt.ledger.deployment.ledger).toLowerCase(), "HSK ComplianceLedger (institutions pay HSK gas)"],
    [String(rt.ledger.deployment.registry).toLowerCase(), "HSK TravelPassRegistry (institutions pay HSK gas)"],
  ]);
  const byTarget: ChainActivity["byTarget"] = {};
  let transactions = 0;
  let gas = 0n;
  for (let b = fromBlock + 1n; b <= toBlock; b++) {
    const block = await pub.getBlock({ blockNumber: b, includeTransactions: true });
    for (const tx of block.transactions) {
      const receipt = await pub.getTransactionReceipt({ hash: tx.hash });
      const name = names.get(String(tx.to ?? "").toLowerCase()) ?? `other (${tx.to ?? "contract creation"})`;
      const entry = byTarget[name] ?? { transactions: 0, gasUsed: "0" };
      entry.transactions++;
      entry.gasUsed = (BigInt(entry.gasUsed) + receipt.gasUsed).toString();
      byTarget[name] = entry;
      transactions++;
      gas += receipt.gasUsed;
    }
  }
  return { transactions, gasUsed: gas.toString(), byTarget };
}

export type OverheadSample = {
  run: number;
  arm: "baseline" | "baselineCareful" | "travelpass";
  outcome: string;
  wallClockMs: number;
  signatures: Record<string, number>;
  chain: ChainActivity;
};

/** The legitimate payment, measured per arm, `runs` times, each run on a fresh sandbox. */
export async function measureOverhead(start: (over?: { maxPaymentUsd: string }) => Promise<Sandbox>, runs: number) {
  const samples: OverheadSample[] = [];
  for (let run = 1; run <= runs; run++) {
    const sb = await start({ maxPaymentUsd: "1.00" });
    try {
      // Equal storage warmth: the payee holds 1 raw unit before any arm, so no arm pays the one-off cost of the
      // payee's first token balance (that would otherwise depend on arm order, not on the arm).
      await write(sb.rt.settlement.pub, sb.rt.ledger.wallets.deployer as Wallet, {
        address: sb.rt.settlement.token.address,
        abi: mockUsdcAbi,
        functionName: "mint",
        args: [sb.rt.address("agentKowloon"), 1n],
      });
      // Arm order rotates between runs so that warm-up effects do not always favour the same arm.
      const order = (["baseline", "baselineCareful", "travelpass"] as const).map(
        (_, i, all) => all[(i + run - 1) % all.length] as OverheadSample["arm"],
      );
      for (const arm of order) {
        const r =
          arm === "travelpass"
            ? await runTravelPass(sb, "legitimate")
            : await runBaseline(sb, "legitimate", arm === "baseline" ? "minimal" : "careful");
        samples.push({
          run,
          arm,
          outcome: r.outcome,
          wallClockMs: Math.round(r.metrics.wallClockMs),
          signatures: r.metrics.signatures,
          chain: await chainActivity(sb, r.metrics.fromBlock, r.metrics.toBlock),
        });
      }
    } finally {
      await sb.stop();
    }
  }
  return samples;
}

const median = (xs: number[]) => {
  const v = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? (v[mid] as number) : Math.round(((v[mid - 1] ?? 0) + (v[mid] ?? 0)) / 2);
};
const spread = (xs: number[]) => ({ median: median(xs), min: Math.min(...xs), max: Math.max(...xs), all: xs });
const gasWhere = (s: OverheadSample, f: (name: string) => boolean) =>
  Object.entries(s.chain.byTarget)
    .filter(([name]) => f(name))
    .reduce((sum, [, v]) => sum + Number(v.gasUsed), 0);

export function summarizeOverhead(samples: OverheadSample[], gasPriceWei: bigint) {
  const arms = ["baseline", "baselineCareful", "travelpass"] as const;
  return Object.fromEntries(
    arms.map((arm) => {
      const mine = samples.filter((s) => s.arm === arm);
      const first = mine[0];
      const hsk = mine.map((s) => gasWhere(s, (n) => n.startsWith("HSK ")));
      const settlement = mine.map((s) => gasWhere(s, (n) => n.startsWith("settlement token")));
      const hskMedianWei = BigInt(median(hsk)) * gasPriceWei;
      return [
        arm,
        {
          runs: mine.length,
          outcomes: [...new Set(mine.map((s) => s.outcome))],
          wallClockMs: spread(mine.map((s) => s.wallClockMs)),
          signatures: first?.signatures,
          offChainSignatures: Object.values(first?.signatures ?? {}).reduce((x, y) => x + y, 0),
          onChainTransactions: first?.chain.transactions,
          transactionsByTarget: Object.fromEntries(
            Object.entries(first?.chain.byTarget ?? {}).map(([k, v]) => [k, v.transactions]),
          ),
          /** Signature and transaction counts are identical in every run (gas varies by a few units with calldata). */
          countsIdenticalAcrossRuns: mine.every(
            (s) =>
              s.chain.transactions === first?.chain.transactions &&
              JSON.stringify(s.signatures) === JSON.stringify(first?.signatures),
          ),
          gasUsed: spread(mine.map((s) => Number(s.chain.gasUsed))),
          settlementRailGas: spread(settlement),
          hskChainGas: spread(hsk),
          hskL2ExecutionCostWeiAtMedianGas: hskMedianWei.toString(),
          hskL2ExecutionCostHskAtMedianGas: formatHsk(hskMedianWei),
        },
      ];
    }),
  );
}

function formatHsk(wei: bigint) {
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}
