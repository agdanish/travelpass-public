/**
 * pnpm verify:blockscout --network hsk-testnet|hsk-mainnet
 * Verifies both contracts on Blockscout from contracts/artifacts/*.json (Solidity standard-JSON input,
 * proven to reproduce the deployed bytecode). No Foundry needed on the server.
 * Exits non-zero unless Blockscout itself reports both contracts `is_verified` (submission alone is not verification:
 * Blockscout verifies asynchronously, so the script polls GET /api/v2/smart-contracts/<address>, bounded).
 * Fallback (with Foundry): forge verify-contract <addr> <path>:<Name> --chain-id <id> --verifier blockscout --verifier-url <explorer>/api/
 */
import { readFileSync } from "node:fs";
import { chainInfo, fromRoot, requireDeployment } from "@travelpass/config";
import { encodeAbiParameters } from "viem";
import { info, env as loadEnv, network, ok, warn } from "./lib";

type Name = "TravelPassRegistry" | "ComplianceLedger";
export type VerifyDeps = {
  explorer: string;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** Builds the standard-input form for one contract. */
  form: (name: Name, ctorArgs: `0x${string}`) => FormData;
  pollMs?: number;
  maxPolls?: number;
  log?: { ok: (s: string) => void; info: (s: string) => void; warn: (s: string) => void };
};
export type VerifyResult = "verified" | "already-verified" | "http-error" | "not-verified-in-time";

/** True only when Blockscout answers 200 with `is_verified: true`; any error or other answer is "not (yet) verified". */
async function isVerified(d: VerifyDeps, address: string): Promise<boolean> {
  try {
    const res = await d.fetch(`${d.explorer}/api/v2/smart-contracts/${address}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return false;
    return ((await res.json()) as { is_verified?: unknown }).is_verified === true;
  } catch {
    return false;
  }
}

export async function verifyContract(
  d: VerifyDeps,
  name: Name,
  address: string,
  ctorArgs: `0x${string}`,
): Promise<VerifyResult> {
  const log = d.log ?? { ok, info, warn };
  log.info(`${d.explorer}/address/${address}?tab=contract`);
  // Idempotent: a retry of the stage does not resubmit (Blockscout may refuse a second submission).
  if (await isVerified(d, address)) {
    log.ok(`${name} is already verified`);
    return "already-verified";
  }
  const url = `${d.explorer}/api/v2/smart-contracts/${address}/verification/via/standard-input`;
  let res: Response;
  try {
    res = await d.fetch(url, { method: "POST", body: d.form(name, ctorArgs), signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    log.warn(`${name}: submission failed: ${(error as Error).message}`);
    return "http-error";
  }
  const body = await res.text().catch(() => "");
  if (!res.ok) {
    log.warn(`${name}: HTTP ${res.status} ${body.slice(0, 200)}`);
    return "http-error";
  }
  log.ok(`${name} submitted for verification: ${body.slice(0, 120)}`);
  const polls = d.maxPolls ?? 18;
  for (let i = 0; i < polls; i++) {
    await d.sleep(d.pollMs ?? 5_000);
    if (await isVerified(d, address)) {
      log.ok(`${name} verified (is_verified: true)`);
      return "verified";
    }
  }
  log.warn(`${name}: submitted, but Blockscout does not report is_verified after ${polls} checks`);
  return "not-verified-in-time";
}

export const succeeded = (r: VerifyResult) => r === "verified" || r === "already-verified";

async function main() {
  const env = loadEnv();
  const { chainId } = network(env);
  const explorer = chainInfo(chainId).explorer;
  if (!explorer) throw new Error("no explorer for this network");
  const d = requireDeployment(chainId);
  const deps: VerifyDeps = {
    explorer,
    fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    form: (name, ctorArgs) => {
      const a = JSON.parse(readFileSync(fromRoot("contracts", "artifacts", `${name}.json`), "utf8"));
      const form = new FormData();
      form.set("compiler_version", a.compiler);
      form.set("contract_name", name);
      form.set("license_type", "mit");
      form.set("autodetect_constructor_args", "false");
      form.set("constructor_args", ctorArgs.slice(2));
      form.set(
        "files[0]",
        new Blob([JSON.stringify(a.standardJsonInput)], { type: "application/json" }),
        `${name}.json`,
      );
      return form;
    },
  };
  const results = [
    await verifyContract(
      deps,
      "TravelPassRegistry",
      d.registry,
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }],
        [d.deployer as `0x${string}`, d.regulator as `0x${string}`],
      ),
    ),
    await verifyContract(
      deps,
      "ComplianceLedger",
      d.ledger,
      encodeAbiParameters([{ type: "address" }], [d.registry as `0x${string}`]),
    ),
  ];
  if (!results.every(succeeded)) {
    warn(`not source-verified: ${results.join(", ")}`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("scripts/verify-blockscout.ts")) await main();
