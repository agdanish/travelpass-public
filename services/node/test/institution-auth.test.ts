import { ANVIL_ID, sandboxKeySet } from "@travelpass/config";
import { canonicalHash } from "@travelpass/core";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { authenticatedMetadata, verifyInstitutionMetadata } from "../src/institution-auth";
import type { InstitutionContext } from "../src/institution-context";
import { Store } from "../src/store";

function fixture() {
  const keys = sandboxKeySet();
  const signer = privateKeyToAccount(keys.evm.instHangang);
  const store = new Store(":memory:");
  const peer = { signer: signer.address, status: "Active" };
  const ctx = {
    signer,
    store,
    now: () => new Date("2026-11-26T12:00:00Z"),
    ledger: {
      chainId: ANVIL_ID,
      deployment: { registry: privateKeyToAccount(keys.evm.deployer).address },
      registry: { getInstitution: async () => peer },
    },
  } as unknown as InstitutionContext;
  const payload = { "travelpass.tr.phase": "confirm", "travelpass.tr.payload": { recordId: canonicalHash("record") } };
  return { ctx, peer, payload, store, keys };
}
describe("authenticated institutional transport", () => {
  it("authenticates exact content and rejects a durable replay", async () => {
    const { ctx, payload, store } = fixture();
    try {
      const signed = await authenticatedMetadata(ctx, "HANGANG-KR", "HARBOUR-HK", payload);
      expect(await verifyInstitutionMetadata(ctx, "HARBOUR-HK", signed)).toBe("HANGANG-KR");
      await expect(verifyInstitutionMetadata(ctx, "HARBOUR-HK", signed)).rejects.toThrow("replay");
    } finally {
      store.db.close();
    }
  });
  it("rejects modified content, target, signer and registry domain", async () => {
    const { ctx, payload, store, keys } = fixture();
    try {
      const signed = await authenticatedMetadata(ctx, "HANGANG-KR", "HARBOUR-HK", payload);
      await expect(
        verifyInstitutionMetadata(ctx, "HARBOUR-HK", { ...signed, "travelpass.tr.phase": "abort" }),
      ).rejects.toThrow("signer mismatch");
      await expect(verifyInstitutionMetadata(ctx, "HANGANG-KR", signed)).rejects.toThrow("authentication");
      const wrong = await authenticatedMetadata(
        { ...ctx, signer: privateKeyToAccount(keys.evm.attacker) },
        "HANGANG-KR",
        "HARBOUR-HK",
        payload,
      );
      await expect(verifyInstitutionMetadata(ctx, "HARBOUR-HK", wrong)).rejects.toThrow("signer mismatch");
      const other = {
        ...ctx,
        ledger: {
          ...ctx.ledger,
          deployment: { ...ctx.ledger.deployment, registry: privateKeyToAccount(keys.evm.attacker).address },
        },
      };
      await expect(verifyInstitutionMetadata(other, "HARBOUR-HK", signed)).rejects.toThrow("signer mismatch");
    } finally {
      store.db.close();
    }
  });
  it("rejects expired authentication and suspended peers", async () => {
    const { ctx, payload, store, peer } = fixture();
    try {
      const signed = await authenticatedMetadata(ctx, "HANGANG-KR", "HARBOUR-HK", payload);
      await expect(
        verifyInstitutionMetadata({ ...ctx, now: () => new Date("2026-11-26T12:01:00Z") }, "HARBOUR-HK", signed),
      ).rejects.toThrow("expired");
      peer.status = "Suspended";
      await expect(verifyInstitutionMetadata(ctx, "HARBOUR-HK", signed)).rejects.toThrow("inactive");
    } finally {
      store.db.close();
    }
  });
});
