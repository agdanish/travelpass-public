import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import {
  findPinnedToken,
  IsolatedDeploymentSchema,
  ledgerChainId,
  parseEnvVars,
  resolveKeys,
} from "@travelpass/config";
import type { Address } from "viem";
import { writeInstitutionProfiles } from "../services/node/src/isolated-profile";
import { arg } from "./lib";

// Offline owner bootstrap only: no chain transaction, payment, or RPC call.
try {
  const source = arg("secrets");
  const descriptorFile = arg("descriptor");
  const root = arg("out");
  if (!source || basename(source) !== ".env.local" || !descriptorFile || !root)
    throw new Error("A source .env.local, descriptor, and unused output directory are required");
  if (process.platform !== "win32" && statSync(source).mode & 0o077) throw new Error("Source must have mode 600");
  const env = parseEnvVars(parseEnv(readFileSync(source, "utf8")));
  const descriptor = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(descriptorFile, "utf8")));
  if (ledgerChainId(env.LEDGER_NETWORK) !== descriptor.deployment.chainId) throw new Error("Network mismatch");
  const keys = resolveKeys(env, descriptor.deployment.chainId);
  // Optional separately provisioned payer signer: --owner-approver <address> --signer-max-raw <n> --signer-daily-raw <n>.
  // Only the approver's PUBLIC address is accepted here; the owner keeps that key in a profile of their own.
  let payerSigner: Parameters<typeof writeInstitutionProfiles>[0]["payerSigner"];
  if (descriptor.payerSigner) {
    const approver = arg("owner-approver");
    const maxRaw = arg("signer-max-raw");
    const dailyRaw = arg("signer-daily-raw");
    const token = findPinnedToken(descriptor.settlement.chainId, descriptor.settlement.token);
    if (
      !approver ||
      !/^0x[0-9a-fA-F]{40}$/.test(approver) ||
      !maxRaw ||
      !dailyRaw ||
      !/^\d+$/.test(maxRaw) ||
      !/^\d+$/.test(dailyRaw)
    )
      throw new Error("payer signer provisioning arguments required");
    if (!token) throw new Error("settlement token is not pinned");
    payerSigner = {
      ownerApprover: approver as Address,
      tokenDecimals: token.decimals,
      maxPerPaymentRaw: BigInt(maxRaw),
      dailyBudgetRaw: BigInt(dailyRaw),
    };
  }
  // Optional --llm <file>: an owner-made mode-600 file holding ONLY LLM_PROVIDER, LLM_MODEL, LLM_API_KEY and
  // LLM_BASE_URL. It goes into the coordinator profile only (advisory model; no payment authority).
  let llm: Parameters<typeof writeInstitutionProfiles>[0]["llm"];
  const llmFile = arg("llm");
  if (llmFile) {
    if (process.platform !== "win32" && statSync(llmFile).mode & 0o077) throw new Error("LLM file must have mode 600");
    const raw = parseEnv(readFileSync(llmFile, "utf8"));
    const allowed = ["LLM_PROVIDER", "LLM_MODEL", "LLM_API_KEY", "LLM_BASE_URL"];
    if (Object.keys(raw).some((k) => !allowed.includes(k)))
      throw new Error(`LLM file may only hold ${allowed.join(", ")}`);
    const parsed = parseEnvVars({ ...raw, LEDGER_NETWORK: env.LEDGER_NETWORK });
    if (parsed.LLM_PROVIDER === "none" || !parsed.LLM_MODEL)
      throw new Error("LLM file needs LLM_PROVIDER and LLM_MODEL");
    llm = {
      provider: parsed.LLM_PROVIDER,
      model: parsed.LLM_MODEL,
      ...(parsed.LLM_API_KEY ? { apiKey: parsed.LLM_API_KEY } : {}),
      ...(parsed.LLM_BASE_URL ? { baseUrl: parsed.LLM_BASE_URL } : {}),
    };
  }
  await writeInstitutionProfiles({
    root,
    descriptor,
    env,
    keys,
    ...(payerSigner ? { payerSigner } : {}),
    ...(llm ? { llm } : {}),
  });
  console.log("Isolated profiles created. Keep source and output credentials private; no chain writes performed.");
} catch (error) {
  // Our own refusal reasons name settings, never values; other errors are reported by class only.
  const own = error instanceof Error && !(error as { issues?: unknown }).issues ? error.message.split("\n")[0] : null;
  console.error(
    `Profile creation refused${own ? `: ${own}` : ""}. Check source permissions, configuration and unused output path locally.`,
  );
  process.exitCode = 1;
}
