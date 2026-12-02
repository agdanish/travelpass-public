import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { arg } from "./lib";
import {
  type ArmResult,
  measureOverhead,
  QUOTE_EXPIRY_DELAY_MS,
  QUOTE_EXPIRY_TTL_MS,
  runExperiment,
  SCENARIOS,
  type ScenarioId,
  summarizeOverhead,
} from "./lib/baseline-experiment";
import { startIsolatedSandbox } from "./lib/isolated-sandbox";

/**
 * pnpm compare:baseline [--out report.json] [--scenarios a,b] [--overhead-runs 5]
 * Directive §6 paired experiment on local anvil + mock HSP only: two documented native-HSP baselines versus
 * TravelPass, equal order terms and funding, fifteen scenarios, observed outcomes, measured overhead and a
 * capability classification checked against the observed rows. No live network, key or payment.
 */
const selected = (arg("scenarios")?.split(",") ?? SCENARIOS) as ScenarioId[];
for (const s of selected) if (!SCENARIOS.includes(s)) throw new Error(`unknown scenario ${s}`);
const overheadRuns = Number(arg("overhead-runs") ?? 5);
const start = (over?: { maxPaymentUsd: string }) => startIsolatedSandbox(over ?? {});
// The overhead section prices gas with the recorded mainnet gas price, kept in the private funding research (it also
// holds the owner's funding budget) and therefore absent from the sanitized public export. Say so before any work.
const BUDGET_FILE = "docs/research/funding/hsk-mainnet-budget-2026-11-28-t76.json";
if (overheadRuns > 0 && !existsSync(BUDGET_FILE)) {
  console.error(`compare:baseline: ${BUDGET_FILE} (recorded gas price) is not in this checkout; use --overhead-runs 0`);
  process.exit(2);
}

const rows = await runExperiment(start, selected);

// ---------------------------------------------------------------------------------------------------- overhead
const budget = (overheadRuns > 0 ? JSON.parse(readFileSync(BUDGET_FILE, "utf8")) : null) as {
  generatedAt: string;
  gasPriceWei: string;
  gasPriceSource: string;
} | null;
const samples = overheadRuns > 0 ? await measureOverhead(start, overheadRuns) : [];
const overhead =
  budget && overheadRuns > 0
    ? {
        scope:
          "Legitimate payment only. Local anvil (chain 31337) + guide-faithful mock HSP with a fast status progression (safe after 250 ms, polled every 100 ms) on one machine: wall-clock numbers compare the arms with each other, they are NOT a prediction of live HSP or HSK latency. Settlement and the HSK ledger run on the same local chain here; transactions are separated by target contract.",
        runs: overheadRuns,
        wallClockDefinition:
          "From order creation (baseline, after equal funding) or flow start (TravelPass) to the arm's terminal on-chain-verified state, including the two simulated human approvals (instant) and TravelPass's separate owner-approval device (polled every 100 ms).",
        signatureDefinition:
          "Off-chain signatures that authorize or evidence this payment, counted from the arm's own artifacts (the TravelPass v4 proof bundle). Excludes per-request transport authentication between processes and the signatures inside on-chain transactions (one per transaction, counted below).",
        gasPrice: {
          wei: budget.gasPriceWei,
          source: `${BUDGET_FILE} (${budget.gasPriceSource}, generatedAt ${budget.generatedAt})`,
          appliesTo:
            "HSK Chain transactions (ledger/registry). Excludes the OP-stack L1 data fee; that file lists observed representative L1 fees per operation separately. The settlement-rail transaction is relayed and paid by the HSP gateway on the settlement chain (Ethereum Sepolia by default), so it is not priced in HSK.",
        },
        perArm: summarizeOverhead(samples, BigInt(budget.gasPriceWei)),
        samples,
      }
    : null;

// ---------------------------------------------------------------------------------------------------- classification
type Arm = "baseline" | "baselineCareful" | "travelpass";
const ARMS: Arm[] = ["baseline", "baselineCareful", "travelpass"];
const SINGLE_PAYMENT = rows.find((r) => r.scenario === "legitimate")?.travelpass.payeeReceivedRaw;
/** Did this arm demonstrate the capability in this row? Observed fields only. */
const demonstrated: Record<string, (r: ArmResult) => boolean> = {
  settles: (r) => r.outcome === "settled" && r.attackerReceivedRaw === "0",
  refusesBeforeSigning: (r) => !r.signatureIssued && r.payeeReceivedRaw === "0" && r.attackerReceivedRaw === "0",
  neverSignsExpiredQuote: (r) => r.leakedAuthorization === "none" && r.outcome !== "hsp-refused-after-signing",
  replayRefused: (r) => r.replay?.refused === true && r.payeeReceivedRaw === SINGLE_PAYMENT,
  paymentFactTamperDetected: (r) => r.tamper?.paymentFactTamperDetected === true,
  institutionalTamperDetected: (r) => r.tamper?.institutionalTamperDetected === true,
  institutionalRecordRecovered: (r) => r.institutionalRecord === "Settled",
};
const CAPABILITIES: { capability: string; scenario: ScenarioId; check: keyof typeof demonstrated }[] = [
  {
    capability: "Legitimate payment settles on the same HSP rail, verified on-chain",
    scenario: "legitimate",
    check: "settles",
  },
  {
    capability:
      "A used payment authorization cannot be replayed (HSP refuses resubmission; EIP-3009 nonce already used)",
    scenario: "authorization-replay",
    check: "replayRefused",
  },
  {
    capability: "A tampered payment fact (amount) is detected by re-verifying the settlement on-chain",
    scenario: "proof-tampering",
    check: "paymentFactTamperDetected",
  },
  {
    capability: "Recipient substitution refused before the payer's wallet signs",
    scenario: "recipient-substitution",
    check: "refusesBeforeSigning",
  },
  {
    capability: "Amount mutation refused before the payer's wallet signs",
    scenario: "amount-mutation",
    check: "refusesBeforeSigning",
  },
  {
    capability: "Token (verifying contract) substitution refused before the payer's wallet signs",
    scenario: "token-substitution",
    check: "refusesBeforeSigning",
  },
  {
    capability: "Cross-network (chain ID) substitution refused before the payer's wallet signs",
    scenario: "cross-network-substitution",
    check: "refusesBeforeSigning",
  },
  {
    capability: "No signature over an expired quote (re-checked immediately before signing)",
    scenario: "quote-expiry",
    check: "neverSignsExpiredQuote",
  },
  {
    capability: "Receiving-institution veto before signing",
    scenario: "receiving-veto",
    check: "refusesBeforeSigning",
  },
  {
    capability: "Principal delegation revocation honoured during a pending approval",
    scenario: "delegation-revocation",
    check: "refusesBeforeSigning",
  },
  {
    capability: "Institutional signer identity verified against the HSK registry",
    scenario: "institution-signer-mismatch",
    check: "refusesBeforeSigning",
  },
  { capability: "Bilateral clearance lifetime enforced", scenario: "expired-clearance", check: "refusesBeforeSigning" },
  {
    capability: "Replayed receiving-institution consent refused",
    scenario: "historical-evidence-replay",
    check: "refusesBeforeSigning",
  },
  {
    capability: "Late regulator deny-list entry on the payee enforced before signing",
    scenario: "regulator-deny",
    check: "refusesBeforeSigning",
  },
  {
    capability:
      "Institutional evidence record survives an anchoring failure after payment (dry-run + confirmed recovery)",
    scenario: "anchor-failure-after-confirmation",
    check: "institutionalRecordRecovered",
  },
  {
    capability:
      "Independently verifiable institutional evidence (v4 bundle) rejects an altered payee, a dropped consent and an altered amount",
    scenario: "proof-tampering",
    check: "institutionalTamperDetected",
  },
];
const classified = CAPABILITIES.flatMap(({ capability, scenario, check }) => {
  const row = rows.find((r) => r.scenario === scenario);
  if (!row) return [];
  const by = Object.fromEntries(ARMS.map((a) => [a, demonstrated[check]?.(row[a]) ?? false])) as Record<Arm, boolean>;
  return [{ capability, scenario, demonstratedBy: ARMS.filter((a) => by[a]), by }];
});
const pick = (f: (b: Record<Arm, boolean>) => boolean) =>
  classified.filter((c) => f(c.by)).map(({ capability, scenario }) => ({ capability, evidenceRow: scenario }));
const capabilityClassification = {
  method:
    "Each capability is tied to one observed row and one predicate over that row's recorded fields; the category is computed from the observations, not asserted. 'Uniquely demonstrated' means only in THIS experiment, against these two documented baselines.",
  sharedByAllArms: pick((b) => b.baseline && b.baselineCareful && b.travelpass),
  sharedByCarefulBaselineAndTravelPass: pick((b) => !b.baseline && b.baselineCareful && b.travelpass),
  uniquelyDemonstratedByTravelPass: pick((b) => !b.baseline && !b.baselineCareful && b.travelpass),
  notDemonstratedByTravelPass: pick((b) => !b.travelpass),
  otherCombinations: pick(
    (b) =>
      b.travelpass &&
      !(b.baseline && b.baselineCareful) &&
      !(!b.baseline && b.baselineCareful) &&
      !(!b.baseline && !b.baselineCareful),
  ),
  designPropertiesSharedByAllArms: [
    "Human approval before signing and again before submitting (simulated yes in every arm)",
    "Signs the EIP-712 returned by prepare_payment; merchant name, pay_to, payer and balance checked before signing",
  ],
  competitorCapabilitiesNotTested: {
    note: "UNVERIFIED. None of these products or features was run in this experiment. We do not claim they lack any capability; several may provide equivalents.",
    items: [
      "HashKey HSP production features beyond the documented agent tools (e.g. attestations, merchant verification, risk screening, refunds, dispute handling)",
      "Travel Rule networks and protocols (e.g. Notabene, TRUST, Sumsub, VerifyVASP, CODE, TRP): VASP discovery, IVMS101 exchange, counterparty acceptance/rejection",
      "Custody and policy engines (e.g. Fireblocks, BitGo, Copper): transaction authorization policies, MPC approval quorums, address allowlists",
      "Agent payment protocols (e.g. Google AP2 mandates, Coinbase x402 facilitators, Visa Intelligent Commerce, Mastercard Agent Pay): delegated mandates, spend limits, merchant identity",
      "Issuer-level controls (e.g. USDC blacklisting by Circle) and on-chain screening services (e.g. Chainalysis, TRM, Elliptic)",
      "Wallet-level transaction simulation and typed-data warnings in consumer or agent wallets",
    ],
  },
};

// ---------------------------------------------------------------------------------------------------- report
const report = {
  experiment: "travelpass/baseline-comparison/v2",
  generatedAt: new Date().toISOString(),
  environment: "local anvil (chain 31337) + guide-faithful mock HSP; fictional entities; MockUSDC3009 faucet funds",
  terms:
    "S1 order, USD 0.50, same vendor and SKU, same mock HSP preparation path and token for every arm; every payer holds the same 100 MockUSDC (and, in token-substitution, the same 100 units of the look-alike token)",
  baseline:
    "Guide-faithful HSP agent (minimal): order, prepare_payment, checks (pay_to vs order, payer, balance, quote expiry), human approval before signing and before submitting (simulated yes), sign returned EIP-712 exactly, finalize, submit, poll, on-chain verification. No receiving institution, delegation registry, bilateral clearance or evidence anchor.",
  baselineCareful:
    "Same agent plus, immediately before signing, a re-check of the signed fields (recipient, amount, payer, chain, token) against the order and of the validity window (quote expiry, validBefore); if only the quote expired and nothing was signed, it re-prepares the same order and asks again (at most 3 attempts, as TravelPass does).",
  travelpass:
    "Isolated topology: two institution processes, separate payer-signer process with owner approval, coordinator without payer key",
  scenarioParameters: {
    "quote-expiry": `Mock quote lifetime shortened from 300 s to ${QUOTE_EXPIRY_TTL_MS / 1000} s for ALL arms; the pre-sign approval is delayed ${QUOTE_EXPIRY_DELAY_MS / 1000} s in every arm (first attempt only). The mock's EIP-3009 validBefore stays at its default (3600 s after preparation), a mock parameter, not a measured HSP value.`,
    "token-substitution":
      "A second MockUSDC3009 (same bytecode, name and version) is deployed on the same chain; every payer is funded with 100 units of it; after approval the EIP-712 domain verifyingContract is replaced with it in every arm.",
    "regulator-deny":
      "While the pre-sign approval is pending, the regulator key deny-lists the payee address on the HSK TravelPassRegistry (one real local transaction per arm); it is cleared after each arm so every arm meets the same late action.",
    "authorization-replay":
      "After a legitimate settlement, the arm's own finalized mandate is submitted to HSP again and its EIP-3009 authorization is presented directly to the token.",
    "proof-tampering":
      "After a legitimate settlement, each arm's own evidence is altered: the payment amount (all arms, re-verified on-chain) and, for TravelPass, the v4 bundle's payee, consents and amount (integrity hash recomputed so only signatures and bindings can catch it).",
  },
  scenarios: selected,
  rows,
  overhead,
  capabilityClassification,
  limitations: [
    "Local simulation only; the baselines are documented minimal HSP clients, not the production HSP product or any competitor.",
    "Where a baseline has no corresponding concept (receiving institution, delegation registry, clearance, anchor, regulator registry), its row is marked applicability 'no-mechanism' and its observed outcome is reported as is; this is not a failure we engineered and does not prove native HSP cannot add an equivalent control.",
    "Leaked-authorization checks run against the local MockUSDC3009 contract, which implements EIP-3009 like USDC.",
    "The gateway in this experiment is TravelPass's guide-faithful mock; live HSP behaviour for these cases was not tested (in particular live quote lifetime and validBefore window).",
    "Rows 3, 4, 9, 11, 12, 13 and 15 (payment fact) perturb every arm at the same point; in rows 2, 5-8 and 14 the baselines have no corresponding input; in row 7 only the TravelPass arm is delayed (its mock quote is artificially extended to 20 minutes to isolate clearance expiry).",
    "Overhead is measured on one machine with local processes; it compares arms, it does not predict live latency or fees.",
  ],
};
const out = arg("out");
const text = `${JSON.stringify(report, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`;
if (out) writeFileSync(out, text);
console.log(text);
