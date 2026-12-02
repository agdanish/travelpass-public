import { type ProofBundle, verifyProofBundle } from "@travelpass/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startSandbox } from "./harness";

/** External institution payment-intent API over real HTTP (local anvil + mock HSP; sandbox auth bypass). */
let sb: Awaited<ReturnType<typeof startSandbox>>;
beforeAll(async () => {
  sb = await startSandbox(18761);
});
afterAll(async () => {
  await sb?.stop();
});
const post = async (body: unknown, key?: string) => {
  const r = await fetch(`${sb.baseUrl}/api/v1/payment-intents`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
type Status = {
  decision: string;
  terminal: boolean;
  reasonCode: string | null;
  reasonDetail: string | null;
  proofUrl: string | null;
  payment: { status: string; txHash: string } | null;
  clearanceTx: string | null;
};
const status = async (id: string) =>
  (await (await fetch(`${sb.baseUrl}/api/v1/payment-intents/${id}`)).json()) as Status;
const intent = {
  vendor: "kowloon",
  sku: "ev-battery-q4-2026",
  purpose: "dataset",
  maxUsd: "0.60",
  reference: "PO-2026-1127-001",
};

describe("external payment-intent API", () => {
  it("settles a registered-catalogue intent, is idempotent, and returns a verifiable proof", async () => {
    const created = await post(intent, "erp-po-2026-1127-001");
    expect(created.status).toBe(201);
    const id = created.body.intentId as string;
    expect((await post(intent, "erp-po-2026-1127-001")).body.intentId).toBe(id);
    expect((await post({ ...intent, maxUsd: "0.70" }, "erp-po-2026-1127-001")).status).toBe(409);
    await sb.services.runner.done(id);
    const s = await status(id);
    expect(s.decision, s.reasonDetail ?? "").toBe("settled");
    expect(s.terminal).toBe(true);
    expect(s.clearanceTx).toMatch(/^0x[0-9a-f]{64}$/);
    expect(s.payment?.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    const bundle = (await (await fetch(`${sb.baseUrl}${s.proofUrl}`)).json()) as ProofBundle;
    expect((await verifyProofBundle(bundle)).ok).toBe(true);
  });

  it("refuses when the vendor's own quote exceeds the institution's ceiling; nothing is signed", async () => {
    const created = await post({ ...intent, maxUsd: "0.40", reference: "PO-LOW-CEILING" }, "erp-low-ceiling");
    const id = created.body.intentId as string;
    await sb.services.runner.done(id);
    const s = await status(id);
    expect(s.decision).toBe("refused");
    expect(s.reasonCode).toBe("AMOUNT_MISMATCH");
    expect(s.reasonDetail).toContain("exceeds the institution's intent ceiling");
    expect(sb.rt.store.events(id).some((e) => e.state === "SIGNED")).toBe(false);
    expect(s.payment).toBeNull();
  });

  it("rejects malformed, unregistered or payee-injecting intents and missing idempotency keys", async () => {
    expect((await post(intent)).status).toBe(400);
    expect((await post({ ...intent, payTo: "0x000000000000000000000000000000000000dEaD" }, "k-payto")).status).toBe(
      400,
    );
    expect((await post({ ...intent, amountUsd: "0.01" }, "k-amount")).status).toBe(400);
    expect((await post({ ...intent, sku: "unknown-sku" }, "k-sku")).status).toBe(422);
    expect((await post({ ...intent, vendor: "procurement" }, "k-vendor")).status).toBe(422);
    expect((await post({ ...intent, maxUsd: "0.6" }, "k-max")).status).toBe(400);
    expect((await post({ ...intent, purpose: "gift" }, "k-purpose")).status).toBe(400);
    expect((await post({ ...intent, reference: "x y" }, "k-ref")).status).toBe(400);
    expect((await fetch(`${sb.baseUrl}/api/v1/payment-intents/does-not-exist`)).status).toBe(404);
  });
});

describe("payment-intent API with enforced, separated credentials", () => {
  it("accepts only the integrator credential for intents, and the integrator can never approve or start flows", async () => {
    const token = "integrator-credential-0123456789abcdef";
    const approverToken = "approver-credential-fedcba9876543210";
    const previous = { ...sb.rt.keys.tokens };
    sb.rt.keys.tokens.integrator = token;
    sb.rt.keys.tokens.approver = approverToken;
    try {
      // Privilege separation: the approver credential cannot submit intents...
      const asApprover = await fetch(`${sb.baseUrl}/api/v1/payment-intents`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "erp-auth-approver",
          authorization: `Bearer ${approverToken}`,
        },
        body: JSON.stringify({ ...intent, reference: "PO-AUTH-APPROVER" }),
      });
      expect(asApprover.status).toBe(401);
      // ...and the integrator credential can neither answer a human approval nor start a scenario flow.
      const approve = await fetch(`${sb.baseUrl}/api/approvals/any/approve`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: "{}",
      });
      expect(approve.status).toBe(401);
      const flow = await fetch(`${sb.baseUrl}/api/flows`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ scenario: "S1" }),
      });
      expect(flow.status).toBe(401);
      const withdraw = await fetch(`${sb.baseUrl}/api/authorities/current/withdraw`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: "{}",
      });
      expect(withdraw.status).toBe(401);
      const call = (auth?: string) =>
        fetch(`${sb.baseUrl}/api/v1/payment-intents`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": "erp-auth-001",
            ...(auth ? { authorization: auth } : {}),
          },
          body: JSON.stringify({ ...intent, reference: "PO-AUTH-001" }),
        });
      expect((await call()).status).toBe(401);
      expect((await call("Bearer wrong-credential-000000000000")).status).toBe(401);
      const ok = await call(`Bearer ${token}`);
      expect(ok.status).toBe(201);
      const { intentId } = (await ok.json()) as { intentId: string };
      await sb.services.runner.done(intentId);
      expect((await fetch(`${sb.baseUrl}/api/flows/${intentId}/reconcile`)).status).toBe(401);
      // Read-only reconciliation is available to the integrator (and the approver).
      const reconcile = await fetch(`${sb.baseUrl}/api/flows/${intentId}/reconcile`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect([200, 409]).toContain(reconcile.status); // 409 = evidence unavailable, never a retry signal
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const cli = (approver: string) =>
        promisify(execFile)(
          process.execPath,
          [
            "node_modules/tsx/dist/cli.mjs",
            "scripts/integration-client.ts",
            "intent",
            "busan",
            "busan-congestion-slice",
            "data-feed",
            "0.50",
            "PO-AUTH-002",
            "erp-auth-002",
          ],
          { env: { ...process.env, TRAVELPASS_URL: sb.baseUrl, TRAVELPASS_INTEGRATOR_TOKEN: approver } },
        );
      await expect(cli("")).rejects.toThrow();
      const { stdout } = await cli(token);
      const created = JSON.parse(stdout) as { intentId: string };
      await sb.services.runner.done(created.intentId);
      const final = await status(created.intentId);
      expect(final, JSON.stringify(final)).toMatchObject({ decision: "settled" });
    } finally {
      Object.assign(sb.rt.keys.tokens, previous);
    }
  });
});

describe("cross-origin protection of the open local sandbox", () => {
  it("refuses state changes from a foreign web origin, keeps reads public, allows same-origin and the dev origin", async () => {
    const approve = (origin?: string) =>
      fetch(`${sb.baseUrl}/api/approvals/does-not-exist/approve`, {
        method: "POST",
        headers: { "content-type": "text/plain", ...(origin ? { origin } : {}) },
        body: "{}",
      });
    expect((await approve("https://evil.example")).status).toBe(403);
    const intent = await fetch(`${sb.baseUrl}/api/v1/payment-intents`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example", "idempotency-key": "csrf-1" },
      body: "{}",
    });
    expect(intent.status).toBe(403);
    expect((await approve(new URL(sb.baseUrl).origin)).status).not.toBe(403);
    expect((await approve("http://localhost:5173")).status).not.toBe(403);
    const read = await fetch(`${sb.baseUrl}/health`, { headers: { origin: "https://evil.example" } });
    expect(read.status).toBe(200);
    expect(read.headers.get("access-control-allow-origin")).toBe("*");
  });
});
