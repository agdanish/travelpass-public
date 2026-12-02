import { recordIdFor } from "@travelpass/core";
import { describe, expect, it } from "vitest";
import { assertBundleFlow, assertCleanIndex, assertPublishable } from "../lib/proof-publication";

describe("proof publication guard", () => {
  it("rejects a valid-looking bundle for a different flow or invalid filename", () => {
    const bundle = { attestation: { recordId: recordIdFor("flow-1") } };
    expect(() => assertBundleFlow("flow-1", bundle)).not.toThrow();
    expect(() => assertBundleFlow("flow-2", bundle)).toThrow(/different|requested flow/);
    expect(() => assertBundleFlow("../flow-1", bundle)).toThrow(/invalid/);
  });
  it("rejects an existing staged file without changing it", () => {
    expect(() => assertCleanIndex(["unrelated.ts"])).toThrow(/staged/);
    expect(() => assertCleanIndex([])).not.toThrow();
  });

  it("requires explicit allowed files and rejects traversal and raw calls", () => {
    for (const path of [
      "docs/proof",
      "docs/proof/../../.env.local",
      "packages/hsp/fixtures/live/call.json",
      "deployments/keys.json",
    ]) {
      expect(() => assertPublishable(path, "{}", [])).toThrow();
    }
  });

  it("blocks secrets and reusable authorization but preserves legitimate proof signatures", () => {
    const path = "apps/web/public/proof-bundles/live.json";
    expect(() => assertPublishable(path, JSON.stringify({ signature: "institutional-signature" }), [])).not.toThrow();
    expect(() =>
      assertPublishable(path, JSON.stringify({ nested: { payment_mandate_json: "authorization" } }), []),
    ).toThrow();
    expect(() => assertPublishable(path, JSON.stringify({ privateKey: "secret" }), [])).toThrow();
    expect(() =>
      assertPublishable(path, JSON.stringify({ description: "owned-secret-value" }), ["owned-secret-value"]),
    ).toThrow();
    expect(() => assertPublishable(path, "not JSON", [])).toThrow();
  });

  it("detects configured secrets even when their JSON encoding is escaped", () => {
    const path = "apps/web/public/proof-bundles/live.json";
    expect(() => assertPublishable(path, '{"nested":["\\u0073ecret-value"]}', ["secret-value"])).toThrow();
    expect(() => assertPublishable(path, '{"\\u0073ecret-value":"x"}', ["secret-value"])).toThrow();
  });

  it("rejects raw authorizations embedded in exported receipt arrays", () => {
    const path = "apps/web/public/proof.json";
    const snapshot = JSON.stringify({ smoke: [{ payment_payload: { signature: "reusable" } }] });
    expect(() => assertPublishable(path, snapshot, [])).toThrow(/sensitive field/);
  });
});
