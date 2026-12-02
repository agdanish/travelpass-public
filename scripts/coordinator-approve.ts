import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";
import { isIsolatedLoopbackUrl } from "@travelpass/config";
import type { Approval } from "@travelpass/core";
import { TERMINAL_STATES } from "@travelpass/core";
import { z } from "zod";
import { arg } from "./lib";

/**
 * Owner terminal for the coordinator's human approvals, for hosts where the Control Room cannot be reached in a
 * browser (for example, the coordinator listens on the VM's loopback and SSH tunnels are blocked).
 *
 *   pnpm coordinator:approve --secrets <coordinator>/.env.local [--start S1|S2|S3] [--coordinator http://127.0.0.1:4000/]
 *     [--signer http://127.0.0.1:4103/] [--wait 900]
 *
 * Reads APPROVER_TOKEN from the coordinator profile (mode 600) and never prints it. Shows every pending approval
 * with the exact recipient, payer, raw amount, network, merchant and checks, and approves only after a typed `yes`.
 * `--start S1` starts one flow with a per-day idempotency key, so repeating it returns the same flow instead of a
 * second payment. It stops and tells the owner when the payer signer waits for `pnpm signer:approve`, and when the
 * flow reaches a terminal state.
 */
const tokenSchema = z.object({ APPROVER_TOKEN: z.string().min(16) }).passthrough();

async function main() {
  const file = arg("secrets");
  const coordinator = arg("coordinator") ?? "http://127.0.0.1:4000/";
  const signer = arg("signer") ?? "http://127.0.0.1:4103/";
  const waitSeconds = Number(arg("wait") ?? "900");
  const start = arg("start");
  if (!file || basename(file) !== ".env.local") throw new Error("--secrets <coordinator>/.env.local required");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("secret file must have mode 600");
  if (!isIsolatedLoopbackUrl(coordinator, "/") || !isIsolatedLoopbackUrl(signer, "/"))
    throw new Error("coordinator and signer must be loopback origins");
  if (!Number.isInteger(waitSeconds) || waitSeconds < 10 || waitSeconds > 3600) throw new Error("--wait 10..3600");
  // S1 is the paying flow. S2 (deny-listed cheapest vendor) and S3 (substituted payee) must be refused before any HSP
  // preparation or signature, so they are safe live adverse-case evidence: they cost no payment, only HSK refusal gas.
  if (start !== undefined && !["S1", "S2", "S3", "PROCURE"].includes(start))
    throw new Error("--start accepts S1, S2, S3 or PROCURE");
  // PROCURE: a natural-language objective interpreted by the coordinator's model (it must actually be used; the
  // coordinator refuses to start anything otherwise). Every approval below applies exactly as for S1.
  // Owner-approved replacement of a flow that ended before any signature: the idempotency key gets a generation suffix.
  const keySuffix = arg("key-suffix");
  if (keySuffix !== undefined && !/^[a-z0-9]{1,8}$/.test(keySuffix))
    throw new Error("--key-suffix must be 1-8 lowercase letters or digits");
  const objectiveFile = arg("objective-file");
  if ((start === "PROCURE") !== !!objectiveFile) throw new Error("--start PROCURE requires --objective-file <file>");
  const expectsRefusal = start === "S2" || start === "S3";
  const token = tokenSchema.parse(parseEnv(readFileSync(file, "utf8"))).APPROVER_TOKEN;
  const api = (path: string) => new URL(path, coordinator);
  const authed = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const health = (await (await fetch(api("/health"))).json()) as { mode?: string; hspMode?: string };
  console.log(`Coordinator ${coordinator}: mode ${health.mode}, HSP ${health.hspMode}`);

  let flowId: string | undefined;
  if (start === "PROCURE" && objectiveFile) {
    const objective = readFileSync(objectiveFile, "utf8").trim();
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const r = await fetch(api("/api/flows/objective"), {
      method: "POST",
      headers: { ...authed, "idempotency-key": `owner-terminal-PROCURE-${day}${keySuffix ? `-${keySuffix}` : ""}` },
      body: JSON.stringify({ objective, requireModel: true }),
    });
    const body = (await r.json()) as {
      flowId?: string;
      error?: string;
      detail?: string;
      interpretation?: {
        source: string;
        model: string | null;
        responseId: string | null;
        structured: unknown;
        weights: unknown;
        note: string;
      };
    };
    const i = body.interpretation;
    if (i)
      console.log(
        [
          `Objective: ${objective}`,
          `Model interpretation: ${i.source} (${i.model ?? "no model"}, response ${i.responseId ?? "none"}) - ${i.note}`,
          `  structured ${JSON.stringify(i.structured)}`,
          `  scoring weights ${JSON.stringify(i.weights)} (deterministic mapping of the priority)`,
        ].join("\n"),
      );
    if (!r.ok || !body.flowId)
      throw new Error(
        `could not start PROCURE: ${body.error ?? `HTTP ${r.status}`}${body.detail ? ` (${body.detail})` : ""}`,
      );
    flowId = body.flowId;
    console.log(
      `PROCURE flow ${flowId} (repeating today returns this same flow). The approvals below show the exact payment.`,
    );
  } else if (start) {
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const r = await fetch(api("/api/flows"), {
      method: "POST",
      headers: { ...authed, "idempotency-key": `owner-terminal-${start}-${day}${keySuffix ? `-${keySuffix}` : ""}` },
      body: JSON.stringify({ scenario: start }),
    });
    const body = (await r.json()) as { flowId?: string; error?: string };
    if (!r.ok || !body.flowId) throw new Error(`could not start ${start}: ${body.error ?? `HTTP ${r.status}`}`);
    flowId = body.flowId;
    console.log(
      `${start} flow ${flowId} (repeating --start ${start} today returns this same flow; it never starts a second one)`,
    );
    if (expectsRefusal) console.log(`${start} is expected to be REFUSED before any signature or payment.`);
  } else {
    const flows = (await (await fetch(api("/api/flows"))).json()) as { id: string; scenario: string; state: string }[];
    flowId = flows[0]?.id;
    if (!flowId) throw new Error("no flow yet; start one with --start S1");
    console.log(`Following the most recent flow ${flowId} (${flows[0]?.scenario}, ${flows[0]?.state})`);
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const deadline = Date.now() + waitSeconds * 1000;
  let lastState = "";
  try {
    while (Date.now() < deadline) {
      const flow = (await (await fetch(api(`/api/flows/${flowId}`))).json()) as {
        state: string;
        reason?: string | null;
      };
      if (flow.state !== lastState) {
        console.log(`flow state: ${flow.state}${flow.reason ? ` (${flow.reason})` : ""}`);
        lastState = flow.state;
      }
      if ((TERMINAL_STATES as readonly string[]).includes(flow.state)) {
        if (expectsRefusal) {
          console.log(
            flow.state === "REFUSED"
              ? `Flow ${flowId} was REFUSED (${flow.reason}) before any signature or payment, as expected. The refusal is anchored on the HSK ledger.`
              : `UNEXPECTED: ${start} flow ${flowId} ended in ${flow.state}. Stop and reconcile before anything else.`,
          );
          if (flow.state !== "REFUSED") process.exitCode = 1;
          return;
        }
        console.log(
          flow.state === "DONE"
            ? `Flow ${flowId} is DONE. Next: R8 spending audit and R9 proof capture.`
            : `Flow ${flowId} ended in ${flow.state}. Do not start another S1; reconcile first.`,
        );
        return;
      }
      const pending = ((await (await fetch(api(`/api/approvals?status=pending`))).json()) as Approval[]).filter(
        (a) => a.flowId === flowId,
      );
      for (const a of pending) {
        if (expectsRefusal)
          console.log(
            `\nWARNING: ${start} should never reach a payment approval. Decline this approval and report it.`,
          );
        const s = a.shown;
        console.log(
          [
            "",
            `Coordinator approval: ${a.kind} (approval ${a.id})`,
            `  merchant    ${s.merchantName}`,
            `  recipient   ${s.payTo}`,
            `  payer       ${s.payer}`,
            `  raw amount  ${s.tokenTotalRaw} (${s.tokenAmountHuman}; about ${s.usd} USD${s.krwIndicative ? `, ${s.krwIndicative}` : ""})`,
            `  network     ${s.network}`,
            ...(s.quoteExpiresAt ? [`  quote until ${s.quoteExpiresAt}`] : []),
            ...(s.paymentBinding ? [`  binding     ${s.paymentBinding}`] : []),
            ...s.checks.map((c) => `  ${c.ok ? "✓" : "✗"} ${c.label}`),
          ].join("\n"),
        );
        const red = s.checks.some((c) => !c.ok);
        const answer = (
          await rl.question(
            red
              ? "A check is red; it cannot be approved. Type 'decline' to decline it, or press Enter to leave it: "
              : "Type 'yes' to approve, 'decline' to decline, or press Enter to leave it pending: ",
          )
        ).trim();
        const action = answer === "yes" && !red ? "approve" : answer === "decline" ? "decline" : null;
        if (!action) {
          console.log("Left pending. Run this command again when ready.");
          return;
        }
        const r = await fetch(api(`/api/approvals/${a.id}/${action}`), {
          method: "POST",
          headers: authed,
          body: JSON.stringify({ via: "terminal" }),
        });
        const body = (await r.json()) as { status?: string; error?: string };
        console.log(r.ok ? `Recorded: ${body.status}.` : `Refused: ${body.error ?? `HTTP ${r.status}`}`);
        if (!r.ok || action === "decline") return;
      }
      const atSigner = await fetch(new URL("/pending", signer))
        .then((r) => (r.ok ? (r.json() as Promise<unknown[]>) : []))
        .catch(() => []);
      if (Array.isArray(atSigner) && atSigner.length) {
        console.log(
          "\nThe payer signer is waiting for your owner approval. Run:\n" +
            "  pnpm signer:approve --secrets ~/tp-owner/.env.local --signer http://127.0.0.1:4103/\n" +
            "then run this command again (without --start) for the pre-submit approval.",
        );
        return;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    console.log(
      `Still ${lastState} after ${waitSeconds} s. Nothing was approved automatically; run again to continue.`,
    );
  } finally {
    rl.close();
  }
}
void main().catch((error: Error) => {
  console.error(`Coordinator approval failed: ${error.message.split("\n")[0]}`);
  process.exitCode = 1;
});
