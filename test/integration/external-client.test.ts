import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type ProofBundle, verifyProofBundle } from "@travelpass/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startSandbox } from "./harness";

let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(18743);
});
afterAll(async () => {
  await sb?.stop();
});

it("a separate client process starts, observes and verifies a delivered sandbox payment", async () => {
  const cli = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "scripts/integration-client.ts", ...args],
      { env: { ...process.env, TRAVELPASS_URL: sb.baseUrl, TRAVELPASS_APPROVER_TOKEN: "" } },
    );
    return JSON.parse(stdout);
  };
  const started = (await cli("start-sandbox", "S1", "external-integration-s1")) as { flowId: string };
  expect(started.flowId).toBeTruthy();
  const repeat = await cli("start-sandbox", "S1", "external-integration-s1");
  expect(repeat).toEqual(started);
  await sb.services.runner.done(started.flowId);
  const flow = (await cli("flow", started.flowId)) as {
    state: string;
    data: { error?: string; delivered?: unknown; verification?: { ok?: boolean } };
  };
  expect(flow.state, flow.data.error).toBe("DONE");
  expect(flow.data.verification?.ok).toBe(true);
  expect(JSON.stringify(flow.data.delivered)).toContain("FICTIONAL SAMPLE");
  const bundle = (await cli("proof", started.flowId)) as ProofBundle;
  const verified = await verifyProofBundle(bundle);
  expect(verified.ok, JSON.stringify(verified.checks)).toBe(true);
});

it("a separate client process submits a structured payment intent and reads its normalised decision", async () => {
  const cli = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "scripts/integration-client.ts", ...args],
      { env: { ...process.env, TRAVELPASS_URL: sb.baseUrl, TRAVELPASS_APPROVER_TOKEN: "" } },
    );
    return JSON.parse(stdout);
  };
  const args = ["intent", "kowloon", "ev-battery-q4-2026", "dataset", "0.60", "PO-EXT-001", "erp-ext-001"];
  const created = (await cli(...args)) as { intentId: string };
  expect((await cli(...args)).intentId).toBe(created.intentId);
  await sb.services.runner.done(created.intentId);
  const status = (await cli("intent-status", created.intentId)) as { decision: string; proofUrl: string | null };
  expect(status.decision).toBe("settled");
  expect(status.proofUrl).toBe(`/api/proof/bundles/${created.intentId}`);
});
