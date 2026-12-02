import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { EXPLORERS } from "../apps/web/src/explorer";
import { loadProof, PAGES, type ProofSnapshot, routeOf } from "./support/app";

/**
 * Links and citations (polish plan, item 7), on the static build (the GitHub Pages site, with the committed proof snapshot).
 * It opens every page, collects every link (the header, the "More" panel, the phone menu, the footer, the content), and then:
 *  - an internal link (`#/route`, `#/route#anchor`) must land on the page it names, never on the 404, and its anchor must exist;
 *  - an in-page anchor (`#id`) must have its element, a file a link names must be served;
 *  - an external link must open safely (rel noopener noreferrer), and an explorer link must use a pinned explorer host;
 *  - each external URL is asked once with HEAD (no retries) and its status recorded: `LINK_AUDIT=write` rewrites
 *    docs/design/link-audit.md from that run. A dead link (404, 410) fails the test; a site that is only unreachable from
 *    here, or that refuses HEAD or bots, is recorded, not failed.
 */
type Found = { href: string; text: string; rel: string; target: string; page: string; where: string };

const AUDIT = "docs/design/link-audit.md";
/**
 * Links that are dead for a reason no code change fixes. The reason is checked on every run: an entry whose link answers again
 * fails the spec ("remove it"), so the list cannot rot, and the audit file prints the reason next to the status.
 */
const KNOWN_DEAD: Record<string, string> = {
  "https://dorahacks.io/build/51746":
    "the BUIDL is under review and not public yet (other BUIDLs, such as /build/50874, answer 200): the owner has to publish it before the judges look",
};
const found: Found[] = [];
let proof: ProofSnapshot;

const collect = (page: Page, route: string, where: string) =>
  page.evaluate(
    ([r, w]) =>
      [...document.querySelectorAll("a[href]")].map((a) => ({
        href: a.getAttribute("href") ?? "",
        text: (a.getAttribute("aria-label") || a.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70),
        rel: a.getAttribute("rel") ?? "",
        target: a.getAttribute("target") ?? "",
        page: r as string,
        where: w as string,
      })),
    [route, where] as const,
  );

/** Opens `hash` in the running app and waits until the page it names is on screen (or gives up and says what is there). */
async function open(page: Page, hash: string): Promise<string> {
  const expected = routeOf(hash);
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  let landed = "";
  for (let i = 0; i < 60; i++) {
    landed = await page.evaluate(() => document.querySelector("main")?.getAttribute("data-route") ?? "");
    const headline = await page.evaluate(() => Boolean(document.querySelector("main h1")));
    if (landed === expected && headline) return landed;
    // The 404 page is the answer for a route that is not served here: give it its time, then report it.
    if (landed === "*" && headline && i > 12) return landed;
    await page.waitForTimeout(100);
  }
  return landed;
}

const hostOf = (href: string) => {
  try {
    return new URL(href).host;
  } catch {
    return "";
  }
};
const isExternal = (href: string, origin: string) => /^https?:\/\//i.test(href) && hostOf(href) !== hostOf(origin);
const unique = <T>(xs: T[]) => [...new Set(xs)];
const pagesOf = (href: string) => unique(found.filter((l) => l.href === href).map((l) => l.page)).join(", ");

test.beforeAll(async ({ browser, request }, info) => {
  if (info.project.name !== "static") return;
  test.setTimeout(300_000);
  const baseURL = info.project.use.baseURL as string;
  proof = await loadProof(request);
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } });
  const final = proof.payments.find((p) => p.txHash && /^payment-(safe|finalized)$/.test(p.status ?? ""));
  const routes = [
    ...PAGES.filter((p) => p.path !== "/flows/:id").map((p) => p.path),
    ...(final ? [`/verify/${final.flowId}`, `/verify/${final.txHash}`] : []),
  ];
  await page.goto("/#/about");
  for (const path of routes) {
    await open(page, `#${path}`);
    await page.waitForTimeout(700);
    found.push(...(await collect(page, path, "page")));
  }
  // The menus belong to every page: the "More" panel on a wide screen, the full-screen menu on a phone.
  await open(page, "#/about");
  const more = page.locator("header [data-nav-more]:visible");
  if (await more.count()) {
    await more.click();
    found.push(...(await collect(page, "(header)", "more panel")));
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('header button[aria-controls="tp-mobile-menu"]:visible').click();
  found.push(...(await collect(page, "(header)", "phone menu")));
  await page.close();
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructuring pattern as the first argument
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "static", "the crawl is of the static build");
});

test("every internal link lands on the page it names, never on the 404", async ({ page }) => {
  test.setTimeout(300_000);
  const internal = unique(found.map((l) => l.href).filter((h) => h.startsWith("#/")));
  expect(internal.length, "the crawl found internal links").toBeGreaterThan(20);
  await page.goto("/#/about");
  const bad: string[] = [];
  for (const href of internal) {
    const landed = await open(page, href);
    const expected = routeOf(href);
    if (landed !== expected) {
      bad.push(
        `${href}: lands on ${landed || "nothing"}${landed === "*" ? " (the 404)" : ""}, expected ${expected} (link on ${pagesOf(href)})`,
      );
      continue;
    }
    const anchor = href.split("#").slice(2).join("#");
    if (anchor && !(await page.evaluate((id) => Boolean(document.getElementById(id)), anchor)))
      bad.push(`${href}: the page has no element #${anchor} (link on ${pagesOf(href)})`);
  }
  expect(bad, `${bad.length} internal links do not land`).toEqual([]);
});

test("every in-page anchor has its element", async ({ page }) => {
  const anchors = found.filter((l) => /^#[^/]/.test(l.href) && l.href.length > 1);
  const byPage = new Map<string, string[]>();
  for (const a of anchors)
    if (a.page.startsWith("/")) byPage.set(a.page, unique([...(byPage.get(a.page) ?? []), a.href.slice(1)]));
  await page.goto("/#/about");
  const bad: string[] = [];
  for (const [route, ids] of byPage) {
    await open(page, `#${route}`);
    await page.waitForTimeout(500);
    for (const id of ids)
      if (!(await page.evaluate((x) => Boolean(document.getElementById(x)), id)))
        bad.push(`${route}: href="#${id}" has no element`);
  }
  expect(bad).toEqual([]);
});

test("the files and assets that links name are served", async ({ page, request, baseURL }) => {
  const files = unique(
    found
      .map((l) => l.href)
      .filter((h) => !h.startsWith("#") && !/^[a-z][a-z0-9+.-]*:/i.test(h) && !h.startsWith("//")),
  );
  await page.goto("/#/about");
  const bad: string[] = [];
  for (const f of files) {
    const url = new URL(f, `${baseURL}/`).toString();
    const res = await request.head(url, { failOnStatusCode: false });
    const type = res.headers()["content-type"] ?? "";
    // A missing file must not be answered with the app's own page.
    if (res.status() !== 200 || (!/\.html?$/.test(new URL(url).pathname) && type.includes("text/html")))
      bad.push(`${f}: ${res.status()} ${type} (link on ${pagesOf(f)})`);
  }
  expect(bad).toEqual([]);
});

test("external links open safely and say where they go", async ({ baseURL }) => {
  const external = found.filter((l) => isExternal(l.href, baseURL as string));
  expect(external.length, "the crawl found external links").toBeGreaterThan(3);
  const bad = external
    .filter((l) => !/\bnoopener\b/.test(l.rel) || !/\bnoreferrer\b/.test(l.rel))
    .map((l) => `${l.href} on ${l.page} ("${l.text}"): rel="${l.rel}"`);
  expect(unique(bad), "every external link has rel=noopener noreferrer").toEqual([]);
});

test("the explorer table in the web app is the one pinned in packages/config", () => {
  const config = readFileSync("packages/config/src/chains.ts", "utf8");
  const ids = new Map(
    [...config.matchAll(/export const (\w+)\s*=\s*(\d+)/g)].map((m) => [m[1] as string, Number(m[2])]),
  );
  const pinned: Record<number, string> = {};
  for (const m of config.matchAll(/(?:\[(\w+)\]|(\d+)):\s*\{[^}]*?explorer:\s*"([^"]+)"/g)) {
    const id = m[1] ? ids.get(m[1]) : Number(m[2]);
    if (id !== undefined) pinned[id] = m[3] as string;
  }
  expect(Object.keys(pinned).length, "the config pins explorers").toBeGreaterThanOrEqual(5);
  expect(EXPLORERS, "apps/web/src/explorer.ts must mirror packages/config/src/chains.ts").toEqual(pinned);
});

test("explorer links use the pinned explorer hosts", async ({ baseURL }) => {
  const pinned = new Set(Object.values(EXPLORERS).map(hostOf));
  const links = unique(found.map((l) => l.href).filter((h) => isExternal(h, baseURL as string)));
  const explorers = links.filter((h) => /explorer|scan|blockscout/i.test(hostOf(h)));
  const bad = explorers.filter((h) => !pinned.has(hostOf(h)));
  expect(bad, `explorer links on a host that is not pinned in packages/config (${[...pinned].join(", ")})`).toEqual([]);
  expect(
    links.filter((h) => /example\.invalid|localhost|127\.0\.0\.1/.test(h)),
    "no placeholder or local link",
  ).toEqual([]);
  const hosts = new Set(explorers.map(hostOf));
  expect(hosts, "the contracts link to the HSK testnet explorer").toContain("testnet-explorer.hskchain.net");
  expect(hosts, "the settlement transactions link to the Sepolia explorer").toContain("sepolia.etherscan.io");
  // Every payment of the snapshot has its transaction link, on the explorer of its own chain.
  const txLinks = new Set(explorers.filter((h) => /\/tx\//.test(h)));
  for (const p of proof.payments) {
    const want = p.txHash ? `${EXPLORERS[p.chainId ?? 0]}/tx/${p.txHash}` : "";
    expect(txLinks.has(want), `the transaction of flow ${p.flowId} links to ${want}`).toBe(true);
  }
});

test("each external link is asked once, and none is dead", async ({ request, baseURL }) => {
  test.setTimeout(240_000);
  const urls = unique(
    found.filter((l) => isExternal(l.href, baseURL as string)).map((l) => l.href.split("#")[0] as string),
  );
  const results = new Map<string, { status: number; note: string }>();
  // Certificates are not validated: this asks whether a URL answers, and a machine behind a TLS-inspecting proxy cannot
  // validate the chain. The user agent is the usual browser-compatible one of link checkers: some sites answer 405 to a bare client.
  const agent = { "User-Agent": "Mozilla/5.0 (compatible; TravelPassLinkCheck/1.0)" };
  const ask = { timeout: 20_000, maxRedirects: 5, failOnStatusCode: false, ignoreHTTPSErrors: true, headers: agent };
  const verdict = (s: number) =>
    s < 400
      ? "reachable"
      : s === 403 || s === 429 || s === 999
        ? "reachable (refuses bots)"
        : s === 404 || s === 410
          ? "DEAD"
          : "error";
  for (let i = 0; i < urls.length; i += 6) {
    await Promise.all(
      urls.slice(i, i + 6).map(async (url) => {
        try {
          // One HEAD each, no retries. A server that refuses HEAD (405, 501) says nothing about the page, so it is asked once
          // with GET (the first byte only): a 405 is not evidence that a page exists.
          const head = (await request.head(url, ask)).status();
          if (head !== 405 && head !== 501) return void results.set(url, { status: head, note: verdict(head) });
          const get = (await request.get(url, { ...ask, headers: { ...agent, Range: "bytes=0-0" } })).status();
          results.set(url, { status: get, note: `${verdict(get)} (HEAD refused with ${head}, asked once with GET)` });
        } catch (e) {
          results.set(url, {
            status: 0,
            note: `not reachable from here (${String((e as Error).message)
              .split("\n")[0]
              ?.slice(0, 60)})`,
          });
        }
      }),
    );
  }
  const dead: string[] = [];
  const stale: string[] = [];
  for (const [url, r] of results) {
    const known = KNOWN_DEAD[url];
    if (r.note.startsWith("DEAD") && known) r.note = `${r.note}; known: ${known}`;
    else if (r.note.startsWith("DEAD")) dead.push(`${url} -> ${r.status} (on ${pagesOf(url)})`);
    else if (known) stale.push(`${url} answers ${r.status} now: remove it from KNOWN_DEAD`);
  }
  if (process.env.LINK_AUDIT === "write") writeFileSync(AUDIT, auditText(urls, results));
  expect(dead, "dead external links").toEqual([]);
  expect(stale, "known-dead links that are alive again").toEqual([]);
});

function auditText(urls: string[], results: Map<string, { status: number; note: string }>) {
  const internal = unique(found.map((l) => l.href).filter((h) => h.startsWith("#/"))).length;
  const pages = unique(found.filter((l) => l.where === "page").map((l) => l.page)).length;
  const rows = urls.sort().map((u) => {
    const r = results.get(u) ?? { status: 0, note: "not checked" };
    const pagesFor = unique(found.filter((l) => l.href.split("#")[0] === u).map((l) => l.page));
    const where = pagesFor.length > 5 ? `every page (${pagesFor.length}): header, footer` : pagesFor.join(", ");
    return `| ${u} | ${r.status || "-"} | ${r.note} | ${where} |`;
  });
  return [
    "# Link audit",
    "",
    `Written by \`LINK_AUDIT=write pnpm exec playwright test -c playwright.ui.config.ts --project=static links\` on ${new Date().toISOString().slice(0, 10)}.`,
    `The crawl opened ${pages} pages of the static build (plus the "More" panel and the phone menu) and found ${found.length} links: ${internal} internal routes (each lands on its own page, none on the 404, every anchor exists), in-page anchors, files, and ${urls.length} external URLs.`,
    "",
    'Each external URL is asked once with HEAD (no retries, no second method, certificates not validated: it is a liveness check). A dead link (404, 410) fails the spec; a site that refuses HEAD or bots, or that cannot be reached from the machine that ran the audit, is recorded as such. Every external link carries `rel="noopener noreferrer"`; explorer links use only the hosts pinned in `packages/config/src/chains.ts`.',
    "",
    "| URL | Status | Result | Linked from |",
    "|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}
