import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { AGENTS, type FlowData } from "@travelpass/node";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";
import { vendorSecretsSchema } from "../../scripts/lib/role-config";
import { migrateVendorSigner } from "../../scripts/lib/rotate";
import { loadCoordinatorProfile, writeInstitutionProfiles } from "../../services/node/src/isolated-profile";
import { signTransportRequest } from "../../services/node/src/signer-transport";
import { toJson } from "../../services/node/src/store";
import {
  type RemoteVendorSigner,
  type SignedVendorOrder,
  type VendorSignerRefusedError,
  vendorOrderDigest,
} from "../../services/node/src/vendor-signer";

/**
 * F7: vendor agent keys live only in the separate vendor signing process. A compromised coordinator (its real
 * profile credentials, read from its own .env.local) can neither fabricate, modify, substitute nor replay a vendor
 * order, and cannot reach the vendor's signing policy or administration with any credential it holds.
 */
let sb: Awaited<ReturnType<typeof startIsolatedSandbox>> | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await sb?.stop();
  sb = undefined;
});
async function run() {
  if (!sb) throw new Error("missing isolated fixture");
  const { flowId } = sb.services.runner.start("S1");
  await sb.services.runner.done(flowId);
  return sb.rt.store.getFlow(flowId) as NonNullable<ReturnType<typeof sb.rt.store.getFlow>> & { data: FlowData };
}
const coordinatorProfile = () =>
  parseEnv(readFileSync(join(sb!.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), "utf8"));
async function noteOrder(prid: string, terms: unknown, signature: string, hspFlowId?: string) {
  const token = coordinatorProfile().HARBOUR_COORDINATOR_TOKEN as string;
  const r = await fetch(`${new URL(sb!.endpoints["HARBOUR-HK"]).origin}/commands`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: toJson({ method: "noteOrder", args: [prid, terms, signature, ...(hspFlowId ? [hspFlowId] : [])] }),
  });
  return r.status;
}
const signerHealth = async () =>
  (await (await fetch(new URL("/health", sb!.signerEndpoint))).json()) as { issuedSignatures: number };

describe("vendor signing boundary (F7)", () => {
  it("coordinator holds no vendor key and cannot fabricate, modify, substitute or replay a vendor order", async () => {
    sb = await startIsolatedSandbox();
    const kowloon = sb.rt.address("agentKowloon");
    const scope = { chainId: sb.rt.ledger.chainId, registry: sb.rt.ledger.deployment.registry };
    const coordinator = coordinatorProfile();

    // No vendor key in the coordinator profile or process; the vendor signer holds exactly the vendor keys.
    expect(Object.keys(coordinator).filter((n) => /^AGENT_(KOWLOON|SHADOW|BUSAN)_PK$/.test(n))).toEqual([]);
    for (const role of ["agentKowloon", "agentShadow", "agentBusan"] as const)
      expect(sb.rt.accounts[role]).toBeUndefined();
    const vendorHealth = (await (await fetch(new URL("/health", sb.vendorEndpoint))).json()) as {
      pid: number;
      vendors: Record<string, string>;
      loadedSecretNames: string[];
    };
    expect(vendorHealth.pid).not.toBe(process.pid);
    expect(vendorHealth.vendors.kowloon?.toLowerCase()).toBe(kowloon.toLowerCase());
    expect(vendorHealth.loadedSecretNames).toContain("AGENT_KOWLOON_PK");

    // The profile loader refuses a coordinator profile that contains a vendor key.
    const dir = mkdtempSync(join(tmpdir(), "tp-f7-"));
    const legacy = join(dir, ".env.local");
    const vendorKey = parseEnv(readFileSync(join(sb.vendorDir, ".env.local"), "utf8")).AGENT_KOWLOON_PK as Hex;
    copyFileSync(join(sb.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"), legacy);
    writeFileSync(legacy, `${readFileSync(legacy, "utf8")}AGENT_KOWLOON_PK="${vendorKey}"\n`);
    chmodSync(legacy, 0o600);
    expect(() => loadCoordinatorProfile({ descriptor: sb!.descriptorFile, secrets: legacy })).toThrow(
      /vendor agent keys/,
    );
    // ... and one whose descriptor names no vendor signer.
    const noVendor = join(dir, "world.json");
    const world = JSON.parse(readFileSync(sb.descriptorFile, "utf8"));
    delete world.vendorSigner;
    writeFileSync(noVendor, JSON.stringify(world));
    expect(() =>
      loadCoordinatorProfile({
        descriptor: noVendor,
        secrets: join(sb!.dirs["HANGANG-KR"], "..", "coordinator", ".env.local"),
      }),
    ).toThrow(/separate vendor signer/);
    // Live-profile migration (`ops:rotate vendor-signer`): a pre-F7 coordinator profile (vendor keys, no vendor
    // channel) and descriptor (no vendorSigner) become a loadable coordinator profile plus a vendor-signer profile.
    const vendorProfile = parseEnv(readFileSync(join(sb.vendorDir, ".env.local"), "utf8"));
    const oldDir = join(dir, "old");
    mkdirSync(oldDir, { mode: 0o700 });
    const oldCoordinator = join(oldDir, ".env.local");
    const pre = Object.entries(coordinatorProfile()).filter(([n]) => !n.startsWith("VENDOR_SIGNER_"));
    for (const n of ["AGENT_KOWLOON_PK", "AGENT_SHADOW_PK", "AGENT_BUSAN_PK"])
      pre.push([n, vendorProfile[n] as string]);
    writeFileSync(oldCoordinator, pre.map(([k, v]) => `${k}=${JSON.stringify(v)}\n`).join(""), { mode: 0o600 });
    const oldWorld = join(oldDir, "world.json");
    writeFileSync(oldWorld, JSON.stringify(world));
    expect(() => loadCoordinatorProfile({ descriptor: oldWorld, secrets: oldCoordinator })).toThrow(
      /vendor agent keys/,
    );
    const migrated = migrateVendorSigner({
      coordinator: oldCoordinator,
      descriptor: oldWorld,
      out: join(dir, "VENDOR-SIGNER"),
      port: 4104,
    });
    const loaded = loadCoordinatorProfile({ descriptor: oldWorld, secrets: oldCoordinator });
    expect(loaded.vendorSigner.endpoint).toBe("http://127.0.0.1:4104/");
    expect(readFileSync(oldCoordinator, "utf8")).not.toMatch(/AGENT_(KOWLOON|SHADOW|BUSAN)_PK/);
    const moved = parseEnv(readFileSync(migrated.vendorProfile, "utf8"));
    expect(moved.AGENT_KOWLOON_PK).toBe(vendorProfile.AGENT_KOWLOON_PK);
    expect(vendorSecretsSchema.safeParse(moved).success).toBe(true);
    expect(statSync(migrated.vendorProfile).mode & 0o077).toBe(0);
    // The profile writer refuses to provision without a vendor signer (vendor keys would have nowhere to go).
    await expect(
      writeInstitutionProfiles({
        root: join(dir, "profiles"),
        descriptor: { ...world, payerSigner: undefined },
        env: sb.rt.env,
        keys: sb.rt.keys,
      }),
    ).rejects.toThrow(/vendor signer/);

    // Legitimate order and payment.
    const f = await run();
    expect(f.state, f.data.error).toBe("DONE");
    expect(await sb.rt.ledger.ledger.getRecord(f.data.recordId)).toMatchObject({ status: "Settled" });

    // Replay: re-noting the order of the paid flow is refused (the vendor client is the coordinator's own).
    const vendorClient = sb.services.vendors.kowloon!.signer as RemoteVendorSigner;
    const paid = await vendorClient.signOrder({
      vendor: "kowloon",
      sku: "ev-battery-q4-2026",
      usd: "0.50",
      payTo: kowloon,
      paymentRequestId: f.data.order!.paymentRequestId,
      payerFlowId: f.id,
    });
    expect(paid.terms.paymentRequestId).toBe(f.data.order!.paymentRequestId);
    // The durable desk returns the very same order; re-noting it under another HSP order is a replay, refused also
    // after an institution restart (durable replay tracking); the identical retry for the same record is idempotent.
    expect(await noteOrder(paid.terms.paymentRequestId, paid.terms, paid.signature, "hsp-replayed")).toBe(409);
    await sb.restartInstitution("HARBOUR-HK");
    expect(await noteOrder(paid.terms.paymentRequestId, paid.terms, paid.signature, "hsp-replayed")).toBe(409);
    expect(await noteOrder(paid.terms.paymentRequestId, paid.terms, paid.signature, f.data.order!.flowId)).toBe(200);

    // A fresh, genuine order the coordinator can request (list price, payable to the vendor) is accepted once ...
    const fresh: SignedVendorOrder = await vendorClient.signOrder({
      vendor: "kowloon",
      sku: "ev-battery-q4-2026",
      usd: "0.50",
      payTo: kowloon,
      paymentRequestId: "tp-pr-f7-fresh",
      payerFlowId: "f7-fresh",
    });
    // ... but not modified: price, terms, payee, vendor identity, order id or expiry.
    const tampered: [string, Record<string, unknown>][] = [
      ["modified price", { usd: "0.01", usd6: "10000" }],
      ["modified terms (label)", { label: "something else" }],
      ["modified terms (delivery commitment)", { deliveryContentHash: `0x${"ab".repeat(32)}` }],
      ["redirected payee", { payTo: sb.rt.address("attacker") }],
      ["wrong vendor identity", { vendor: "shadow", vendorAgent: sb.rt.address("agentShadow") }],
      ["substituted order id", { orderId: `0x${"cd".repeat(32)}` }],
      ["extended validity", { expiresAt: String(Number(fresh.terms.expiresAt) + 3600) }],
    ];
    for (const [label, change] of tampered)
      expect(await noteOrder(fresh.terms.paymentRequestId, { ...fresh.terms, ...change }, fresh.signature), label).toBe(
        409,
      );
    // Substitution: a genuine order cannot be noted under another payment request id.
    expect(await noteOrder("tp-pr-f7-other", fresh.terms, fresh.signature)).toBe(409);
    expect(await noteOrder(fresh.terms.paymentRequestId, fresh.terms, fresh.signature, "hsp-fresh")).toBe(200);
    expect(await noteOrder(fresh.terms.paymentRequestId, fresh.terms, fresh.signature, "hsp-fresh-2")).toBe(409);
    expect(await noteOrder(fresh.terms.paymentRequestId, fresh.terms, fresh.signature, "hsp-fresh")).toBe(200);

    // Coordinator fabricates an offer: signed with keys it holds (vendor-channel identity, payer-signer identity) or a
    // fresh key, at a price and payee of its choosing. Refused.
    const now = Math.floor(Date.now() / 1000);
    const fabricated = {
      ...fresh.terms,
      paymentRequestId: "tp-pr-f7-fabricated",
      payerFlowId: "f7-fabricated",
      usd: "0.05",
      usd6: "50000",
      orderId: `0x${"ef".repeat(32)}` as Hex,
      issuedAt: String(now),
      expiresAt: String(now + 600),
    };
    for (const key of [
      coordinator.VENDOR_SIGNER_CLIENT_KEY as Hex,
      coordinator.PAYER_SIGNER_CLIENT_KEY as Hex,
      generatePrivateKey(),
    ]) {
      const sig = await privateKeyToAccount(key).signMessage({
        message: { raw: vendorOrderDigest(scope, fabricated) },
      });
      expect(await noteOrder(fabricated.paymentRequestId, fabricated, sig)).toBe(409);
    }
    // Coordinator asks the vendor desk to sign what the vendor never offered: refused by the vendor's own policy.
    const ask = (over: Record<string, unknown>) =>
      vendorClient.signOrder({
        vendor: "kowloon",
        sku: "ev-battery-q4-2026",
        usd: "0.50",
        payTo: kowloon,
        paymentRequestId: "tp-pr-f7-ask",
        payerFlowId: "f7-ask",
        ...over,
      } as Parameters<RemoteVendorSigner["signOrder"]>[0]);
    const refusals: [Record<string, unknown>, string][] = [
      [{ usd: "0.05" }, "PRICE_NOT_OFFERED"],
      [{ payTo: sb.rt.address("attacker") }, "PAYEE_NOT_VENDOR"],
      [{ payTo: sb.rt.address("agentShadow") }, "PAYEE_NOT_VENDOR"],
      [{ sku: "busan-congestion-monthly" }, "UNKNOWN_SKU"],
      [{ vendor: "procurement" }, "UNKNOWN_VENDOR"],
      [{ paymentRequestId: "tp-pr-f7-fresh", payerFlowId: "f7-other" }, "DUPLICATE_PAYMENT_REQUEST"],
    ];
    for (const [over, code] of refusals)
      await expect(ask(over), code).rejects.toMatchObject({ code } satisfies Partial<VendorSignerRefusedError>);

    // The vendor desk, not the coordinator, decides price: catalogue (no private floor published), negotiation
    // acceptance, and the order price. After the desk accepted a lower price for a flow, the coordinator cannot obtain
    // a list-price order for that flow; a request without a price gets the desk's own decision.
    await sb.vendorOperator.setCatalog("kowloon", [
      { ...AGENTS.kowloon.offers[0]!, negotiation: { floorUsd: "0.40" } },
    ]);
    const published = await vendorClient.quote("kowloon");
    expect(published).toMatchObject([{ sku: "ev-battery-q4-2026", usd: "0.50" }]);
    expect(published[0]).not.toHaveProperty("negotiation");
    expect(
      await vendorClient.negotiate({
        vendor: "kowloon",
        sku: "ev-battery-q4-2026",
        proposedUsd: "0.45",
        payerFlowId: "f7-neg",
      }),
    ).toEqual({ decision: "accept", usd: "0.45" });
    const neg = { vendor: "kowloon", sku: "ev-battery-q4-2026", payTo: kowloon, paymentRequestId: "tp-pr-f7-neg" };
    await expect(vendorClient.signOrder({ ...neg, usd: "0.50", payerFlowId: "f7-neg" })).rejects.toMatchObject({
      code: "PRICE_NOT_OFFERED",
    });
    expect((await vendorClient.signOrder({ ...neg, payerFlowId: "f7-neg" })).terms.usd).toBe("0.45");
    // Without an accepted negotiation the coordinator cannot ask for a below-list price; the desk applies list.
    expect(
      (await vendorClient.signOrder({ ...neg, paymentRequestId: "tp-pr-f7-list", payerFlowId: "f7-list" })).terms.usd,
    ).toBe("0.50");
    await sb.vendorOperator.setCatalog("kowloon", null);

    // Unauthorized endpoint access with every credential the coordinator holds.
    const post = async (path: string, headers: Record<string, string>, body = "{}") =>
      (
        await fetch(new URL(path, sb!.vendorEndpoint), {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body,
        })
      ).status;
    expect(await post("/orders", {})).toBe(401);
    expect(await post("/offers", {}, '{"vendor":"kowloon"}')).toBe(401);
    const vendorPin = coordinator.VENDOR_SIGNER_TRANSPORT_ADDRESS as Address;
    for (const key of [coordinator.PAYER_SIGNER_CLIENT_KEY as Hex, generatePrivateKey()]) {
      const headers = await signTransportRequest(privateKeyToAccount(key), {
        audience: vendorPin,
        method: "POST",
        path: "/orders",
        body: "{}",
      });
      expect(await post("/orders", headers)).toBe(401);
    }
    for (const token of [
      coordinator.HARBOUR_COORDINATOR_TOKEN,
      coordinator.HANGANG_COORDINATOR_TOKEN,
      coordinator.ADMIN_TOKEN ?? "sandbox",
    ]) {
      expect(await post("/admin/catalog", { authorization: `Bearer ${token}` }, '{"vendor":"kowloon"}')).toBe(401);
      // Nor can it switch on the labelled "compromised vendor" demo to obtain a foreign-payee vendor signature.
      const compromise = '{"vendor":"kowloon","payerFlowId":"f7-ask"}';
      expect(await post("/admin/compromise", { authorization: `Bearer ${token}` }, compromise)).toBe(401);
      // Nor make the vendor renege on a price it accepted.
      expect(await post("/admin/renege", { authorization: `Bearer ${token}` }, '{"vendor":"kowloon","on":true}')).toBe(
        401,
      );
    }
    await expect(ask({ payTo: sb.rt.address("attacker") })).rejects.toMatchObject({ code: "PAYEE_NOT_VENDOR" });
    const signedAdmin = await signTransportRequest(privateKeyToAccount(coordinator.VENDOR_SIGNER_CLIENT_KEY as Hex), {
      audience: vendorPin,
      method: "POST",
      path: "/admin/catalog",
      body: "{}",
    });
    expect(await post("/admin/catalog", signedAdmin)).toBe(401);
    // A captured, authentic request cannot be replayed.
    const body = toJson({
      vendor: "kowloon",
      sku: "ev-battery-q4-2026",
      usd: "0.50",
      payTo: kowloon,
      paymentRequestId: "tp-pr-f7-replay",
      payerFlowId: "f7-replay",
    });
    const once = await signTransportRequest(privateKeyToAccount(coordinator.VENDOR_SIGNER_CLIENT_KEY as Hex), {
      audience: vendorPin,
      method: "POST",
      path: "/orders",
      body,
    });
    expect(await post("/orders", once, body)).toBe(200);
    expect(await post("/orders", once, body)).toBe(401);
  }, 240_000);

  it("coordinator-side verification refuses a modified vendor order before any payment", async () => {
    sb = await startIsolatedSandbox();
    const vendor = sb.services.vendors.kowloon!;
    const genuine = vendor.signer.signOrder.bind(vendor.signer);
    vi.spyOn(vendor.signer, "signOrder").mockImplementation(async (req) => {
      const order = await genuine(req);
      return { ...order, terms: { ...order.terms, label: "modified in transit" } };
    });
    const before = (await signerHealth()).issuedSignatures;
    const f = await run();
    expect(f.state).not.toBe("DONE");
    expect(sb.rt.store.hspCalls(f.id).map((c) => c.tool)).not.toContain("prepare_payment");
    expect((await signerHealth()).issuedSignatures).toBe(before);
  }, 180_000);

  it("vendor signer down: no payment; after a restart on the same store, orders and payment complete", async () => {
    sb = await startIsolatedSandbox();
    const before = (await signerHealth()).issuedSignatures;
    await sb.stopVendor();
    const down = await run();
    expect(down.state).not.toBe("DONE");
    expect(sb.rt.store.hspCalls(down.id).map((c) => c.tool)).not.toContain("create_order");
    expect(sb.rt.store.hspCalls(down.id).map((c) => c.tool)).not.toContain("prepare_payment");
    expect((await signerHealth()).issuedSignatures).toBe(before);

    await sb.restartVendor();
    const f = await run();
    expect(f.state, f.data.error).toBe("DONE");
    // Durable desk: the paid flow's payment request already has its order, so a different one is refused after a
    // second restart, and the identical request returns the very same signed order.
    const vendorClient = sb.services.vendors.kowloon!.signer;
    const request = {
      vendor: "kowloon",
      sku: "ev-battery-q4-2026",
      usd: "0.50",
      payTo: sb.rt.address("agentKowloon"),
      paymentRequestId: f.data.order!.paymentRequestId,
      payerFlowId: f.id,
    };
    const first = await vendorClient.signOrder(request);
    await sb.restartVendor();
    expect((await vendorClient.signOrder(request)).terms.orderId).toBe(first.terms.orderId);
    await expect(vendorClient.signOrder({ ...request, payerFlowId: "other" })).rejects.toMatchObject({
      code: "DUPLICATE_PAYMENT_REQUEST",
    });
    expect((await run()).state).toBe("DONE");
  }, 240_000);
});
