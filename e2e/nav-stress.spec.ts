import { expect, type Page, test } from "@playwright/test";
import {
  accounting,
  alive,
  clickNav,
  installProbe,
  PAGES,
  rafRate,
  realFlowId,
  resolvePath,
  routeOf,
  takeLongTasks,
  takeTransitions,
  watch,
} from "./support/app";

/**
 * Navigation stress (polish plan, item 1). Visits all 21 pages by hash change, by header / menu clicks and by
 * back / forward, several full cycles, with motion ON (scenes mounted, WebGL and video running) because that is
 * what a visitor sees. It fails on: console errors, page errors, failed requests, a crashed tab, a main thread that
 * stops answering, any single task of 500 ms or more, a page that never appears (spinner, blank root, error
 * boundary), and growth of DOM nodes / listeners / WebGL contexts between the last two cycles (a leak).
 * Runs against the project's baseURL: dev, the live build and the static build (playwright.ui.config.ts).
 * NAV_CYCLES (default 3) and NAV_MOTION=off change the shape for quick checks and for the control run.
 */
const CYCLES = Number(process.env.NAV_CYCLES ?? 3);
const QUERY = process.env.NAV_MOTION === "off" ? "?motion=off" : "";
/** Control runs: NAV_PHASES=hash,click,history (default all three). */
const PHASES = (process.env.NAV_PHASES ?? "hash,click,history").split(",");
const STALL_MS = 500;
const SETTLE_MS = 15_000;
/**
 * The page transition's budget (polish plan, item 5), judged on the production builds (the dev server renders slower by design):
 *  - the scan must never stutter: no long task (50 ms or more) may start once it is running;
 *  - before the scan starts the new page is mounted and laid out for the first time, with the old page still on screen:
 *    one task of at most BUILD_BUDGET_MS (a cold first visit of the heaviest pages takes 50 to 110 ms here).
 * A page fails only when every one of its visits broke the budget: a heavy start-up inside the transition does that each
 * time, while a one-off (a garbage collection, a chunk the idle prefetch evaluated at that moment, a cold GPU stack) hits
 * one visit. The worst single values are in the summary line either way.
 */
const BUILD_BUDGET_MS = 150;

type Spot = { route: string; ms: number };
type Run = {
  problems: string[];
  longest: Spot;
  settleMax: Spot;
  /** The longest task before a scan started, and the longest one after (the stutter), over every transition. */
  build: Spot;
  late: Spot;
  transitions: number;
  /** Per page, one entry per visit: the longest task before the scan and the longest one during it. */
  visits: Map<string, { build: number[]; late: number[] }>;
};

const newRun = (): Run => ({
  problems: [],
  longest: { route: "-", ms: 0 },
  settleMax: { route: "-", ms: 0 },
  build: { route: "-", ms: 0 },
  late: { route: "-", ms: 0 },
  transitions: 0,
  visits: new Map(),
});

/** The pages whose every visit broke the transition budget. */
function transitionProblems(run: Run): string[] {
  const out: string[] = [];
  for (const [path, v] of run.visits) {
    if (v.late.length < 2) continue;
    const late = Math.min(...v.late);
    const build = Math.min(...v.build);
    if (late > 0)
      out.push(`${path}: every visit had a ${late} ms or longer task during the scan (${v.late.join(", ")} ms)`);
    if (build > BUILD_BUDGET_MS)
      out.push(
        `${path}: every visit needed a task over ${BUILD_BUDGET_MS} ms to build the page (${v.build.join(", ")} ms)`,
      );
  }
  return out;
}

/**
 * Polls the page with plain booleans/strings only (never an element handle: Playwright keeps handles alive and a held
 * element pins its whole detached tree, which looks exactly like a leak). Returns "ok" or what is still wrong.
 */
async function ready(page: Page, hash: string, route: string, ms = SETTLE_MS): Promise<string> {
  const until = Date.now() + ms;
  let state = "";
  while (Date.now() < until) {
    state = await page.evaluate(
      ([h, r]) => {
        if (location.hash !== h) return `address bar shows ${location.hash}`;
        const main = document.querySelector("main");
        if (!main) return "no <main>: the app is gone";
        // The old page stays on screen until the new one is swapped in: only the page we asked for counts.
        if (main.getAttribute("data-route") !== r) return `still showing ${main.getAttribute("data-route")}`;
        if (document.querySelector("[data-route-error]")) return "error panel showing";
        if (document.querySelector(".tp-scene-wait")) return "spinner still up";
        return main.querySelector("h1") ? "ok" : "no h1 yet";
      },
      [hash, route] as const,
    );
    if (state === "ok" || state === "error panel showing") return state;
    await page.waitForTimeout(100);
  }
  return state;
}

/**
 * Waits until the page for `hash` is really there; records (never throws) what is wrong so the run shows every failure.
 * `whole` also lets the page transition run to its end (it clears itself within 1.2 s at the latest), so its whole scan is
 * measured; without it the next navigation may overtake the scan, which is what a fast visitor does.
 */
async function settle(page: Page, hash: string, label: string, run: Run, whole = false) {
  const t0 = Date.now();
  const route = routeOf(hash);
  const state = await ready(page, hash, route);
  if (state !== "ok") run.problems.push(`${label}: ${state}`);
  if (!(await alive(page))) run.problems.push(`${label}: main thread did not answer for 5 s (frozen)`);
  const ms = Date.now() - t0;
  if (ms > run.settleMax.ms) run.settleMax = { route, ms };
  if (whole) {
    const cleared = await page
      .waitForFunction(
        () => !document.documentElement.hasAttribute("data-scan") && !document.documentElement.hasAttribute("data-nav"),
        undefined,
        { timeout: 3000 },
      )
      .then(
        () => true,
        () => false,
      );
    if (!cleared) run.problems.push(`${label}: the page transition was still running after 3 s`);
    // A scene that waited for the transition starts now: let it finish, so the next transition is measured on its own.
    await page.evaluate(() => new Promise<void>((done) => requestIdleCallback(() => done(), { timeout: 2000 })));
  }
  for (const t of await takeLongTasks(page)) {
    if (t.ms > run.longest.ms) run.longest = { route, ms: t.ms };
    if (t.ms >= STALL_MS) run.problems.push(`${label}: main thread stalled ${t.ms} ms`);
  }
  const swaps = await takeTransitions(page);
  // Only a transition that ran to its end, with nothing else going on, says anything about its own cost.
  for (const tr of whole ? swaps : []) {
    run.transitions++;
    const build = Math.max(0, ...tr.build);
    const late = Math.max(0, ...tr.late);
    if (build > run.build.ms) run.build = { route: tr.path, ms: build };
    if (late > run.late.ms) run.late = { route: tr.path, ms: late };
    const v = run.visits.get(tr.path) ?? { build: [], late: [] };
    v.build.push(build);
    v.late.push(late);
    run.visits.set(tr.path, v);
  }
}

async function cycle(page: Page, flow: string, n: number, run: Run, opts: { hash: boolean; history: boolean }) {
  const pages = PAGES.map((p) => ({ ...p, hash: `#${resolvePath(p.path, flow)}` }));
  if (opts.hash && PHASES.includes("hash")) {
    for (const p of pages) {
      await page.evaluate((h) => {
        window.location.hash = h;
      }, p.hash);
      await settle(page, p.hash, `cycle ${n} hash ${p.path}`, run, true);
    }
  }
  for (const p of PHASES.includes("click") ? pages.filter((x) => x.nav) : []) {
    if ((await page.evaluate(() => location.hash)) === p.hash) continue;
    await clickNav(page, p.path).catch((e) =>
      run.problems.push(`cycle ${n} click ${p.path}: ${String(e.message).split("\n")[0]}`),
    );
    await settle(page, p.hash, `cycle ${n} click ${p.path}`, run);
  }
  if (!opts.history || !PHASES.includes("history")) return;
  for (const dir of ["goBack", "goForward"] as const) {
    for (let i = 0; i < PAGES.length; i++) {
      const before = await page.evaluate(() => location.hash);
      await page[dir]({ waitUntil: "commit" }).catch(() => null);
      await expect
        .poll(() => page.evaluate(() => location.hash), { timeout: 3000 })
        .not.toBe(before)
        .catch(() => {});
      await settle(page, await page.evaluate(() => location.hash), `cycle ${n} ${dir} #${i + 1}`, run);
    }
  }
}

const summary = (run: Run) =>
  `longest task ${run.longest.ms} ms (${run.longest.route}), slowest settle ${run.settleMax.ms} ms (${run.settleMax.route}), ${run.transitions} transitions: scan stutter ${run.late.ms} ms, page build ${run.build.ms} ms (${run.build.route})`;

test("three cycles through all 21 pages: hash, clicks, back and forward", { tag: "@timing" }, async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(600_000);
  const seen = watch(page, baseURL as string);
  await installProbe(page);
  const flow = await realFlowId(request);
  const run = newRun();
  await page.goto(`/${QUERY}#/about`);
  await settle(page, "#/about", "first load", run);
  const counts: Awaited<ReturnType<typeof accounting>>[] = [];
  const rates: number[] = [];
  for (let n = 1; n <= CYCLES; n++) {
    await cycle(page, flow, n, run, { hash: true, history: true });
    await page.evaluate(() => {
      window.location.hash = "#/faq";
    });
    await settle(page, "#/faq", `cycle ${n} rest`, run);
    rates.push(await rafRate(page));
    counts.push(await accounting(page));
  }
  console.log(
    `${CYCLES} cycles | ${summary(run)} | raf/s ${rates.join(" > ")} | nodes ${counts.map((c) => c.nodes).join(" > ")} | listeners ${counts.map((c) => c.listeners).join(" > ")} | webgl live ${counts.map((c) => `${c.attached}+${c.detached}`).join(" > ")}/${counts.at(-1)?.created} created | videos ${counts.map((c) => c.videos).join(" > ")}`,
  );

  // A leak shows as steady growth once every lazy chunk is loaded: compare the last two cycles.
  if (counts.length >= 3) {
    const [a, b] = counts.slice(-2) as [(typeof counts)[number], (typeof counts)[number]];
    if (b.nodes > a.nodes * 1.1 + 500)
      run.problems.push(`DOM nodes grew ${a.nodes} -> ${b.nodes} between the last two cycles`);
    if (b.listeners > a.listeners * 1.1 + 200)
      run.problems.push(`event listeners grew ${a.listeners} -> ${b.listeners} between the last two cycles`);
    if (b.detached > 0) run.problems.push(`${b.detached} WebGL contexts are alive on detached canvases (not disposed)`);
    if (b.unreleased > 0)
      run.problems.push(
        `${b.unreleased} WebGL contexts were still alive on detached canvases before any garbage collection`,
      );
    if (rates.at(-1)! > rates[0]! * 1.5 + 5)
      run.problems.push(`animation frames per second grew ${rates[0]} -> ${rates.at(-1)}`);
  }
  // The transition check must have seen the transitions (a probe that sees none would pass for ever).
  if (PHASES.includes("hash") && run.transitions < (PAGES.length - 1) * CYCLES)
    run.problems.push(`only ${run.transitions} page transitions were measured over ${CYCLES} cycles`);
  // The dev server renders slower by design: its numbers are in the summary line, the budget is judged on the builds.
  if (test.info().project.name !== "dev") run.problems.push(...transitionProblems(run));

  const all = [
    ...run.problems,
    ...seen.pageErrors.map((e) => `page error: ${e}`),
    ...seen.errors.map((e) => `console error: ${e}`),
    ...seen.failed.map((e) => `request: ${e}`),
    ...seen.warnings.map((e) => `warning: ${e}`),
    ...(seen.crashed ? ["the tab crashed"] : []),
  ];
  expect(all.slice(0, 12), `${all.length} problems (first 12)`).toEqual([]);
});

test("redirects and aliases settle without a reload", async ({ page, request, baseURL }) => {
  const seen = watch(page, baseURL as string);
  await installProbe(page);
  const flow = await realFlowId(request);
  const run = newRun();
  await page.goto(`/${QUERY}#/`);
  await expect.poll(() => page.evaluate(() => location.hash)).not.toBe("#/");
  await settle(page, await page.evaluate(() => location.hash), "landing alias", run);
  for (let i = 0; i < 4; i++) {
    for (const target of [
      "#/",
      "#/proof",
      "#/",
      `#/flows/${flow}`,
      "#/no-such-page",
      "#/app#console",
      "#/verify/zzz",
    ]) {
      await page.evaluate((h) => {
        window.location.hash = h;
      }, target);
      if (target === "#/") {
        await expect.poll(() => page.evaluate(() => location.hash)).not.toBe("#/");
        await settle(page, await page.evaluate(() => location.hash), `alias ${i + 1}`, run);
      } else {
        await settle(
          page,
          (await page.evaluate(() => location.hash)).startsWith("#/app") ? "#/app#console" : target,
          `redirect ${i + 1} ${target}`,
          run,
        );
      }
    }
  }
  const all = [...run.problems, ...seen.pageErrors, ...seen.errors, ...seen.failed, ...(seen.crashed ? ["crash"] : [])];
  expect(all.slice(0, 12), `${all.length} problems (first 12)`).toEqual([]);
});

test.describe("phone menu", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("one cycle of menu taps", { tag: "@timing" }, async ({ page, request, baseURL }) => {
    const seen = watch(page, baseURL as string);
    await installProbe(page);
    const flow = await realFlowId(request);
    const run = newRun();
    await page.goto(`/${QUERY}#/about`);
    await settle(page, "#/about", "first load", run);
    await cycle(page, flow, 1, run, { hash: false, history: false });
    const all = [
      ...run.problems,
      ...seen.pageErrors,
      ...seen.errors,
      ...seen.failed,
      ...(seen.crashed ? ["crash"] : []),
    ];
    expect(all.slice(0, 12), `${all.length} problems (first 12)`).toEqual([]);
  });
});

/**
 * The reported freeze. A lazy page chunk that fails (an old tab after a rebuild gets HTML for the missing file; a network
 * drop; a stalled connection) used to unmount the whole app, and only a reload brought it back. Now the shell stays,
 * the page says what happened, other pages keep working and Retry opens the page again without a reload.
 */
const TRUST_CHUNK = /\/Trust[-.\w]*\.(js|tsx)(\?.*)?$/;

test("a chunk that fails to load leaves the app alive; Retry recovers without a reload", async ({ page }) => {
  await installProbe(page);
  const run = newRun();
  await page.goto(`/${QUERY}#/about`);
  await settle(page, "#/about", "first load", run);
  await page.evaluate(() => {
    (window as unknown as { __kept: boolean }).__kept = true; // a reload would lose this
  });
  let broken = true;
  await page.route(TRUST_CHUNK, (r) =>
    broken
      ? r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>stale</title>" })
      : r.continue(),
  );
  const go = (h: string) =>
    page.evaluate((x) => {
      window.location.hash = x;
    }, h);

  await go("#/trust");
  expect(await ready(page, "#/trust", "/trust", 8000), "the error panel appears").toBe("error panel showing");
  await expect(page.locator("header"), "the shell is still there").toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

  await go("#/faq");
  expect(await ready(page, "#/faq", "/faq"), "another page works without a reload").toBe("ok");
  await go("#/trust");
  expect(await ready(page, "#/trust", "/trust", 8000)).toBe("error panel showing");
  broken = false;
  await page.getByRole("button", { name: "Retry" }).click();
  expect(await ready(page, "#/trust", "/trust"), "Retry opens the page").toBe("ok");
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept), "no reload happened").toBe(
    true,
  );
});

test("a chunk that never answers ends in the error panel, not in a spinner for ever", async ({ page }) => {
  await installProbe(page);
  const run = newRun();
  await page.goto(`/${QUERY}#/about`);
  await settle(page, "#/about", "first load", run);
  await page.route(TRUST_CHUNK, () => {
    /* never answered */
  });
  await page.evaluate(() => {
    window.location.hash = "#/trust";
  });
  expect(await ready(page, "#/trust", "/trust", 20_000)).toBe("error panel showing");
  await expect(page.locator("[data-route-error] code")).toContainText(/did not load within/);
});
