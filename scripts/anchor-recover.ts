import { createInterface } from "node:readline/promises";
import { arg } from "./lib";

/**
 * Owner-run settlement-anchor recovery client (services/node/src/anchor-recovery.ts).
 *
 *   pnpm anchor:recover --coordinator http://127.0.0.1:4000 --flow <flow-id> [--from-block N]
 *   pnpm anchor:recover ... --execute --confirm-record <record-id-from-the-dry-run>
 *
 * Always prints the dry run first. Execution additionally needs the record id typed back and "yes" at the terminal,
 * and it echoes the dry run's planHash so exactly the reviewed plan is written (or nothing).
 * It never pays, signs a payment, creates an order or resubmits; it writes at most one HSK settle() for a payment that
 * is already confirmed on the settlement chain. The approver credential is read from APPROVER_TOKEN in the owner's
 * own shell and is never printed.
 */
const coordinator = arg("coordinator") ?? "http://127.0.0.1:4000";
const flow = arg("flow");
const fromBlock = arg("from-block");
const execute = process.argv.includes("--execute");
const confirm = arg("confirm-record");

async function call(body: Record<string, unknown>) {
  const response = await fetch(
    new URL(`/api/flows/${encodeURIComponent(flow as string)}/recover-anchor`, coordinator),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.APPROVER_TOKEN ? { authorization: `Bearer ${process.env.APPROVER_TOKEN}` } : {}),
      },
      body: JSON.stringify({ ...body, ...(fromBlock ? { fromBlock } : {}) }),
      redirect: "error",
    },
  );
  return {
    http: response.status,
    body: (await response.json()) as { status?: string; plan?: { recordId?: string }; planHash?: string },
  };
}

async function main() {
  if (!flow) throw new Error("--flow <flow-id> required");
  if (fromBlock !== undefined && !/^\d{1,20}$/.test(fromBlock)) throw new Error("--from-block must be a block number");
  const dry = await call({});
  console.log(JSON.stringify(dry.body, null, 2));
  if (!execute || dry.body.status !== "dry-run") {
    process.exitCode = dry.body.status === "dry-run" || dry.body.status === "already-anchored" ? 0 : 2;
    return;
  }
  const recordId = dry.body.plan?.recordId;
  if (!confirm || confirm.toLowerCase() !== recordId?.toLowerCase())
    throw new Error("--confirm-record must equal the record id printed by the dry run");
  if (!process.stdin.isTTY) throw new Error("Execution requires an interactive terminal");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Write one settle() anchor for record ${recordId}? Type yes: `);
  rl.close();
  if (answer.trim() !== "yes") {
    console.log("Not executed.");
    return;
  }
  const done = await call({ execute: true, confirmRecordId: recordId, confirmPlanHash: dry.body.planHash });
  console.log(JSON.stringify(done.body, null, 2));
  process.exitCode = done.body.status === "anchored" || done.body.status === "already-anchored" ? 0 : 2;
}
void main().catch((error: Error) => {
  console.error(`anchor:recover stopped: ${error.message}. No payment was made.`);
  process.exitCode = 1;
});
