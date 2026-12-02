import { expect, type Page, test } from "@playwright/test";

/**
 * The GitHub Pages bundle (VITE_DEMO=1) served under /travelpass-public/: the full app answered by the browser demo
 * engine (apps/web/src/demo), which replays runs captured from the real sandbox node. Every scenario goes through the
 * real buttons and approval drawer; outcomes are read from the newest row of the console's flow list.
 */
const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors, "browser console errors").toEqual([]));

const consoleView = async (page: Page) => {
  await page.goto("./?motion=off#/app#console");
  await expect(page.getByRole("button", { name: /^Run S1$/ })).toBeVisible({ timeout: 30_000 });
};
const newest = (page: Page) => page.locator("button[data-flow]").first();

async function run(page: Page, id: string, decisions: ("approve" | "decline")[], state: string, reason = "") {
  const before = await page.locator("button[data-flow]").count();
  await page.getByRole("button", { name: new RegExp(`^Run ${id}$`) }).click();
  await expect(page.locator("button[data-flow]")).toHaveCount(before + 1, { timeout: 15_000 });
  for (const d of decisions) {
    const button = page.getByRole("button", { name: d === "approve" ? /^Approve$/ : /^Decline$/ }).first();
    await expect(button).toBeEnabled({ timeout: 30_000 });
    await button.click();
  }
  await expect(newest(page)).toHaveAttribute("data-state", state, { timeout: 45_000 });
  await expect(newest(page)).toHaveAttribute("data-reason", reason);
}

test("the demo is labelled on every page and links to the real evidence", async ({ page }) => {
  for (const route of ["/app", "/judge", "/proof", "/approvals", "/audit"]) {
    await page.goto(`./?motion=off#${route}`);
    await expect(page.getByTestId("demo-strip")).toContainText("Browser demo");
  }
  await page.getByTestId("demo-strip").getByRole("link", { name: "Reviewer Path" }).click();
  await expect(page.locator('main[data-route="/judge"] h1')).toHaveText("Verify TravelPass in Three Minutes");
  // The judge page is the real evidence: HSK mainnet is recorded there, not simulated.
  await expect(page.locator("[data-mainnet-status]")).toHaveText("Verified");
});

test("S1 settles after two human approvals; S2, S3 and the receiving institution's freeze are refused before signing", async ({
  page,
}) => {
  await consoleView(page);
  await run(page, "S1", ["approve", "approve"], "DONE");
  await expect(newest(page)).toHaveAttribute("data-scenario", "S1");
  await run(page, "S2", [], "REFUSED", "DENYLIST_BENEFICIARY");
  await run(page, "S3", [], "REFUSED", "PAYEE_MISMATCH");
  await run(page, "VETO", [], "REFUSED", "AGENT_FROZEN");
});

test("a decline at either approval voids the payment; the AI procurement run settles", async ({ page }) => {
  await consoleView(page);
  await run(page, "S1", ["decline"], "VOIDED", "USER_DECLINED");
  await run(page, "S1", ["approve", "decline"], "VOIDED", "USER_DECLINED");
  await run(page, "PROCURE", ["approve", "approve"], "DONE");
  await expect(newest(page)).toHaveAttribute("data-scenario", "PROCURE");
});

test("a settled demo run opens as a receipt", async ({ page }) => {
  await consoleView(page);
  await run(page, "S1", ["approve", "approve"], "DONE");
  const id = await newest(page).getAttribute("data-flow");
  await page.goto(`./?motion=off#/flows/${id}`);
  await expect(page.locator("main")).toContainText(String(id).slice(-8), { timeout: 15_000 });
  await expect(page.locator("main")).toContainText("DONE");
});

test("the approval inbox shows a pending demo approval", async ({ page }) => {
  await consoleView(page);
  await page.getByRole("button", { name: /^Run S1$/ }).click();
  await page.goto("./?motion=off#/approvals");
  await expect(page.getByRole("button", { name: /^Approve$/ }).first()).toBeVisible({ timeout: 30_000 });
});

test("every route renders under the Pages sub-path, on desktop and on a phone", async ({ page }) => {
  const routes = [
    "/landing",
    "/app",
    "/judge",
    "/proof",
    "/audit",
    "/approvals",
    "/agents",
    "/compliance",
    "/institutions",
  ];
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    for (const r of [
      ...routes,
      "/mandates",
      "/verify",
      "/trust",
      "/how-it-works",
      "/use-cases",
      "/developers",
      "/regulation",
      "/faq",
      "/legal",
    ]) {
      await page.goto(`./?motion=off#${r}`);
      await expect(page.locator("main")).not.toBeEmpty({ timeout: 15_000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${r} at ${size.width}px scrolls sideways`).toBeLessThanOrEqual(1);
    }
  }
});

test("missing files 404 like GitHub Pages and the app needs no backend", async ({ page, request }) => {
  const failed: string[] = [];
  page.on("requestfailed", (r) => failed.push(r.url()));
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().endsWith("/does-not-exist")) failed.push(`${r.status()} ${r.url()}`);
  });
  await consoleView(page);
  await run(page, "S2", [], "REFUSED", "DENYLIST_BENEFICIARY");
  expect((await request.get("./does-not-exist")).status()).toBe(404);
  expect(failed, "failed or missing requests").toEqual([]);
});
