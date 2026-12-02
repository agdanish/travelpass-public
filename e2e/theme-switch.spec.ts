import { expect, type Page, test } from "@playwright/test";
import { installProbe, takeThemeSwitches } from "./support/app";

/**
 * The theme switch animation (polish plan, item 6): a circle that grows from the toggle (View Transitions, about 550 ms), a 250 ms
 * colour cross-fade on a fixed list of properties where the API is missing, an instant switch under reduced motion and
 * `?motion=off`, a glyph that turns a quarter, and scenes that stay where they are. The colours themselves, the persistence and
 * every route are covered by theme.spec.ts.
 */
test.use({ colorScheme: "dark" });

const THEME_BUTTON = /Switch to the (light|dark) theme/;
const FADED = ["background-color", "border-color", "box-shadow", "color", "fill", "stroke"];

const toggleBtn = (page: Page) => page.getByRole("banner").getByRole("button", { name: THEME_BUTTON });
const theme = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
/** Neither a reveal nor a fade is left on the document. */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      !document.documentElement.hasAttribute("data-theme-vt") &&
      !document.documentElement.classList.contains("tp-theme-fade"),
  );
const open = async (page: Page, hash = "#/faq", query = "") => {
  await page.goto(`/${query}${hash}`);
  await expect(page.locator("main h1").first()).toBeVisible();
};

test("the new theme is revealed by a circle that grows from the toggle", async ({ page }) => {
  await installProbe(page);
  await page.addInitScript(() => {
    const seen: { rx: string; ry: string; rr: string }[] = [];
    (window as unknown as { __reveal: typeof seen }).__reveal = seen;
    new MutationObserver(() => {
      const r = document.documentElement;
      if (r.hasAttribute("data-theme-vt"))
        seen.push({
          rx: r.style.getPropertyValue("--tp-rx"),
          ry: r.style.getPropertyValue("--tp-ry"),
          rr: r.style.getPropertyValue("--tp-rr"),
        });
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-theme-vt"] });
  });
  await open(page);
  expect(await theme(page)).toBe("dark");
  const btn = toggleBtn(page);
  const box = await btn.boundingBox();
  if (!box) throw new Error("the toggle has no box");
  await btn.click();
  expect(
    await page.evaluate(() => localStorage.getItem("travelpass.theme")),
    "saved at once, before the reveal ends",
  ).toBe("light");
  await expect.poll(() => theme(page)).toBe("light");
  await expect.poll(() => settled(page), { timeout: 3000 }).toBe(true);

  const [sw, ...rest] = await takeThemeSwitches(page);
  expect(rest).toEqual([]);
  expect(sw?.mode).toBe("vt");
  expect(sw?.ms, "about 550 ms").toBeGreaterThan(450);
  expect(sw?.ms).toBeLessThan(1000);

  const reveal = await page.evaluate(
    () => (window as unknown as { __reveal: { rx: string; ry: string; rr: string }[] }).__reveal,
  );
  expect(reveal, "one reveal").toHaveLength(1);
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const { vw, vh } = await page.evaluate(() => ({ vw: window.innerWidth, vh: window.innerHeight }));
  expect(
    Math.abs(Number.parseFloat(reveal[0]?.rx ?? "") - cx),
    "grows from the middle of the button (x)",
  ).toBeLessThanOrEqual(1.5);
  expect(
    Math.abs(Number.parseFloat(reveal[0]?.ry ?? "") - cy),
    "grows from the middle of the button (y)",
  ).toBeLessThanOrEqual(1.5);
  expect(Number.parseFloat(reveal[0]?.rr ?? ""), "far enough to cover the farthest corner").toBeGreaterThanOrEqual(
    Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy)) - 1,
  );
  expect(
    await page.evaluate(() => document.documentElement.style.getPropertyValue("--tp-rx")),
    "its variables are gone",
  ).toBe("");
});

test("without the View Transitions API the colours cross-fade for 250 ms on a fixed list of properties", async ({
  page,
}) => {
  await installProbe(page);
  await page.addInitScript(() => {
    delete (Document.prototype as unknown as { startViewTransition?: unknown }).startViewTransition;
  });
  await open(page);
  const readHeader = () =>
    page.evaluate(() => getComputedStyle(document.querySelector(".tp-header") as Element).transitionProperty);
  const original = await readHeader();
  await toggleBtn(page).click();
  const during = await page.evaluate(() => {
    const read = (el: Element) => {
      const s = getComputedStyle(el);
      return {
        props: s.transitionProperty
          .split(",")
          .map((x) => x.trim())
          .sort(),
        duration: s.transitionDuration,
      };
    };
    return {
      on: document.documentElement.classList.contains("tp-theme-fade"),
      header: read(document.querySelector(".tp-header") as Element),
      body: read(document.body),
      main: read(document.querySelector("main") as Element),
    };
  });
  expect(during.on, "the temporary class is on").toBe(true);
  for (const s of [during.header, during.body, during.main]) {
    expect(s.props, "only the colour properties transition").toEqual(FADED);
    expect(new Set(s.duration.split(",").map((d) => d.trim())), "each one for 250 ms").toEqual(new Set(["0.25s"]));
  }
  await expect.poll(() => settled(page), { timeout: 3000 }).toBe(true);
  expect(await readHeader(), "the class is removed and every element is back to its own transitions").toBe(original);
  expect(await theme(page)).toBe("light");
  const [sw] = await takeThemeSwitches(page);
  expect(sw?.mode).toBe("fade");
  expect(sw?.ms).toBeGreaterThanOrEqual(250);
  expect(sw?.ms).toBeLessThan(700);
});

/** The switch happens in the click itself: no reveal, no fade class, nothing left behind. */
async function instantSwitch(page: Page, query: string) {
  await installProbe(page);
  await page.addInitScript(() => {
    (window as unknown as { __touched: boolean }).__touched = false;
    new MutationObserver(() => {
      const r = document.documentElement;
      if (r.hasAttribute("data-theme-vt") || r.classList.contains("tp-theme-fade"))
        (window as unknown as { __touched: boolean }).__touched = true;
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-theme-vt", "class"] });
  });
  await open(page, "#/faq", query);
  await toggleBtn(page).click();
  expect(await theme(page), "already switched when the click returns").toBe("light");
  const [sw] = await takeThemeSwitches(page);
  expect(sw?.mode).toBe("instant");
  expect(sw?.ms).toBeLessThan(100);
  expect(
    await page.evaluate(() => (window as unknown as { __touched: boolean }).__touched),
    "no reveal or fade ever started",
  ).toBe(false);
}

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the switch is instant", async ({ page }) => instantSwitch(page, ""));
});

test("?motion=off switches at once", async ({ page }) => instantSwitch(page, "?motion=off"));

test("scenes are not recreated by a theme switch", { tag: "@timing" }, async ({ page }) => {
  test.setTimeout(180_000);
  await installProbe(page);
  await page.goto("/#/about");
  await expect(page.locator("main h1").first()).toBeVisible();
  for (const hash of ["#/audit", "#/how-it-works", "#/trust", "#/mandates"]) {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
    // The outgoing page stays visible while the requested chunk loads. Its h1 is not readiness for this route.
    await expect(page.locator("main")).toHaveAttribute("data-route", hash.slice(1));
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => !document.documentElement.hasAttribute("data-nav")), { timeout: 3000 })
      .toBe(true);
    // The scenes start when the page transition ends; give the engines time to be up.
    await page.waitForTimeout(2500);
    const before = await page.evaluate(() => {
      const els = [...document.querySelectorAll("canvas, video, .hw-fallback")];
      els.forEach((el, i) => {
        (el as unknown as { __keep: number }).__keep = i + 1;
      });
      return { n: els.length, gl: (window as unknown as { __tp: { gl: unknown[] } }).__tp.gl.length };
    });
    expect(before.n, `${hash} has a canvas, video or static glass fallback to watch`).toBeGreaterThan(0);
    for (let i = 0; i < 2; i++) {
      await toggleBtn(page).click();
      await expect.poll(() => settled(page), { timeout: 3000 }).toBe(true);
      await page.waitForTimeout(300);
    }
    const after = await page.evaluate(() => {
      const els = [...document.querySelectorAll("canvas, video, .hw-fallback")];
      return {
        n: els.length,
        kept: els.filter((el) => (el as unknown as { __keep?: number }).__keep).length,
        gl: (window as unknown as { __tp: { gl: unknown[] } }).__tp.gl.length,
      };
    });
    expect(after, `${hash}: the same canvases and videos, no new WebGL context`).toEqual({
      n: before.n,
      kept: before.n,
      gl: before.gl,
    });
  }
});

test("the sun and the moon turn a quarter as the theme changes", async ({ page }) => {
  await open(page);
  const glyphs = () =>
    page.evaluate(() => {
      const read = (sel: string) => {
        const s = getComputedStyle(document.querySelector(sel) as Element);
        return { opacity: Number(s.opacity), transform: s.transform, duration: s.transitionDuration };
      };
      return { sun: read(".tp-tglyph-sun"), moon: read(".tp-tglyph-moon") };
    });
  const dark = await glyphs();
  expect(dark.sun.opacity, "dark: the sun is offered").toBe(1);
  expect(dark.sun.transform).toBe("none");
  expect(dark.moon.opacity).toBe(0);
  expect(dark.moon.transform, "the moon waits turned away").not.toBe("none");
  expect(dark.sun.duration).toContain("0.45s");
  await toggleBtn(page).click();
  await expect.poll(() => settled(page), { timeout: 3000 }).toBe(true);
  await expect.poll(async () => (await glyphs()).moon.opacity, { timeout: 3000 }).toBe(1);
  const light = await glyphs();
  expect(light.moon.transform, "light: the moon is offered").toBe("none");
  expect(light.sun.opacity).toBe(0);
  expect(light.sun.transform, "the sun is turned away").not.toBe("none");
  await expect(page.getByRole("banner").getByRole("button", { name: "Switch to the dark theme" })).toBeVisible();
});

test("the toggle works from the keyboard and keeps focus", async ({ page }) => {
  await open(page);
  await toggleBtn(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => theme(page)).toBe("light");
  await expect.poll(() => settled(page), { timeout: 3000 }).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toMatch(
    /Switch to the dark theme/,
  );
});

test("a switch during a page transition fades, and leaves the page transition alone", async ({ page }) => {
  await installProbe(page);
  await open(page, "#/about");
  await page.evaluate(() => {
    window.location.hash = "#/proof";
  });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-scan")), { timeout: 5000 })
    .toBe(true);
  await toggleBtn(page).click();
  await expect
    .poll(() => page.evaluate(() => document.querySelector("main")?.getAttribute("data-route")), { timeout: 10_000 })
    .toBe("/proof");
  await expect
    .poll(() => page.evaluate(() => !document.documentElement.hasAttribute("data-scan")), { timeout: 3000 })
    .toBe(true);
  expect(await theme(page)).toBe("light");
  // The fade ends a little after the click: collect the switches until it has.
  const modes: string[] = [];
  await expect
    .poll(
      async () => {
        modes.push(...(await takeThemeSwitches(page)).map((s) => s.mode));
        return modes;
      },
      { timeout: 3000, message: "a second view transition would cut the page transition short, so it must fade" },
    )
    .toEqual(["fade"]);
});

test("a press during the reveal ends it at once and still does what the visitor meant", async ({ page }) => {
  await installProbe(page);
  await open(page, "#/about");
  const link = page.locator('header nav a[href="#/how-it-works"]:visible').first();
  const box = await link.boundingBox();
  if (!box) throw new Error("the link has no box");
  await toggleBtn(page).click();
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-theme-vt"), undefined, { polling: 5 });
  // Raw mouse input: while the reveal is up the browser aims it at <html>, so without the hand-off it would go nowhere.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => location.hash), { timeout: 5000 }).toBe("#/how-it-works");
  await expect.poll(() => settled(page), { timeout: 3000 }).toBe(true);
  const [sw] = await takeThemeSwitches(page);
  expect(sw?.mode).toBe("vt");
  expect(sw?.ms, "ended by the press, well before the 550 ms were up").toBeLessThan(450);
  expect(await theme(page)).toBe("light");
});

test("a reveal that never finishes is cleared by the failsafe", async ({ page }) => {
  await installProbe(page);
  await page.addInitScript(() => {
    const never = new Promise<void>(() => {});
    (document as unknown as { startViewTransition: unknown }).startViewTransition = (cb?: () => void) => {
      setTimeout(() => cb?.(), 30);
      return { ready: never, finished: never, updateCallbackDone: Promise.resolve(), skipTransition() {} };
    };
  });
  await open(page);
  await toggleBtn(page).click();
  await expect.poll(() => theme(page)).toBe("light");
  expect(await settled(page), "still on, well before the failsafe").toBe(false);
  await expect.poll(() => settled(page), { timeout: 2500 }).toBe(true);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--tp-rr"))).toBe("");
});
