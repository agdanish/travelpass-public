import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { fromRoot } from "@travelpass/config";

test("portable proof verifies in a browser and rejects altered consent", async ({ page, request }) => {
  const example = readFileSync(fromRoot("apps", "web", "public", "proof-bundles", "sandbox.json"));
  await page.goto("/?motion=off#/verify");
  const input = page.getByLabel("Choose Proof JSON");
  await input.setInputFiles({ name: "proof.json", mimeType: "application/json", buffer: example });
  await expect(
    page.getByText("Signatures and contents are consistent. Chain evidence remains unverified."),
  ).toBeVisible();
  const mutated = JSON.parse(example.toString());
  mutated.consents[0].signingDigest = `0x${"00".repeat(32)}`;
  await input.setInputFiles({
    name: "tampered.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(mutated)),
  });
  await expect(
    page.getByText(/^Verification FAILED: \d+ of \d+ checks did not pass \(.+\)\. Do not rely on this bundle\.$/),
  ).toBeVisible();
  const response = await request.get("/proof-bundles/sandbox.json");
  expect(response.ok()).toBe(true);
});
