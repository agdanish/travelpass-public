import type { APIRequestContext, Page } from "@playwright/test";

/**
 * The 21 pages. `path` is what a visitor types, `route` is the router pattern the shell reports in `main[data-route]`,
 * `nav` = reachable from the header menus (a receipt needs a flow id, the 404 has no link, the landing page is the logo's).
 */
export const PAGES: { path: string; route: string; nav: boolean }[] = [
  ...[
    "/judge",
    "/app",
    "/how-it-works",
    "/proof",
    "/verify",
    "/approvals",
    "/compliance",
    "/agents",
    "/trust",
    "/institutions",
    "/mandates",
    "/audit",
    "/use-cases",
    "/developers",
    "/regulation",
    "/faq",
    "/about",
    "/legal",
  ].map((p) => ({ path: p, route: p, nav: true })),
  { path: "/landing", route: "/landing", nav: false },
  { path: "/videos", route: "/videos", nav: false },
  { path: "/flows/:id", route: "/flows/:id", nav: false },
  { path: "/no-such-page", route: "*", nav: false },
];

/** The router pattern a hash like `#/flows/abc` belongs to. */
export function routeOf(hash: string): string {
  const path = `/${hash.replace(/^#/, "").split(/[?#]/)[0]?.split("/").filter(Boolean).join("/")}`;
  for (const route of [...PAGES.map((p) => p.route), "/verify/:q", "/agents/:id"]) {
    if (route === "*") continue;
    if (new RegExp(`^${route.replace(/:\w+/, "[^/]+")}$`).test(path)) return route;
  }
  return path === "/" ? "(alias)" : "*";
}

/** Flow ids the target answered 404 for (a fresh node does not hold the recorded snapshot's flows): that 404 is expected, not a finding. */
const absent = new Set<string>();

/** A real flow id the target can serve: from the proof snapshot of the node API or the recorded proof.json, else the first flow the node lists. Never typed in. */
export async function realFlowId(request: APIRequestContext): Promise<string> {
  let fromProof: string | undefined;
  for (const url of ["/api/proof", "/proof.json"]) {
    const res = await request.get(url);
    if (!res.ok() || !(res.headers()["content-type"] ?? "").includes("json")) continue;
    fromProof = ((await res.json()) as { payments?: { flowId?: string }[] }).payments?.find((p) => p.flowId)?.flowId;
    if (fromProof) break;
  }
  const flows = await request.get("/api/flows");
  const isNode = flows.ok() && (flows.headers()["content-type"] ?? "").includes("json");
  if (isNode) {
    const listed = ((await flows.json()) as { id?: string }[]).flatMap((f) => (f.id ? [f.id] : []));
    if (fromProof && listed.includes(fromProof)) return fromProof;
    if (listed[0]) return listed[0];
  }
  if (!fromProof) throw new Error("neither the proof snapshot nor the flow list has a flow id");
  if (isNode) absent.add(fromProof);
  return fromProof;
}

export const resolvePath = (path: string, flowId: string) => path.replace(":id", flowId);

export type ProofSnapshot = {
  generatedAt: string;
  mode: string;
  merchantName: string;
  contracts: {
    chainId: number;
    registry: { address: string; url: string | null };
    ledger: { address: string; url: string | null };
    deployBlock: number;
    gitCommit: string;
  };
  counters: Record<string, number>;
  payments: {
    flowId: string;
    scenario: string;
    status?: string;
    attributionVerified?: boolean | null;
    txHash?: string | null;
    chainId?: number;
    network?: string;
    hspFlowId?: string;
    paymentRequestId?: string;
    paymentUrl?: string;
    usd?: string;
    report: string;
  }[];
};

/** The proof snapshot of the target (the node's /api/proof, or the recorded proof.json): what every claim on the site is checked against. */
export async function loadProof(request: APIRequestContext): Promise<ProofSnapshot> {
  for (const url of ["/api/proof", "/proof.json"]) {
    const res = await request.get(url);
    if (res.ok() && (res.headers()["content-type"] ?? "").includes("json")) return (await res.json()) as ProofSnapshot;
  }
  throw new Error("no proof snapshot (neither /api/proof nor /proof.json answered with JSON)");
}

type Probe = {
  long: { at: number; ms: number }[];
  /** The same long tasks, kept apart so the transition check and the stall check never take each other's entries. */
  stalls: { at: number; ms: number }[];
  /** The tp-swap-start / tp-swap-end marks the shell sets around a page transition. */
  swaps: { name: string; at: number; path: string; mode: string }[];
  /** The tp-theme-start / tp-theme-end marks around a theme switch (mode: vt, fade or instant). */
  themes: { name: string; at: number; mode: string }[];
  drain: () => void;
  gl: { canvas: WeakRef<HTMLCanvasElement>; ctx: WeakRef<WebGLRenderingContext> }[];
  raf: number;
};

/** Long tasks, page transitions, WebGL contexts and animation-frame callbacks, collected inside the page from the first byte on. */
export function installProbe(page: Page) {
  return page.addInitScript(() => {
    const w = window as unknown as { __tp: Probe };
    w.__tp = { long: [], stalls: [], swaps: [], themes: [], drain: () => {}, gl: [], raf: 0 };
    const onLong = (entries: PerformanceEntryList) => {
      for (const e of entries) {
        const t = { at: Math.round(e.startTime), ms: Math.round(e.duration) };
        w.__tp.long.push(t);
        w.__tp.stalls.push({ ...t });
      }
    };
    const onMark = (entries: PerformanceEntryList) => {
      for (const e of entries) {
        const d = (e as PerformanceMark).detail as { path?: string; mode?: string } | null;
        if (e.name === "tp-swap-start" || e.name === "tp-swap-ready" || e.name === "tp-swap-end")
          w.__tp.swaps.push({ name: e.name, at: e.startTime, path: d?.path ?? "", mode: d?.mode ?? "" });
        if (e.name === "tp-theme-start" || e.name === "tp-theme-end")
          w.__tp.themes.push({ name: e.name, at: e.startTime, mode: d?.mode ?? "" });
      }
    };
    const watchers: { o: PerformanceObserver; on: (entries: PerformanceEntryList) => void }[] = [];
    for (const [type, on] of [
      ["longtask", onLong],
      ["mark", onMark],
    ] as const) {
      try {
        const o = new PerformanceObserver((list) => on(list.getEntries()));
        o.observe({ type, buffered: true });
        watchers.push({ o, on });
      } catch {
        /* this entry type is not reported by this browser */
      }
    }
    // Observer entries arrive a little after the task: the helpers pull what is pending before they read.
    w.__tp.drain = () => {
      for (const { o, on } of watchers) on(o.takeRecords());
    };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
      const ctx = (getContext as any).apply(this, args);
      if (ctx && /webgl/.test(String(args[0]))) w.__tp.gl.push({ canvas: new WeakRef(this), ctx: new WeakRef(ctx) });
      return ctx;
    } as typeof getContext;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        w.__tp.raf++;
        cb(t);
      });
  });
}

/** Takes (and clears) the long tasks seen since the last call. */
export const takeLongTasks = (page: Page) =>
  page.evaluate(() => {
    const p = (window as unknown as { __tp: Probe }).__tp;
    p.drain();
    return p.long.splice(0);
  });

export type ThemeSwitch = { mode: string; ms: number };

/** The theme switches that finished since the last call (the app marks tp-theme-start and tp-theme-end around each). */
export const takeThemeSwitches = (page: Page) =>
  page.evaluate((): ThemeSwitch[] => {
    const p = (window as unknown as { __tp: Probe }).__tp;
    p.drain();
    const out: ThemeSwitch[] = [];
    let open: Probe["themes"][number] | null = null;
    for (const m of p.themes) {
      if (m.name === "tp-theme-start") open = m;
      else if (open) {
        out.push({ mode: open.mode, ms: Math.round(m.at - open.at) });
        open = null;
      }
    }
    p.themes = open ? [open] : [];
    return out;
  });

export type Transition = {
  path: string;
  mode: string;
  /** Start to end of the transition, in ms (it includes building the new page). */
  ms: number;
  /** From the new page being in place to the end: the length of the scan or fade itself. */
  scan: number;
  /** Long tasks (ms each) before the scan was ready to run: the new page is being built, the old one is still on screen. */
  build: number[];
  /** Long tasks (ms each) that started once the scan was running: a visible stutter. */
  late: number[];
};

/**
 * The page transitions that finished since the last call. The shell marks tp-swap-start, tp-swap-ready (the new page is in
 * place and the scan is about to animate) and tp-swap-end; the long tasks (50 ms or more) are split at the ready mark.
 */
export const takeTransitions = (page: Page) =>
  page.evaluate((): Transition[] => {
    const p = (window as unknown as { __tp: Probe }).__tp;
    p.drain();
    const done: { path: string; mode: string; start: number; ready: number; end: number }[] = [];
    let open: { path: string; mode: string; start: number; ready: number } | null = null;
    let openMarks: Probe["swaps"] = [];
    for (const s of p.swaps) {
      if (s.name === "tp-swap-start") {
        open = { path: s.path, mode: s.mode, start: s.at, ready: -1 };
        openMarks = [s];
      } else if (open && s.name === "tp-swap-ready") {
        open.ready = s.at;
        openMarks.push(s);
      } else if (open && s.name === "tp-swap-end") {
        done.push({ ...open, end: s.at });
        open = null;
        openMarks = [];
      }
    }
    // A transition still running keeps its marks for the next call.
    p.swaps = open ? openMarks : [];
    const closedAt = done.reduce((m, d) => Math.max(m, d.end), 0);
    const out = done.map((d) => {
      // A transition that never put its page in place (a newer navigation overtook it) has no ready mark: all of it is build.
      const ready = d.ready < 0 ? d.end : d.ready;
      return {
        path: d.path,
        mode: d.mode,
        ms: Math.round(d.end - d.start),
        scan: Math.round(d.end - ready),
        build: p.stalls.filter((t) => t.at < ready && t.at + t.ms > d.start).map((t) => t.ms),
        late: p.stalls.filter((t) => t.at >= ready && t.at < d.end).map((t) => t.ms),
      };
    });
    p.stalls = p.stalls.filter((t) => t.at + t.ms > closedAt);
    return out;
  });

/** DOM size, listeners and WebGL contexts after a forced garbage collection: what a leak would leave behind. */
export async function accounting(page: Page) {
  const countGl = () =>
    page.evaluate(() => {
      const p = (window as unknown as { __tp: Probe }).__tp;
      let attached = 0;
      let detached = 0;
      for (const e of p.gl) {
        const c = e.ctx.deref();
        const cv = e.canvas.deref();
        if (!c || !cv || c.isContextLost()) continue;
        if (cv.isConnected) attached++;
        else detached++;
      }
      return { attached, detached, created: p.gl.length };
    });
  // Before the forced GC: a detached canvas whose context is still alive was not released by the app itself.
  const unreleased = (await countGl()).detached;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("HeapProfiler.collectGarbage");
  const dom = (await cdp.send("Memory.getDOMCounters")) as { nodes: number; jsEventListeners: number };
  await cdp.detach();
  const gl = await countGl();
  const videos = await page.locator("video").count();
  return { nodes: dom.nodes, listeners: dom.jsEventListeners, videos, unreleased, ...gl };
}

/** Animation-frame callbacks per second over `ms` (a scene that was never stopped keeps this number up). */
export async function rafRate(page: Page, ms = 1500) {
  const read = () => page.evaluate(() => (window as unknown as { __tp: Probe }).__tp.raf);
  const a = await read();
  await page.waitForTimeout(ms);
  return Math.round(((await read()) - a) / (ms / 1000));
}

export type Seen = { errors: string[]; warnings: string[]; failed: string[]; pageErrors: string[]; crashed: boolean };

/** Console errors, page errors, failed requests and the WebGL / memory warnings, for the whole test. */
export function watch(page: Page, origin: string): Seen {
  const s: Seen = { errors: [], warnings: [], failed: [], pageErrors: [], crashed: false };
  page.on("console", (m) => {
    const text = m.text().slice(0, 220);
    // The browser's own line for the expected 404 above carries no URL.
    if (m.type() === "error" && absent.size && /status of 404/.test(text)) return;
    if (m.type() === "error") s.errors.push(text);
    else if (
      m.type() === "warning" &&
      /too many active webgl|context lost|out of memory|memory leak|unique "key"/i.test(text)
    )
      s.warnings.push(text);
  });
  page.on("pageerror", (e) => s.pageErrors.push(String(e.message).slice(0, 220)));
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (!/ERR_ABORTED/.test(why)) s.failed.push(`${r.method()} ${r.url()} ${why}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && r.url().startsWith(origin) && ![...absent].some((id) => r.url().includes(id)))
      s.failed.push(`${r.status()} ${r.url()}`);
  });
  page.on("crash", () => {
    s.crashed = true;
  });
  return s;
}

/** The page answers: an animation frame fires within `ms` (a frozen main thread never gets there). */
export async function alive(page: Page, ms = 5000) {
  const ok = await Promise.race([
    page.evaluate(() => new Promise<boolean>((res) => requestAnimationFrame(() => res(true)))),
    new Promise<boolean>((res) => setTimeout(() => res(false), ms)),
  ]);
  return ok;
}

/** Opens a page the way a visitor does: a direct header link, the "More" menu, or the full-screen phone menu. */
export async function clickNav(page: Page, path: string) {
  const burger = page.locator('header button[aria-controls="tp-mobile-menu"]:visible');
  if (await burger.count()) {
    await burger.click();
    await page.locator(`#tp-mobile-menu a[href="#${path}"]`).click();
    return;
  }
  const direct = page.locator(`header nav a[href="#${path}"]:visible`);
  if (await direct.count()) {
    await direct.first().click();
    return;
  }
  await page.locator("header [data-nav-more]:visible").click();
  await page.locator(`#tp-more-panel a[href="#${path}"]`).click();
}
