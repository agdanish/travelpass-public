import { expect, type Page, test } from "@playwright/test";

/**
 * The top bar (polish plan, item 2): priority-plus fit, the "More" menu, one roving tab stop, the sliding indicator, the
 * fixed-width EN | KO control and the full-screen phone menu. Runs on the project's baseURL (dev, live build, static build).
 */
const ORDER = [
  "Reviewer Path",
  "Control Room",
  "How It Works",
  "Proof",
  "Verify Payment",
  "Approvals",
  "Compliance",
  "Agent Registry",
  "Trust and Limits",
  "About",
  "Institutions",
  "Mandates",
  "Audit Log",
  "Regulation Map",
  "Statuses and Use Cases",
  "Developers",
  "FAQ",
  "Disclaimer and Privacy",
];
const GROUP_SIZES = { Operate: 6, Evidence: 6, Learn: 6 };

const open = async (page: Page, hash = "#/app") => {
  await page.goto(`/?motion=off${hash}`);
  await expect(page.locator("main h1").first()).toBeVisible();
};
const bar = (page: Page) => page.locator("header nav a[data-nav-key]");
const barNames = (page: Page) => bar(page).allTextContents();

/** The fit is done by a ResizeObserver: wait until the count stops changing. */
async function settledCount(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = Number(await page.locator("header nav[data-nav-count]").getAttribute("data-nav-count"));
        const same = now === last;
        last = now;
        await page.waitForTimeout(120);
        return same;
      },
      { timeout: 5000 },
    )
    .toBe(true);
  return last;
}

test.describe("desktop bar", () => {
  test("the bar shows a prefix of the judge-journey order, More holds the rest, nothing is lost or doubled", async ({
    page,
  }) => {
    await open(page);
    const counts: number[] = [];
    for (const width of [1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      counts.push(await settledCount(page));
      const shown = await barNames(page);
      expect(shown, `${width}px: the bar shows the first items in order`).toEqual(ORDER.slice(0, shown.length));
      const more = page.locator("header [data-nav-more]");
      if (shown.length === ORDER.length) {
        await expect(more).toHaveCount(0);
        continue;
      }
      await more.click();
      const inMore = await page.locator("#tp-more-panel a").allTextContents();
      expect([...shown, ...inMore].sort(), `${width}px: bar + More = every page, once`).toEqual([...ORDER].sort());
      await page.keyboard.press("Escape");
    }
    // The Demo Video pill (desktop only) sits beside the mode chip and takes one slot at 1280 px.
    expect(counts[1], "at 1280 px most of the journey still fits beside the mode chip").toBeGreaterThanOrEqual(5);
    expect(counts, "a wider bar never shows fewer").toEqual([...counts].sort((a, b) => a - b));
  });

  test("the bar never touches the controls, and the page never scrolls sideways", async ({ page }) => {
    await open(page);
    for (const width of [1024, 1100, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await settledCount(page);
      const gap = await page.evaluate(() => {
        const last = [...document.querySelectorAll("header nav a[data-nav-key], header nav [data-nav-more]")].pop();
        const controls = document.querySelector(".tp-seg")?.parentElement;
        return controls && last ? controls.getBoundingClientRect().left - last.getBoundingClientRect().right : 99;
      });
      expect(gap, `${width}px: space between the last link and the controls`).toBeGreaterThan(4);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`).toBe(true);
    }
  });

  test("More: opens, groups the hidden pages, Esc returns focus, a link navigates and closes it", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await open(page);
    await settledCount(page);
    const trigger = page.locator("header [data-nav-more]");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const panel = page.locator("#tp-more-panel");
    await expect(panel).toBeVisible();
    const heads = await panel.locator("div > div").allTextContents();
    for (const g of Object.keys(GROUP_SIZES)) expect(heads.some((h) => h.toLowerCase() === g.toLowerCase())).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.press("ArrowDown");
    await expect(panel.locator("a").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(panel.locator("a").nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(panel.locator("a").last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(panel.locator("a").first()).toBeFocused();

    const href = await panel.locator("a").first().getAttribute("href");
    await panel.locator("a").first().click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(href);
    await expect(panel).toHaveCount(0);
    await expect(trigger, "the current page is inside More").toHaveAttribute("data-current", "true");

    await trigger.click();
    await page.mouse.click(10, 400);
    await expect(panel, "a click outside closes it").toHaveCount(0);
  });

  test("one roving tab stop: arrows, Home and End move inside the bar, Tab leaves it", async ({ page }) => {
    await open(page);
    await settledCount(page);
    await expect(page.locator('header nav [data-nav-key][tabindex="0"]')).toHaveCount(1);
    const current = page.locator('header nav a[aria-current="page"]');
    await expect(current).toHaveText("Control Room");
    await current.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("header nav a[data-nav-key]").nth(ORDER.indexOf("Control Room") + 1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.locator("header [data-nav-more]")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("header nav a[data-nav-key]").first(), "wraps around").toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.locator("header nav a[data-nav-key]").first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("header nav a[data-nav-key]:focus, header [data-nav-more]:focus")).toHaveCount(0);
    await expect(page.locator(".tp-header :focus"), "focus moved on to the controls").toHaveCount(1);
  });

  test("the indicator slides to the current page and follows it into More", async ({ page }) => {
    await open(page);
    await settledCount(page);
    const x = () =>
      page.locator(".tp-nav-track").evaluate((el) => (el as HTMLElement).style.getPropertyValue("--ind-x"));
    const o = () =>
      page.locator(".tp-nav-track").evaluate((el) => (el as HTMLElement).style.getPropertyValue("--ind-o"));
    const first = await x();
    await page.locator('header nav a[href="#/proof"]').click();
    await expect.poll(x).not.toBe(first);
    expect(await o()).toBe("1");
    await page.setViewportSize({ width: 1024, height: 800 });
    await settledCount(page);
    await page.evaluate(() => {
      window.location.hash = "#/legal";
    });
    await expect(page.locator("header [data-nav-more]")).toHaveAttribute("data-current", "true");
    expect(await o(), "the indicator sits under More").toBe("1");
  });
});

test("the active indicator sits under More when the page is one of the hidden ones", async ({ page }) => {
  await page.goto("/?motion=off#/about");
  await expect(page.locator("main h1").first()).toBeVisible();
  await expect(page.locator('[data-nav-key="more"]')).toBeVisible();
  // About is not in the bar at 1440 px, so More stands for it; the indicator slides there, so poll.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)?.getBoundingClientRect();
        const ind = box(".tp-nav-ind");
        const more = box('[data-nav-key="more"]');
        return !!ind && !!more && Math.abs(ind.left - more.left) < 2 && Math.abs(ind.right - more.right) < 2;
      }),
    )
    .toBe(true);
});

test.describe("language control", () => {
  for (const width of [1440, 390, 320]) {
    test(`EN | KO is two equal buttons that never wrap or move the header (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page);
      const measure = () =>
        page.evaluate(() => {
          const seg = document.querySelector(".tp-seg") as HTMLElement;
          const btns = [...seg.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
          return {
            segW: Math.round(seg.getBoundingClientRect().width),
            w: btns.map((b) => Math.round(b.width)),
            h: btns.map((b) => Math.round(b.height)),
            header: Math.round((document.querySelector("header") as HTMLElement).getBoundingClientRect().height),
            // the visible header content must fit (the hidden measuring row is wider on purpose); page-level reflow has its own spec
            headerOverflows: [...document.querySelectorAll("header *")].some((el) => {
              if (el.closest(".tp-nav-probe")) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5);
            }),
          };
        });
      const en = await measure();
      await page.getByRole("button", { name: "한국어" }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", "ko");
      const ko = await measure();
      expect(en.w[0]).toBe(en.w[1]);
      expect(ko.segW, "the control does not change width with the language").toBe(en.segW);
      expect(ko.header, "the header does not change height").toBe(en.header);
      expect(Math.max(...en.h), "one line: no wrapping").toBeLessThanOrEqual(48);
      expect(ko.headerOverflows).toBe(false);
      await expect(page.getByRole("button", { name: "한국어" })).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "English" }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      if (width < 1024) expect(Math.min(...en.w), "touch target").toBeGreaterThanOrEqual(44);
    });
  }
});

test.describe("full-screen menu", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("lists every page in three groups, behaves as a modal dialog and returns focus", async ({ page }) => {
    await open(page);
    const burger = page.locator('header button[aria-controls="tp-mobile-menu"]');
    await burger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    const box = await dialog.boundingBox();
    expect(box?.width).toBe(390);
    expect(box?.height, "it fills the screen").toBe(800);
    const names = await dialog.locator("a").allTextContents();
    // The Demo Video row leads the menu, above the three groups.
    expect(names[0], "the Demo Video row comes first").toBe("Demo Video");
    expect([...names.slice(1)].sort(), "every page once").toEqual([...ORDER].sort());
    for (const [g, n] of Object.entries(GROUP_SIZES)) {
      const section = dialog.locator("section", { has: page.getByRole("heading", { name: g, exact: true }) });
      await expect(section.locator("a"), `${g} has ${n} pages`).toHaveCount(n);
    }
    await expect(page.locator("main"), "the page behind is inert").toHaveAttribute("inert", "");
    await expect(page.locator("html")).toHaveCSS("overflow", "hidden");
    await expect(dialog.locator("a").first()).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(burger).toBeFocused();
    await expect(page.locator("main")).not.toHaveAttribute("inert", "");

    await burger.click();
    await dialog.getByRole("link", { name: "Disclaimer and Privacy" }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#/legal");
    await expect(dialog).toHaveCount(0);
  });
});
