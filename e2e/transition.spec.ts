import { expect, type Page, test } from "@playwright/test";
import { installProbe, realFlowId, takeTransitions, watch } from "./support/app";

/**
 * The page transition (polish plan, item 5): a boarding-pass scan of about 450 ms between two pages, a slim progress bar
 * instead of a spinner when a chunk is still loading, chunk prefetching on hover / focus / touch, and the guarantees around
 * them: instant under reduced motion and `?motion=off`, a failsafe that always completes the swap and clears it, never
 * blocking input, the old scene gone before the next one mounts, and a page that keeps its own route while the next one loads.
 * It runs on the live page, not as a View Transition: during one Chrome sends every pointer event to <html> and a real click
 * on a link is lost (the input test below uses raw mouse input for that reason: an auto-waiting click would hide it).
 * The long-task budget during a scan is measured in nav-stress.spec.ts.
 */
const chunk = (name: string) => new RegExp(`/${name}[-.\\w]*\\.(js|tsx)(\\?.*)?$`);

const route = (page: Page) => page.evaluate(() => document.querySelector("main")?.getAttribute("data-route") ?? "");
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
/** The page for route `r` is on screen and has its headline (a booting scene shows its poster first, without one). */
const onPage = (page: Page, r: string) =>
  expect
    .poll(
      () =>
        page.evaluate(
          (x) =>
            document.querySelector("main")?.getAttribute("data-route") === x &&
            Boolean(document.querySelector("main h1")),
          r,
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
/** Nothing of a transition is left on the document. */
const cleared = (page: Page) =>
  page.evaluate(
    () => !document.documentElement.hasAttribute("data-scan") && !document.documentElement.hasAttribute("data-nav"),
  );

/** Every value the transition attributes on <html> take, in order (a transition that is only a fade never sets data-scan). */
const recordAttrs = (page: Page) =>
  page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __attrs: string[] }).__attrs = seen;
    new MutationObserver((list) => {
      for (const r of list) {
        const name = r.attributeName as string;
        const v = document.documentElement.getAttribute(name);
        if (v !== null) seen.push(`${name}=${v}`);
      }
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-scan", "data-nav"] });
  });
const attrsSeen = (page: Page) => page.evaluate(() => (window as unknown as { __attrs: string[] }).__attrs);

test("a navigation runs one scan of about half a second and leaves nothing behind", async ({ page }) => {
  await installProbe(page);
  await page.goto("/#/about");
  await onPage(page, "/about");
  await go(page, "#/faq");
  await onPage(page, "/faq");
  await expect.poll(() => cleared(page), { timeout: 3000 }).toBe(true);
  const swaps = await takeTransitions(page);
  expect(swaps, "one navigation, one transition").toHaveLength(1);
  expect(swaps[0]?.mode, "the scan, not an instant swap").toBe("css");
  expect(swaps[0]?.ms, "a real animation").toBeGreaterThan(300);
  expect(swaps[0]?.ms, "never past the 1.2 s failsafe").toBeLessThanOrEqual(1300);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the swap is instant with at most a 100 ms fade, and no scan", async ({ page }) => {
    await installProbe(page);
    await recordAttrs(page);
    await page.goto("/#/about");
    await onPage(page, "/about");
    await go(page, "#/faq");
    await onPage(page, "/faq");
    await expect.poll(() => cleared(page), { timeout: 1000 }).toBe(true);
    const swaps = await takeTransitions(page);
    expect(swaps[0]?.mode).toBe("instant");
    expect(swaps[0]?.scan, "a fade of 100 ms at most (building the page is not part of it)").toBeLessThanOrEqual(150);
    const attrs = await attrsSeen(page);
    expect(attrs.length, "the fade ran").toBeGreaterThan(0);
    expect(
      attrs.every((a) => a === "data-nav=fade"),
      "a fade at most, never the scan",
    ).toBe(true);
  });
});

test("?motion=off swaps without any fade or scan", async ({ page }) => {
  await installProbe(page);
  await recordAttrs(page);
  await page.goto("/?motion=off#/about");
  await onPage(page, "/about");
  await go(page, "#/faq");
  await onPage(page, "/faq");
  const swaps = await takeTransitions(page);
  expect(swaps[0]?.mode).toBe("instant");
  expect(swaps[0]?.scan, "no animation at all").toBeLessThan(50);
  expect(await attrsSeen(page), "nothing was ever set").toEqual([]);
});

test("the 1.2 s failsafe completes the swap and clears the transition when its timers never fire", async ({ page }) => {
  await installProbe(page);
  // As in a stalled tab: the animation's own timers (160 ms and 290 ms, exactly) never fire; every other timer runs.
  await page.addInitScript(() => {
    const set = window.setTimeout.bind(window);
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
      ms === 160 || ms === 290 ? 0 : set(fn, ms, ...args)) as typeof window.setTimeout;
  });
  await page.goto("/#/about");
  await onPage(page, "/about");
  await go(page, "#/faq");
  await page.waitForTimeout(700);
  expect(await route(page), "the swap waits for its timer").toBe("/about");
  expect(await cleared(page), "the transition is still up").toBe(false);
  await onPage(page, "/faq");
  expect(await cleared(page), "the failsafe cleared it").toBe(true);
  const swaps = await takeTransitions(page);
  expect(swaps[0]?.ms).toBeGreaterThan(1100);
  expect(swaps[0]?.ms).toBeLessThan(1700);
});

test("a swap that fails leaves nothing on screen and says so in the console", async ({ page }) => {
  await installProbe(page);
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.addInitScript(() => {
    const mark = performance.mark.bind(performance);
    performance.mark = ((name: string, options?: PerformanceMarkOptions) => {
      if (name === "tp-swap-ready") throw new Error("test failure after the swap");
      return mark(name, options);
    }) as typeof performance.mark;
  });
  await page.goto("/#/about");
  await onPage(page, "/about");
  await go(page, "#/faq");
  await onPage(page, "/faq");
  await expect.poll(() => cleared(page), { timeout: 1000 }).toBe(true);
  await expect(page.getByRole("banner")).toBeVisible();
  expect(errors.join("\n")).toContain("test failure after the swap");
});

test("a slow chunk keeps the old page on screen, shows the slim progress bar and never goes blank", async ({
  page,
}) => {
  await page.route(chunk("Legal"), async (r) => {
    await new Promise((d) => setTimeout(d, 1800));
    await r.continue();
  });
  await page.goto("/#/about");
  await onPage(page, "/about");
  await go(page, "#/legal");
  const samples: { route: string; h1: boolean; busy: string | null; bar: boolean; at: number }[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 1300) {
    samples.push(
      await page.evaluate(() => ({
        route: document.querySelector("main")?.getAttribute("data-route") ?? "",
        h1: Boolean(document.querySelector("main h1")),
        busy: document.querySelector("main")?.getAttribute("aria-busy") ?? null,
        bar: document.querySelector(".tp-progress")?.hasAttribute("data-on") ?? false,
        at: Date.now(),
      })),
    );
    await page.waitForTimeout(50);
  }
  expect(
    samples.every((s) => s.route === "/about" && s.h1),
    "the old page is on screen the whole time, never a blank screen",
  ).toBe(true);
  const late = samples.filter((s) => s.at - t0 > 400);
  expect(
    late.every((s) => s.bar && s.busy === "true"),
    "the progress bar is up",
  ).toBe(true);
  expect(
    samples.filter((s) => s.at - t0 < 60).some((s) => s.bar),
    "not before 120 ms",
  ).toBe(false);
  await onPage(page, "/legal");
  await expect
    .poll(() => page.evaluate(() => document.querySelector(".tp-progress")?.hasAttribute("data-on")))
    .toBe(false);
});

test("links prefetch their page on hover, keyboard focus and touch", async ({ page }) => {
  // `?motion=off` also switches the idle prefetching off, so only the three triggers can load a chunk here.
  const hits: string[] = [];
  page.on("request", (r) => {
    for (const name of ["Faq", "Legal", "Proof"]) if (chunk(name).test(r.url())) hits.push(name);
  });
  await page.goto("/?motion=off#/about");
  await onPage(page, "/about");
  await page.waitForTimeout(600);
  expect(hits, "nothing loaded before a link is approached").toEqual([]);
  await page.locator('footer a[href="#/faq"]').hover();
  await expect.poll(() => hits.includes("Faq"), { message: "hover" }).toBe(true);
  await page.locator('footer a[href="#/legal"]').focus();
  await expect.poll(() => hits.includes("Legal"), { message: "keyboard focus" }).toBe(true);
  await page.locator('header nav a[href="#/proof"]:visible').first().dispatchEvent("touchstart");
  await expect.poll(() => hits.includes("Proof"), { message: "touch" }).toBe(true);
});

test("the old scene is gone before the next one mounts", { tag: "@timing" }, async ({ page }) => {
  await installProbe(page);
  await page.goto("/#/how-it-works");
  await onPage(page, "/how-it-works");
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const w = window as unknown as {
      __tp: { gl: { canvas: WeakRef<HTMLCanvasElement>; ctx: WeakRef<WebGLRenderingContext> }[] };
      __mut: string[];
      __most: { gl: number; video: number };
    };
    const main = document.querySelector("main") as HTMLElement;
    w.__mut = [];
    new MutationObserver((list) => {
      for (const r of list) w.__mut.push(`${r.removedNodes.length ? "-" : ""}${r.addedNodes.length ? "+" : ""}`);
    }).observe(main, { childList: true });
    w.__most = { gl: 0, video: 0 };
    const tick = () => {
      // Distinct contexts: a canvas asked twice for its context (React StrictMode's dev remount) is still one scene.
      const live = new Set<WebGLRenderingContext>();
      for (const e of w.__tp.gl) {
        const c = e.ctx.deref();
        const cv = e.canvas.deref();
        if (c && cv?.isConnected && !c.isContextLost()) live.add(c);
      }
      w.__most.gl = Math.max(w.__most.gl, live.size);
      w.__most.video = Math.max(w.__most.video, document.querySelectorAll("video").length);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (const [hash, r] of [
    ["#/trust", "/trust"],
    ["#/institutions", "/institutions"],
    ["#/mandates", "/mandates"],
    ["#/how-it-works", "/how-it-works"],
  ] as const) {
    await go(page, hash);
    await onPage(page, r);
    await expect.poll(() => cleared(page), { timeout: 3000 }).toBe(true);
    await page.waitForTimeout(500);
  }
  const { log, most } = await page.evaluate(() => {
    const w = window as unknown as { __mut: string[]; __most: { gl: number; video: number } };
    return { log: w.__mut, most: w.__most };
  });
  expect(log.indexOf("-"), "a page is removed...").toBeGreaterThanOrEqual(0);
  expect(log.indexOf("+"), "...before the next one is added").toBeGreaterThan(log.indexOf("-"));
  expect(most.gl, "never two WebGL scenes alive at once").toBeLessThanOrEqual(1);
  expect(most.video, "never two videos at once").toBeLessThanOrEqual(1);
});

test("a real click lands while the scan runs, and the latest navigation wins", async ({ page }) => {
  const seen = watch(page, "http://localhost");
  await page.goto("/#/about");
  await onPage(page, "/about");
  // The target's chunk is loaded first (hover prefetches it), so the scan starts at once and runs its full 450 ms.
  const proofLoaded = page.waitForResponse((r) => chunk("Proof").test(r.url()));
  await page.locator('header nav a[href="#/proof"]:visible').first().hover();
  await proofLoaded;
  const link = page.locator('header nav a[href="#/how-it-works"]:visible').first();
  const box = await link.boundingBox();
  if (!box) throw new Error("the link has no box");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.evaluate(() => {
    const w = window as unknown as { __scanAtPress?: boolean };
    document.addEventListener(
      "pointerdown",
      () => {
        w.__scanAtPress = document.documentElement.hasAttribute("data-scan");
      },
      true,
    );
  });
  await go(page, "#/proof");
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-scan"), undefined, { polling: 5 });
  // What is under the pointer is the real link, not <html>: a View Transition would answer <html> here and swallow the click.
  const under = await page.evaluate(
    ([px, py]) =>
      document
        .elementFromPoint(px as number, py as number)
        ?.closest("a")
        ?.getAttribute("href") ?? null,
    [x, y],
  );
  expect(under, "the page under the pointer is the real one").toBe("#/how-it-works");
  // Raw mouse input: no waiting for the page to be ready, as a visitor's click would be.
  await page.mouse.click(x, y);
  expect(
    await page.evaluate(() => (window as unknown as { __scanAtPress?: boolean }).__scanAtPress),
    "the press came while the scan was running",
  ).toBe(true);
  await onPage(page, "/how-it-works");
  await expect.poll(() => cleared(page), { timeout: 3000 }).toBe(true);
  expect(await page.evaluate(() => location.hash)).toBe("#/how-it-works");
  expect(seen.pageErrors).toEqual([]);
});

test("a page keeps its own route while the next page is still loading", async ({ page, request }, info) => {
  test.skip(info.project.name === "static", "the receipt is a live-only page");
  const flow = await realFlowId(request);
  await page.route(chunk("Legal"), async (r) => {
    await new Promise((d) => setTimeout(d, 1500));
    await r.continue();
  });
  const calls: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/flows/")) calls.push(u.pathname);
  });
  await page.goto(`/#/flows/${flow}`);
  await onPage(page, "/flows/:id");
  await expect.poll(() => calls.length, { timeout: 8000 }).toBeGreaterThan(0);
  calls.length = 0;
  await go(page, "#/legal");
  // The address bar is already on /legal, the receipt is still on screen: it must keep asking for its own flow.
  await page.waitForTimeout(1200);
  expect(await route(page)).toBe("/flows/:id");
  expect(
    calls.every((p) => p === `/api/flows/${flow}`),
    `requests while waiting: ${calls.join(", ")}`,
  ).toBe(true);
  await onPage(page, "/legal");
});
