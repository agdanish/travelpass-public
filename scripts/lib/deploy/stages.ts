import type { StageDef } from "./context";
import {
  cleanup,
  evidencePack,
  exportStage,
  independentVerify,
  OWNER_ITEMS,
  publish,
  publishVerify,
} from "./stages-finish";
import { audit, ledgerCheck, llmProvision, payment, proof, readiness, refusal, stop } from "./stages-live";
import { MAINNET_SETUP } from "./stages-mainnet";
import {
  configCheck,
  descriptor,
  measure,
  ownerKey,
  PREPARE,
  profiles,
  servicesStage,
  sourceProfile,
} from "./stages-prepare";

/**
 * The deployment sequence, in order. It automates DEPLOYMENT_COMMAND_CENTRE_2026-11-30.md steps A–Q; owner-only items
 * (0, S, T) are tracked but never executed. Each approval stage is a genuine owner decision boundary.
 */
export const STAGES: StageDef[] = [
  ...PREPARE,
  sourceProfile("testnet"),
  ownerKey,
  descriptor("testnet"),
  profiles("testnet"),
  configCheck("testnet"),
  llmProvision("testnet"),
  servicesStage("testnet"),
  measure("idle", "testnet", ["services-testnet"]),
  readiness("testnet"),
  payment("testnet"),
  audit("testnet"),
  proof("testnet"),
  refusal("testnet", "S2"),
  refusal("testnet", "S3"),
  ledgerCheck("testnet"),
  // Optional AI-driven payment (natural-language objective -> genuine model -> PROCURE). When it is model-driven and
  // fully verified, the planned mainnet payment (s1-mainnet) uses the same path; otherwise mainnet stays S1.
  payment("testnet", "ai"),
  audit("testnet", "ai"),
  proof("testnet", "ai"),
  measure("after", "testnet", ["ledger-testnet"]),
  stop("testnet"),
  ...MAINNET_SETUP,
  sourceProfile("mainnet"),
  descriptor("mainnet"),
  profiles("mainnet"),
  configCheck("mainnet"),
  servicesStage("mainnet"),
  readiness("mainnet"),
  payment("mainnet"),
  audit("mainnet"),
  proof("mainnet"),
  refusal("mainnet", "S2"),
  refusal("mainnet", "S3"),
  ledgerCheck("mainnet"),
  measure("after", "mainnet", ["ledger-mainnet"]),
  stop("mainnet"),
  independentVerify,
  evidencePack,
  exportStage,
  publish,
  publishVerify,
  ...OWNER_ITEMS,
  cleanup,
];

export const stageById = (id: string) => STAGES.find((s) => s.id === id);

export function validateStageTable(stages: StageDef[] = STAGES) {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const s of stages) {
    if (seen.has(s.id)) problems.push(`duplicate stage ${s.id}`);
    for (const r of s.requires) if (!seen.has(r)) problems.push(`${s.id} requires ${r}, which is not an earlier stage`);
    if (s.kind === "approval" && !s.propose) problems.push(`${s.id} is an approval stage without propose()`);
    seen.add(s.id);
  }
  return problems;
}
