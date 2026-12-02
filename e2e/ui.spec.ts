import { expect, test } from "@playwright/test";

const shot = (name: string) => `e2e/artifacts/${name}.png`;

test("Control Room: S2 refusal, S1 with both human approvals in the drawer", async ({ page, request }) => {
  await page.goto("/?motion=off#/app");
  // The full-width banner became a header chip (its accessible name is the whole sentence) plus a standing footer sentence.
  await expect(page.getByRole("button", { name: "Sandbox - simulated payment rail" })).toBeVisible();
  await expect(page.getByText("Sandbox - simulated payment rail")).toBeVisible();
  await page.getByRole("button", { name: "Run S2" }).click();
  // The refusal line names the enforcing institution ("Refused - regulator intervention enforced by ... - <reason>").
  await expect(page.getByText(/Refused - .*Beneficiary wallet is on the regulator's deny list/).first()).toBeVisible({
    timeout: 30_000,
  });
  await page.screenshot({ path: shot("01-control-room-s2"), fullPage: true });

  await page.getByRole("button", { name: "Run S1" }).click();
  for (const kind of ["Before Signing", "Before Submitting"]) {
    await expect(page.getByText(kind, { exact: true })).toBeVisible({ timeout: 60_000 });
    if (kind === "Before Signing") await page.screenshot({ path: shot("02-approval-drawer"), fullPage: false });
    await page.getByRole("button", { name: "Approve" }).click();
  }
  await expect(page.getByText("delivered the dataset").first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: shot("03-control-room-s1-done"), fullPage: true });
  const flows = (await (await request.get("/api/flows")).json()) as { id: string; scenario: string; state: string }[];
  const paid = flows.find((f) => f.scenario === "S1");
  expect(paid?.state).toBe("DONE");
  if (!paid) throw new Error("completed S1 missing");
  await page.goto(`/?motion=off#/verify/${paid.id}`);
  await expect(page.getByText("The settled token debit equals the quoted authorization")).toBeVisible();
  await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();
});

test("Compliance: freeze + unfreeze Kowloon; regulator opens a record", async ({ page }) => {
  await page.goto("/?motion=off#/compliance");
  await page.getByRole("button", { name: "Harbourline Securities (HK)" }).click();
  const row = page.locator("li", { hasText: "Kowloon Data Labs agent" });
  await row.getByRole("button", { name: "Freeze", exact: true }).click();
  await expect(page.getByText(/Frozen on Local anvil - tx/)).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: shot("04-compliance-freeze"), fullPage: true });
  await expect(row.getByRole("button", { name: "Unfreeze", exact: true })).toBeEnabled({ timeout: 15_000 });
  await row.getByRole("button", { name: "Unfreeze", exact: true }).click();
  await expect(page.getByText(/Active on Local anvil - tx/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Regulator" }).click();
  const settled = page.locator("tr", { hasText: "Settled" }).first();
  await settled.getByRole("button", { name: "Open" }).click();
  await expect(page.getByText("ALL CHECKS PASS")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: shot("05-regulator-open"), fullPage: true });
});

test("Proof and About render", async ({ page }) => {
  await page.goto("/?motion=off#/proof");
  await expect(page.getByRole("heading", { name: "HSP Payments" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Check It Yourself" })).toBeVisible();
  await page.screenshot({ path: shot("06-proof"), fullPage: true });
  await page.goto("/?motion=off#/about");
  await expect(page.getByText("The Six Know-Your-Agent Questions")).toBeVisible();
  await page.screenshot({ path: shot("07-about"), fullPage: true });
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.getByText("컨트롤 룸")).toBeVisible();
});
