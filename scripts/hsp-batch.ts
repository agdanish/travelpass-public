/**
 * pnpm hsp:batch --count N - runs `pnpm hsp:smoke` N times in a row (default 5, max 25).
 * You still type "yes" at APPROVAL 1 (sign) and APPROVAL 2 (submit) of EVERY payment. The three identity
 * checks (merchant_name, pay_to, payer) are asked once, on payment 1. Stops at the first payment that is
 * not payment-safe/payment-finalized with attribution and the on-chain check both ✓. Never retries and never
 * answers a prompt. Publishes proof (`pnpm proof:push`) every 5 verified payments and at the end.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fromRoot } from "@travelpass/config";
import { isVerifiedPayment, MAX_COUNT, parseCount, type Receipt, runBatch } from "./hsp-batch-lib";
import { arg, ok, warn } from "./lib";

if (!process.stdin.isTTY) {
  warn("hsp:batch needs a human at an interactive terminal.");
  process.exit(1);
}
const count = (() => {
  try {
    return parseCount(arg("count"));
  } catch (e) {
    warn((e as Error).message);
    return process.exit(1);
  }
})();

const file = fromRoot("docs", "proof", "hsp-receipts.json");
const readReceipts = (): Receipt[] => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);

let stop = false;
process.on("SIGINT", () => {
  stop = true; // the running payment gets the same Ctrl+C and ends; no new one starts
});

const pnpm = (args: string[], extraEnv: Record<string, string> = {}) =>
  new Promise<number>((resolve) => {
    const p = spawn("pnpm", args, { stdio: "inherit", env: { ...process.env, ...extraEnv } });
    p.on("error", () => resolve(1));
    p.on("exit", (code) => resolve(code ?? 1));
  });

ok(`batch of ${count} live payment(s) (max ${MAX_COUNT}). You type "yes" at both approvals of each one.`);
const result = await runBatch({
  count,
  pushEvery: 5,
  pauseMs: 5_000,
  runOne: (_n, identityConfirmed) =>
    pnpm(["-s", "hsp:smoke"], identityConfirmed ? { TP_BATCH_IDENTITY_CONFIRMED: "1" } : {}),
  readReceipts,
  push: () => pnpm(["-s", "proof:push"]),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  stopRequested: () => stop,
  log: (l) => console.log(l),
});
const total = readReceipts().filter(isVerifiedPayment).length;
console.log(
  `\nThis batch: ${result.done} of ${count} verified. All verified live payments on this server: ${total} (target 20 or more).`,
);
if (result.stoppedBecause) {
  warn(`Batch stopped: ${result.stoppedBecause}`);
  process.exit(1);
}
ok("Batch finished.");
