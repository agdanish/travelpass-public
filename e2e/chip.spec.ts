import { expect, type Page, test } from "@playwright/test";

/**
 * The mode chip (polish plan, item 3): it replaced the full-width banner. A small header chip whose accessible name is the
 * full sentence, a popover on hover, focus and tap, "Live Testnet Evidence" on live evidence views, the sentence in the footer,
 * no fixed bar and no width change between the two kinds. Runs on dev, the live build and the static build.
 */
const FIXTURE = "http://localhost:4000";
const SENTENCE = "Sandbox - simulated payment rail";

const chip = (page: Page, name: string) => page.getByRole("banner").getByRole("button", { name });
const open = async (page: Page, hash: string) => {
  await page.goto(`/?motion=off${hash}`);
  await expect(page.locator("main h1").first()).toBeVisible();
};

type Rail = "sandbox" | "live";
/**
 * Puts the snapshot behind `/proof` in a rail. The static build serves the committed proof.json, which is a real run
 * ("live (HSP QA)"): "live" is that file as it is, "sandbox" answers the same file with `mode: "sandbox"`. The other builds ask the
 * fixture node, whose mode is switchable.
 */
async function setRail(page: Page, project: string, request: import("@playwright/test").APIRequestContext, rail: Rail) {
  // The real node (default project) cannot be switched between sandbox and live: the three UI projects cover both rails.
  test.skip(
    !["static", "dev", "live-build"].includes(project),
    "needs the fixture server or the static build to switch the rail",
  );
  if (project === "static") {
    await page.unroute("**/proof.json");
    if (rail === "live") return;
    await page.route("**/proof.json", async (route) => {
      // The page can close while a late request is in flight: that is the end of the test, not a failure.
      try {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        await route.fulfill({ response: res, json: { ...body, mode: "sandbox" } });
      } catch {
        /* the page or its context is gone */
      }
    });
    return;
  }
  await request.post(`${FIXTURE}/__preview/state`, { data: { mode: rail } });
}

test("sandbox: the chip says Sandbox, is named by the whole sentence, and there is no banner", async ({ page }) => {
  await open(page, "#/app");
  const c = chip(page, SENTENCE);
  await expect(c).toBeVisible();
  await expect(c).toHaveText("Sandbox");
  await expect(c).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.locator(".tp-hatch, [role='status']:not(.sr-only)"),
    "no banner strip after data loads",
  ).toHaveCount(0);
  const top = await page.getByRole("banner").evaluate((h) => h.getBoundingClientRect().top);
  expect(top, "the header starts at the top: no bar above it").toBe(0);
  await expect(page.getByText(SENTENCE), "the sentence is in the footer, once").toHaveCount(1);
  await expect(page.locator("footer").getByText(SENTENCE)).toBeVisible();
});

test("popover: hover, keyboard focus and click open it; Esc, leaving and a click elsewhere close it", async ({
  page,
}) => {
  await open(page, "#/app");
  const c = chip(page, SENTENCE);
  const pop = page.locator("#tp-chip-pop");
  await expect(pop).toHaveCount(0);

  await c.hover();
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("simulated payment rail");
  await expect(pop.getByRole("link", { name: "Open Proof" })).toHaveAttribute("href", "#/proof");
  await page.mouse.move(700, 500);
  await expect(pop, "leaving closes a hover popover").toHaveCount(0);

  await page.keyboard.press("Tab");
  await page.locator("header [data-nav-key]").first().focus();
  await c.focus();
  await expect(pop, "keyboard focus opens it").toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  await expect(c, "Esc keeps focus on the chip").toBeFocused();

  await c.click();
  await expect(pop).toBeVisible();
  await page.mouse.move(700, 500);
  await expect(pop, "a click pins it").toBeVisible();
  await page.mouse.click(700, 500);
  await expect(pop, "a click elsewhere closes it").toHaveCount(0);
});

test("live evidence: /proof says Live Testnet Evidence only when the snapshot says live, other pages keep Sandbox", async ({
  page,
  request,
}, testInfo) => {
  const project = testInfo.project.name;
  await setRail(page, project, request, "sandbox");
  try {
    await open(page, "#/proof");
    await expect(chip(page, SENTENCE), "a sandbox snapshot never claims live").toBeVisible();

    await setRail(page, project, request, "live");
    await page.reload();
    await expect(page.locator("main h1").first()).toBeVisible();
    const live = chip(page, "Live Testnet Evidence");
    await expect(live).toBeVisible();
    await expect(live).toHaveText("Live Testnet Evidence");
    await live.hover();
    await expect(page.locator("#tp-chip-pop")).toContainText("HSK Chain testnet");
    await expect(
      page.locator("#tp-chip-pop").getByRole("link", { name: "Open Proof" }),
      "already on Proof",
    ).toHaveCount(0);
    if (project === "static") {
      await open(page, "#/about");
      await expect(chip(page, SENTENCE), "a page that shows no evidence stays Sandbox").toBeVisible();
    }
  } finally {
    await setRail(page, project, request, "sandbox");
  }
});

test("no layout shift: the chip is as wide in both modes and the header does not move", async ({
  page,
  request,
}, testInfo) => {
  const project = testInfo.project.name;
  const measure = () =>
    page.evaluate(() => {
      const c = document.querySelector("header.tp-header .tp-chip") as HTMLElement;
      const h = document.querySelector("header.tp-header") as HTMLElement;
      return {
        chip: Math.round(c.getBoundingClientRect().width),
        left: Math.round(c.getBoundingClientRect().left),
        header: Math.round(h.getBoundingClientRect().height),
        nav: document.querySelector("header.tp-header nav")?.getAttribute("data-nav-count"),
      };
    });
  try {
    await setRail(page, project, request, "sandbox");
    await open(page, "#/proof");
    await expect(chip(page, SENTENCE)).toBeVisible();
    const sandbox = await measure();
    await setRail(page, project, request, "live");
    await page.reload();
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(chip(page, "Live Testnet Evidence")).toBeVisible();
    const live = await measure();
    expect(live.chip).toBe(sandbox.chip);
    expect(live.left).toBe(sandbox.left);
    expect(live.header).toBe(sandbox.header);
    expect(live.nav, "the nav fits the same number of links").toBe(sandbox.nav);
  } finally {
    await setRail(page, project, request, "sandbox");
  }
});

test("Korean: the chip and its sentence are translated", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("travelpass.lang", "ko"));
  await open(page, "#/app");
  const c = chip(page, "샌드박스 - 모의 결제망");
  await expect(c).toHaveText("샌드박스");
  await expect(page.locator("footer").getByText("샌드박스 - 모의 결제망")).toBeVisible();
});

for (const width of [390, 320]) {
  test(`phone (${width}px): only the dot shows, a tap opens the popover inside the screen and a second tap closes it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "#/app");
    const c = chip(page, SENTENCE);
    const box = await c.boundingBox();
    expect(box?.width, "a 44 px target").toBeGreaterThanOrEqual(44);
    await expect(page.locator(".tp-chip-label")).toHaveCSS("position", "absolute");
    await c.click();
    const pop = page.locator("#tp-chip-pop");
    await expect(pop).toBeVisible();
    const p = await pop.boundingBox();
    expect(p && p.x >= 0 && p.x + p.width <= width, "the popover stays on screen").toBe(true);
    await c.click();
    await expect(pop).toHaveCount(0);
  });
}
