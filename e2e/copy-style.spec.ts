import { expect, type Page, test } from "@playwright/test";
import { PAGES, realFlowId, resolvePath, routeOf } from "./support/app";
import { isLabel, titleCase } from "./support/titlecase";

/**
 * Copy style (docs/design/COPY_STYLE.md). The English labels of every route follow the house capitalization: Title Case for
 * headings, buttons, button-like links, tabs, table headers, key-value terms and KPI captions; sentences, questions and
 * anything long stay in sentence case (`isLabel` decides which is which, `titleCase` is the rule). Korean has no case and is
 * not checked. Text that the CSS already sets in capitals is skipped: only its source case would differ, never what is seen.
 * Runs on every project's baseURL, English and the dark theme.
 */

/** Shown as written on purpose: protocol message kinds and field-state slugs are code-like tokens, "(fictional)" is the honesty label. */
const EXEMPT = [/^(request|response|confirm|accepted)$/, /-unavailable$/, /\(fictional\)$/];

type Found = { group: string; text: string };

const collect = (page: Page) =>
  page.evaluate((): Found[] => {
    const clean = (s: string) => s.replace(/\s+/g, " ").trim();
    // innerText on purpose: it follows what is rendered (a line break between blocks, no hidden text), textContent does not.
    // biome-ignore lint/performance/useDomNodeTextContent: see the line above
    const shown = (el: HTMLElement) => el.innerText;
    const out: Found[] = [];
    // A link inside a sentence is part of that sentence ("Read the Disclaimer and the Privacy notice."), not a label.
    const inline = (el: HTMLElement) => {
      const parent = el.parentElement;
      if (!parent || el.tagName !== "A") return false;
      let rest = clean(shown(parent));
      for (const a of parent.querySelectorAll("a")) rest = rest.replace(clean(shown(a)), "");
      return rest.split(" ").filter((w) => /[A-Za-z]{2,}/.test(w)).length >= 3;
    };
    const add = (group: string, els: Element[], oneLine: boolean) => {
      for (const el of els) {
        if (!(el instanceof HTMLElement) || el.closest("code,pre,kbd,samp,canvas,[aria-hidden='true']")) continue;
        const tt = getComputedStyle(el).textTransform;
        if (tt === "uppercase" || tt === "capitalize" || tt === "lowercase") continue;
        const raw = shown(el);
        // A card link made of a title and a description has a line break: its title is checked as the heading it contains.
        if (oneLine && (/\n/.test(raw.trim()) || inline(el))) continue;
        const text = clean(raw);
        if (text) out.push({ group, text });
      }
    };
    const all = (sel: string) => [...document.querySelectorAll(sel)];
    add("heading", all("h1,h2,h3,h4"), false);
    add("button", all("button, [role=button]"), true);
    add("link", all("a[href]"), true);
    add("tab", all("[role=tab]"), true);
    add("th", all("th"), true);
    add("summary", all("summary"), true);
    add("dt", all("dt"), true);
    add("kpi", all(".tp-kpi > *"), true);
    return out;
  });

async function show(page: Page, path: string, flow: string) {
  const hash = `#${resolvePath(path, flow)}`;
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  await expect
    .poll(() => page.evaluate(() => document.querySelector("main")?.getAttribute("data-route")), { timeout: 20_000 })
    .toBe(routeOf(hash));
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.waitForTimeout(600);
}

test("English labels on every route are in house style (docs/design/COPY_STYLE.md)", async ({ page, request }) => {
  test.setTimeout(300_000);
  const flow = await realFlowId(request);
  await page.addInitScript(() => {
    localStorage.setItem("travelpass.lang", "en");
    localStorage.setItem("travelpass.theme", "dark");
  });
  await page.goto("/?motion=off#/about");
  await expect(page.locator("main h1").first()).toBeVisible();

  const wrong = new Map<string, string>();
  let checked = 0;
  for (const p of PAGES) {
    await show(page, p.path, flow);
    // The "More" menu holds links that the bar itself does not show.
    const more = page.locator("header [data-nav-more]:visible");
    if (await more.count()) await more.click();
    for (const { group, text } of await collect(page)) {
      if (!isLabel(text) || EXEMPT.some((re) => re.test(text))) continue;
      checked++;
      const want = titleCase(text);
      if (want !== text) wrong.set(`${group}: ${text}`, `${want}   (${p.path})`);
    }
    if (await more.count()) await page.keyboard.press("Escape");
  }
  expect(checked, "the crawl found labels to check").toBeGreaterThan(200);
  expect(
    [...wrong].map(([from, to]) => `${from}  =>  ${to}`),
    "labels not in Title Case (or sentences wrongly treated as labels: lengthen or punctuate them)",
  ).toEqual([]);
});
