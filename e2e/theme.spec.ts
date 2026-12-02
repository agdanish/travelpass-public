import { expect, type Page, test } from "@playwright/test";
import { PAGES, realFlowId, resolvePath } from "./support/app";

/**
 * The light theme (polish plan, item 4), every route in both themes: the toggle must visibly change the page that follows the
 * theme (the Continuation), scenes must keep their tone (dark stays dark, light stays light, "theme" scenes follow), the choice
 * must survive a reload, nothing may flash, the OS preference must apply when nothing is saved, and other tabs must follow.
 */
const THEME_BUTTON = /Switch to the (light|dark) theme/;
const SCENE_TONE: Record<string, "dark" | "light" | "theme"> = {
  "/app": "dark",
  "/compliance": "dark",
  "/mandates": "dark",
  "/trust": "dark",
  "/faq": "dark",
  "/use-cases": "dark",
  "/developers": "dark",
  "/regulation": "dark",
  "/legal": "dark",
  "/proof": "dark",
  "/verify": "dark",
  "/how-it-works": "dark",
  "/about": "theme",
  "/judge": "theme",
  "/landing": "theme",
  "/approvals": "theme",
  "/agents": "theme",
  "/institutions": "theme",
  "/audit": "theme",
  "/flows/:id": "theme",
  "/no-such-page": "theme",
};

/** What the visitor's eyes depend on, read in the page (colours are converted by a canvas, so any CSS colour syntax works). */
const lookNow = (page: Page) =>
  page.evaluate(() => {
    const px = (css: string) => {
      const c = document.createElement("canvas");
      c.width = c.height = 1;
      const x = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
      x.clearRect(0, 0, 1, 1);
      x.fillStyle = css;
      x.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = x.getImageData(0, 0, 1, 1).data as unknown as number[];
      return { r: r as number, g: g as number, b: b as number, a: (a as number) / 255 };
    };
    const lum = (c: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const effective = (el: Element | null) => {
      for (let n = el; n; n = n.parentElement) {
        const c = px(getComputedStyle(n).backgroundColor);
        if (c.a > 0.9) return c;
      }
      return px(getComputedStyle(document.documentElement).backgroundColor);
    };
    const root = document.documentElement;
    return {
      attr: root.getAttribute("data-theme"),
      scheme: getComputedStyle(root).colorScheme,
      ui: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
      saved: localStorage.getItem("travelpass.theme"),
      ground: lum(effective(root)),
      scene: lum(effective(document.querySelector(".tp-scene"))),
      cont: lum(effective(document.querySelector(".tp-cont-in"))),
      route: document.querySelector("main")?.getAttribute("data-route"),
      sceneTheme: document.querySelector(".ci")?.getAttribute("data-ci-theme"),
      sceneCss: document.querySelector(".tp-scene")
        ? getComputedStyle(document.querySelector(".tp-scene") as Element).backgroundColor
        : null,
      contToken: document.querySelector(".tp-cont")
        ? getComputedStyle(document.querySelector(".tp-cont") as Element).getPropertyValue("--tp-bg")
        : null,
    };
  });

/** Reads the look once the colours have stopped moving (backgrounds transition for a few hundred ms after a switch). */
async function look(page: Page, ready: (sample: Awaited<ReturnType<typeof lookNow>>) => boolean = () => true) {
  let last = await lookNow(page);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const now = await lookNow(page);
    if (ready(now) && now.ground === last.ground && now.scene === last.scene && now.cont === last.cont) return now;
    last = now;
  }
  return last;
}

async function openRoute(page: Page, path: string) {
  await page.goto(`/?motion=off#${path}`);
  await expect(page.locator("main h1").first()).toBeVisible();
}
const reload = async (page: Page) => {
  await page.reload();
  await expect(page.locator("main h1").first()).toBeVisible();
};
const clickToggle = (page: Page) => page.getByRole("banner").getByRole("button", { name: THEME_BUTTON }).click();
const attr = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-theme"));

test("every route: the switch changes the page that follows the theme, scenes keep their tone, the choice survives a reload", {
  tag: "@timing",
}, async ({ page, request }) => {
  test.setTimeout(900_000);
  const flow = await realFlowId(request);
  const problems: string[] = [];
  for (const p of PAGES) {
    const path = resolvePath(p.path, flow);
    const tone = SCENE_TONE[p.path] as "dark" | "light" | "theme";
    await openRoute(page, path);
    await page.evaluate(() => localStorage.setItem("travelpass.theme", "dark"));
    await reload(page);
    const dark = await look(page);
    await clickToggle(page);
    await expect.poll(() => attr(page)).toBe("light");
    // Two unchanged samples can still be the old descendant palette after <html> changes.
    // Wait within the same 20×150 ms budget for the already-required colour change;
    // the assertions and their luminance thresholds below remain unchanged.
    const light = await look(
      page,
      (sample) => sample.cont > dark.cont + 0.5 && (tone !== "theme" || sample.scene > dark.scene + 0.3),
    );
    await reload(page);
    const kept = await look(page);
    await clickToggle(page);
    await expect.poll(() => attr(page)).toBe("dark");
    await reload(page);
    const back = await look(page);

    const at = `${p.path}:`;
    if (dark.attr !== "dark" || dark.scheme !== "dark" || dark.ui !== "#101012")
      problems.push(`${at} dark state ${JSON.stringify(dark)}`);
    if (light.attr !== "light" || light.scheme !== "light" || light.ui !== "#ffffff" || light.saved !== "light")
      problems.push(`${at} light state ${JSON.stringify(light)}`);
    if (!(light.ground > dark.ground + 0.5))
      problems.push(
        `${at} the page ground did not get lighter (${dark.ground.toFixed(2)} -> ${light.ground.toFixed(2)})`,
      );
    if (!(light.cont > dark.cont + 0.5))
      problems.push(
        `${at} the Continuation did not get lighter (${dark.cont.toFixed(2)} -> ${light.cont.toFixed(2)}): ${JSON.stringify(light)}`,
      );
    if (kept.attr !== "light" || !(kept.cont > 0.5)) problems.push(`${at} the light choice did not survive a reload`);
    if (back.attr !== "dark" || !(back.cont < 0.2)) problems.push(`${at} dark did not come back after a reload`);
    if (tone === "dark" && !(dark.scene < 0.15 && light.scene < 0.15))
      problems.push(`${at} a dark scene changed (${dark.scene.toFixed(2)} -> ${light.scene.toFixed(2)})`);
    if (tone === "light" && !(dark.scene > 0.8 && light.scene > 0.8))
      problems.push(`${at} a light scene changed (${dark.scene.toFixed(2)} -> ${light.scene.toFixed(2)})`);
    if (tone === "theme" && !(light.scene > dark.scene + 0.3))
      problems.push(`${at} a themed scene did not follow (${dark.scene.toFixed(2)} -> ${light.scene.toFixed(2)})`);
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("no flash: the saved theme is on <html> while the document is still being parsed", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("travelpass.theme", "light");
    const w = window as unknown as { __first?: { value: string | null; state: string } };
    new MutationObserver(() => {
      if (!w.__first && document.documentElement?.hasAttribute("data-theme"))
        w.__first = { value: document.documentElement.getAttribute("data-theme"), state: document.readyState };
    }).observe(document, { attributes: true, attributeFilter: ["data-theme"], childList: true, subtree: true });
  });
  await openRoute(page, "/faq");
  const first = await page.evaluate(
    () => (window as unknown as { __first?: { value: string; state: string } }).__first,
  );
  expect(first, "set by the inline script, before the app mounted").toEqual({ value: "light", state: "loading" });
  expect((await look(page)).ui).toBe("#ffffff");
});

test("the OS preference applies when nothing is saved, follows it live, and a saved choice wins", async ({
  browser,
  baseURL,
}) => {
  const ctx = await browser.newContext({ colorScheme: "light", baseURL });
  const page = await ctx.newPage();
  await openRoute(page, "/faq");
  expect(await attr(page)).toBe("light");
  expect((await look(page)).saved).toBeNull();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => attr(page), "follows the OS while nothing is saved").toBe("dark");
  await clickToggle(page); // an explicit choice: light
  await expect.poll(() => attr(page)).toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(300);
  expect(await attr(page), "the saved choice wins over the OS").toBe("light");
  await ctx.close();
});

test("another tab follows the choice", async ({ context, baseURL }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto(`${baseURL}/?motion=off#/faq`);
  await b.goto(`${baseURL}/?motion=off#/legal`);
  await expect(a.locator("main h1").first()).toBeVisible();
  await expect(b.locator("main h1").first()).toBeVisible();
  const before = await attr(b);
  await clickToggle(a);
  await expect.poll(() => attr(b)).not.toBe(before);
  expect(await attr(b)).toBe(await attr(a));
});

test("a switch shows no pop-up, on a fixed opening scene or a themed one; a screen reader is told", async ({
  page,
}) => {
  for (const path of ["/app", "/approvals"]) {
    await openRoute(page, path);
    await page.evaluate(() => localStorage.setItem("travelpass.theme", "dark"));
    await reload(page);
    await clickToggle(page);
    await expect.poll(() => attr(page)).toBe("light");
    const said = page.getByRole("status").filter({ hasText: /theme on/ });
    await expect(said, `${path}: it is announced`).toHaveText("Light theme on");
    await expect(said, `${path}: to a screen reader only`).toHaveClass(/sr-only/);
    // The note that used to appear (with "See the page" and "Dismiss") would be there by now.
    await page.waitForTimeout(500);
    await expect(page.getByRole("button", { name: /^(See the page|Dismiss)$/ }), `${path}: no note`).toHaveCount(0);
  }
});

test("Korean: the announcement is translated", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("travelpass.lang", "ko"));
  await openRoute(page, "/app");
  await page.evaluate(() => localStorage.setItem("travelpass.theme", "dark"));
  await reload(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: /(라이트|다크) 테마로 전환/ })
    .click();
  await expect(page.getByRole("status").filter({ hasText: /테마를 켰습니다/ })).toHaveText("라이트 테마를 켰습니다");
});
