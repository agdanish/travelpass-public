import { assertWriteAllowed } from "@travelpass/config";
import type { Address, Hex } from "viem";
import { isAddress } from "viem";
import { loadInstitutionOperator } from "../services/node/src/institution-operator";
import type { InstitutionId } from "../services/node/src/world";
import { arg } from "./lib";

/**
 * Institution administration with the institution's OWN operator credential (never the coordinator's token):
 *
 *   pnpm institution:admin freeze   --institution HARBOUR-HK --secrets <hk>/.env.local --descriptor <world.json> --agent 0x.. [--reason SUSPICIOUS_ACTIVITY]
 *   pnpm institution:admin unfreeze --institution HARBOUR-HK --secrets <hk>/.env.local --descriptor <world.json> --agent 0x..
 *   pnpm institution:admin void     --institution HANGANG-KR --secrets <kr>/.env.local --descriptor <world.json> --flow <id> --record 0x.. --reason CODE
 *
 * Writes the ledger chain through the institution itself; a mainnet write additionally needs CONFIRM_MAINNET.
 * Prints the transaction hash only, never a credential.
 */
const mode = process.argv[2];
try {
  const institution = arg("institution") as InstitutionId;
  const secrets = arg("secrets");
  const descriptor = arg("descriptor");
  if ((institution !== "HANGANG-KR" && institution !== "HARBOUR-HK") || !secrets || !descriptor)
    throw new Error("--institution, --secrets and --descriptor required");
  const { chainId, client } = loadInstitutionOperator({ institution, secrets, descriptor });
  assertWriteAllowed(chainId, process.env.CONFIRM_MAINNET);
  let result: unknown;
  if (mode === "freeze" || mode === "unfreeze") {
    const agent = arg("agent");
    if (!agent || !isAddress(agent)) throw new Error("--agent <address> required");
    const tx = await client.setAgentStatus(
      agent as Address,
      mode === "freeze" ? "Frozen" : "Active",
      mode === "freeze" ? (arg("reason") ?? "SUSPICIOUS_ACTIVITY") : "",
    );
    result = { txHash: tx.hash, status: mode === "freeze" ? "Frozen" : "Active" };
  } else if (mode === "void") {
    const flow = arg("flow");
    const record = arg("record");
    const reason = arg("reason");
    if (!flow || !record || !/^0x[0-9a-fA-F]{64}$/.test(record) || !reason)
      throw new Error("--flow, --record and --reason required");
    result = { txHash: (await client.voidRecord(flow, record as Hex, reason)).hash };
  } else throw new Error("usage: institution:admin freeze|unfreeze|void");
  console.log(JSON.stringify({ ok: true, mode, institution, result }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, mode, error: (error as Error).message.split("\n")[0] }));
  process.exitCode = 1;
}
