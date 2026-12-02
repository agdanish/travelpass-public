import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { PAGES, realFlowId, resolvePath, routeOf } from "./support/app";

/**
 * Accessibility (polish plan, item 8). Every route, in English and Korean, in the dark and the light theme, scanned with axe
 * (WCAG 2.0 to 2.2 A and AA plus its best-practice rules); a serious or critical finding fails the test, lesser ones are listed
 * in the output. The checks axe cannot make (one h1, landmarks, decorative video, touch targets, reflow at 320 px, the keyboard)
 * follow below. Runs on the static build and the live build; `?motion=off` shows the scenes' still compositions.
 */
const LANGS = ["en", "ko"] as const;
const THEMES = ["dark", "light"] as const;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Opens `path` and waits until that page (and not the one before it) is on screen and has settled. */
async function show(page: Page, path: string, flow: string) {
  const hash = `#${resolvePath(path, flow)}`;
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  const want = routeOf(hash);
  await expect
    .poll(() => page.evaluate(() => document.querySelector("main")?.getAttribute("data-route")), { timeout: 20_000 })
    .toBe(want);
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.waitForTimeout(500);
}

async function start(page: Page, lang: string, theme: string) {
  await page.addInitScript(
    ([l, t]) => {
      localStorage.setItem("travelpass.lang", l as string);
      localStorage.setItem("travelpass.theme", t as string);
    },
    [lang, theme],
  );
  await page.goto("/?motion=off#/about");
  await expect(page.locator("main h1").first()).toBeVisible();
}

for (const lang of LANGS) {
  for (const theme of THEMES) {
    test(`axe: every route, ${lang}, ${theme}`, async ({ page, request }) => {
      test.setTimeout(900_000);
      const flow = await realFlowId(request);
      await start(page, lang, theme);
      const serious: string[] = [];
      const lesser = new Map<string, number>();
      for (const p of PAGES) {
        await show(page, p.path, flow);
        const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        for (const v of result.violations) {
          const where = `${p.path} [${lang}/${theme}] ${v.id} (${v.impact}): ${v.help}`;
          if (v.impact === "serious" || v.impact === "critical") {
            const nodes = v.nodes
              .slice(0, 3)
              .map((n) => n.target.join(" "))
              .join(" | ");
            serious.push(`${where} - ${v.nodes.length} node(s): ${nodes}`);
          } else lesser.set(`${v.id} (${v.impact})`, (lesser.get(`${v.id} (${v.impact})`) ?? 0) + 1);
        }
      }
      if (lesser.size)
        console.log(
          `not failing (moderate or minor) in ${lang}/${theme}: ${[...lesser].map(([k, n]) => `${k} x${n}`).join(", ")}`,
        );
      expect(serious, `${serious.length} serious or critical findings`).toEqual([]);
    });
  }
}

type Found = { kind: string; label: string; w: number; h: number };
type Hit = Found & { route: string };

declare global {
  interface Window {
    __a11y: { describe: (el: Element) => { kind: string; label: string } };
  }
}

/** A short, stable name for an element in a report: tag plus id or first classes, and the start of its label. */
async function installNames(page: Page) {
  await page.addInitScript(() => {
    window.__a11y = {
      describe(el) {
        const h = el as HTMLElement;
        const cls =
          typeof h.className === "string" ? h.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
        const label = (h.getAttribute("aria-label") || h.textContent || "").replace(/\s+/g, " ").trim().slice(0, 30);
        return { kind: `${el.tagName.toLowerCase()}${h.id ? `#${h.id}` : cls ? `.${cls}` : ""}`, label };
      },
    };
  });
}

/** Groups findings by kind and size, most frequent first, so a report stays short (A11Y_LIMIT=80 lists more). */
function group(hits: Hit[], limit = Number(process.env.A11Y_LIMIT ?? 16)): string[] {
  const by = new Map<string, { n: number; routes: Set<string>; sample: string }>();
  for (const x of hits) {
    const key = `${x.kind} ${x.w}x${x.h}`;
    const g = by.get(key) ?? { n: 0, routes: new Set<string>(), sample: x.label };
    g.n++;
    g.routes.add(x.route);
    by.set(key, g);
  }
  return [...by]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, limit)
    .map(([k, g]) => `${k} x${g.n} on ${[...g.routes].slice(0, 4).join(",")} e.g. "${g.sample}"`);
}

test.describe("structure", () => {
  for (const lang of LANGS) {
    test(`every route has one h1, one banner, main and contentinfo, a title, quiet decorative video, ${lang}`, async ({
      page,
      request,
    }) => {
      test.setTimeout(600_000);
      const flow = await realFlowId(request);
      await start(page, lang, "dark");
      const problems: string[] = [];
      const titles = new Map<string, string>();
      for (const p of PAGES) {
        await show(page, p.path, flow);
        const count = (role: "banner" | "main" | "contentinfo") => page.getByRole(role).count();
        const h1 = await page.getByRole("heading", { level: 1 }).count();
        const [banner, main, foot] = [await count("banner"), await count("main"), await count("contentinfo")];
        const nav = await page.evaluate(() => ({
          title: document.title,
          lang: document.documentElement.lang,
          skip: !!document.querySelector("body button.sr-only, body a.sr-only"),
          videos: [...document.querySelectorAll("video")].flatMap((v) => {
            const why: string[] = [];
            if (!v.closest('[aria-hidden="true"]')) why.push("not aria-hidden");
            if (v.hasAttribute("controls")) why.push("has controls");
            if (getComputedStyle(v).pointerEvents !== "none") why.push("takes pointer events");
            if (v.tabIndex >= 0) why.push("focusable");
            return why.length ? [`${v.getAttribute("src") ?? "video"}: ${why.join(", ")}`] : [];
          }),
        }));
        const at = `${p.path} [${lang}]`;
        if (h1 !== 1) problems.push(`${at}: ${h1} level-1 headings`);
        if (banner !== 1) problems.push(`${at}: ${banner} banner landmarks`);
        if (main !== 1) problems.push(`${at}: ${main} main landmarks`);
        if (foot !== 1) problems.push(`${at}: ${foot} contentinfo landmarks`);
        if (!nav.skip) problems.push(`${at}: no skip link`);
        if (nav.lang !== lang) problems.push(`${at}: <html lang> is "${nav.lang}"`);
        if (!/ - TravelPass$/.test(nav.title)) problems.push(`${at}: title "${nav.title}"`);
        for (const v of nav.videos) problems.push(`${at}: video ${v}`);
        const route = await page.evaluate(() => document.querySelector("main")?.getAttribute("data-route") ?? "");
        titles.set(route, nav.title);
      }
      const dup = [...titles].filter(([, t], i, all) => all.findIndex(([, u]) => u === t) !== i).map(([r]) => r);
      if (dup.length) console.log(`routes that share a title in ${lang}: ${dup.join(", ")}`);
      expect(problems).toEqual([]);
    });
  }
});

test.describe("touch targets at 390 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const lang of LANGS) {
    test(`every button, link and field is at least 44 px, ${lang}`, async ({ page, request }) => {
      test.setTimeout(600_000);
      const flow = await realFlowId(request);
      await installNames(page);
      await start(page, lang, "dark");
      const hits: Hit[] = [];
      const measure = (min: number) =>
        page.evaluate((m) => {
          const SEL =
            'a[href], button, input:not([type="hidden"]), select, textarea, summary, label:has(input), [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"], [role="option"], [tabindex]:not([tabindex="-1"])';
          // A link inside a sentence is exempt (WCAG 2.5.8): the text around it sets its size.
          const inSentence = (el: Element) => {
            let host = el.parentElement;
            while (host && getComputedStyle(host).display === "inline") host = host.parentElement;
            if (!host) return false;
            let text = "";
            for (const n of host.childNodes) if (n.nodeType === Node.TEXT_NODE) text += n.textContent ?? "";
            return text.replace(/\s+/g, "").length >= 3;
          };
          // What a finger can really hit: walk out from the centre while the pointer still lands on the element, so a
          // hit area drawn by a pseudo-element counts. Null when something else covers the centre.
          const reach = (el: Element) => {
            el.scrollIntoView({ block: "center", inline: "center" });
            const r = el.getBoundingClientRect();
            const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2];
            const on = (x: number, y: number) => {
              const t = document.elementFromPoint(x, y);
              return !!t && el.contains(t);
            };
            if (!on(cx, cy)) return null;
            const run = (dx: number, dy: number) => {
              let n = 0;
              while (n < 60 && on(cx + dx * (n + 1), cy + dy * (n + 1))) n++;
              return n;
            };
            return { w: run(-1, 0) + run(1, 0) + 1, h: run(0, -1) + run(0, 1) + 1 };
          };
          const found: { kind: string; label: string; w: number; h: number }[] = [];
          for (const el of document.querySelectorAll<HTMLElement>(SEL)) {
            if (el.matches(":disabled, [aria-disabled='true']")) continue;
            if (el.closest('[aria-hidden="true"], [inert]')) continue;
            // A keyboard-focusable scroll region (a wide table) is a place to scroll, not a control to press.
            if (el.tabIndex === 0 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowX)) continue;
            if (!el.checkVisibility({ checkVisibilityCSS: true })) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            const css = getComputedStyle(el);
            // Visually hidden until focused (the skip link): a keyboard control, never a finger target.
            if (css.clipPath.startsWith("inset(50%)") || /^rect\(0(px)?, ?0(px)?, ?0(px)?, ?0(px)?\)$/.test(css.clip))
              continue;
            if (el.tagName === "A" && css.display.startsWith("inline") && inSentence(el)) continue;
            if (r.width >= m - 0.5 && r.height >= m - 0.5) continue;
            const real = reach(el);
            if (!real || (real.w >= m - 0.5 && real.h >= m - 0.5)) continue;
            found.push({ ...window.__a11y.describe(el), w: real.w, h: real.h });
          }
          window.scrollTo(0, 0);
          return found;
        }, min);
      for (const p of PAGES) {
        await show(page, p.path, flow);
        for (const f of await measure(44)) hits.push({ route: p.path, ...f });
      }
      // The phone menu is the main way in on a phone: it is measured open.
      await page
        .getByRole("button", { name: /menu|메뉴/i })
        .first()
        .click();
      await expect(page.locator("#tp-mobile-menu")).toBeVisible();
      for (const f of await measure(44)) hits.push({ route: "(phone menu)", ...f });
      expect(group(hits), `${hits.length} targets under 44 px`).toEqual([]);
    });
  }
});

test.describe("reflow at 320 px", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  for (const lang of LANGS) {
    test(`no page scrolls sideways and nothing sticks out, ${lang}`, async ({ page, request }) => {
      test.setTimeout(600_000);
      const flow = await realFlowId(request);
      await installNames(page);
      await start(page, lang, "dark");
      const problems: string[] = [];
      for (const p of PAGES) {
        await show(page, p.path, flow);
        const r = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const scroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
          // A box inside a scroll container that itself fits (a data table) is fine; so is anything decorative.
          const contained = (el: Element) => {
            for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
              if (getComputedStyle(n).overflowX === "visible") continue;
              const b = n.getBoundingClientRect();
              if (b.right <= vw + 1 && b.left >= -1) return true;
            }
            return false;
          };
          const out = new Set<Element>();
          const offenders: string[] = [];
          for (const el of document.querySelectorAll("body *")) {
            if (el.closest('[aria-hidden="true"]')) continue;
            const b = el.getBoundingClientRect();
            if (b.width === 0 || b.height === 0) continue;
            if (b.right <= vw + 1 && b.left >= -1) continue;
            if (getComputedStyle(el).position === "fixed" || contained(el)) continue;
            out.add(el);
            if (el.parentElement && out.has(el.parentElement)) continue;
            const d = window.__a11y.describe(el);
            offenders.push(`${d.kind} ${Math.round(b.left)}..${Math.round(b.right)}`);
          }
          return { vw, scroll, offenders: offenders.slice(0, 5) };
        });
        if (r.scroll > r.vw + 1) problems.push(`${p.path} [${lang}]: the page is ${r.scroll}px wide in ${r.vw}px`);
        for (const o of r.offenders) problems.push(`${p.path} [${lang}]: ${o}`);
      }
      expect(problems).toEqual([]);
    });
  }
});

/** What the keyboard has landed on, read from the page. `peek` leaves the document-order bookkeeping alone. */
type Stop = Found & {
  id: number;
  seen: boolean;
  following: boolean;
  tag: string;
  x: number;
  y: number;
  shown: boolean;
  hidden: boolean;
  positive: boolean;
  covered: boolean;
  offscreen: boolean;
  clipped: boolean;
  region: string;
};

const readStop = (peek: boolean) => {
  const el = document.activeElement as HTMLElement | null;
  const g = window as unknown as { __kb?: { ids: WeakMap<Element, number>; next: number; prev: Element | null } };
  g.__kb ??= { ids: new WeakMap(), next: 1, prev: null };
  const kb = g.__kb;
  if (!el || el === document.body || el === document.documentElement) return null;
  const known = kb.ids.get(el);
  const id = known ?? kb.next++;
  const prev = kb.prev;
  if (!peek) {
    kb.ids.set(el, id);
    kb.prev = el;
  }
  const r = el.getBoundingClientRect();
  const css = getComputedStyle(el);
  const [cx, cy] = [
    Math.min(Math.max(r.x + r.width / 2, 0), innerWidth - 1),
    Math.min(Math.max(r.y + r.height / 2, 0), innerHeight - 1),
  ];
  const top = document.elementFromPoint(cx, cy);
  return {
    id,
    seen: known !== undefined,
    // The chip's popover opens on focus and is gone after the next Tab: a detached previous stop proves nothing.
    following: !prev?.isConnected || !!(prev.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
    ...window.__a11y.describe(el),
    tag: el.tagName.toLowerCase(),
    x: r.x,
    y: r.y,
    w: r.width,
    h: r.height,
    shown:
      r.width > 0 && r.height > 0 && css.visibility !== "hidden" && el.checkVisibility({ checkVisibilityCSS: true }),
    hidden: !!el.closest('[aria-hidden="true"], [inert]'),
    positive: el.tabIndex > 0,
    covered: !top || !(top === el || el.contains(top) || top.contains(el)),
    offscreen: r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth,
    clipped: css.clipPath !== "none",
    region: el.closest("header") ? "header" : el.closest("footer") ? "footer" : el.closest("main") ? "main" : "other",
  } satisfies Stop;
};

/** Back to the very start of the document, as if the page had just opened (no focus, no starting point for the Tab key). */
const toTop = () => {
  window.scrollTo(0, 0);
  // Chrome starts Tab from the last focused node, or from where it was when it was removed: park that point at the top.
  const probe = document.createElement("span");
  probe.tabIndex = -1;
  document.body.prepend(probe);
  probe.focus();
  probe.remove();
  (window as unknown as { __kb?: unknown }).__kb = undefined;
};

/** Counts the pixels that changed between two shots of the same area: inside the element's box and in the band round it. */
function changed(scratch: Page, a: Buffer, b: Buffer, box: { x: number; y: number; w: number; h: number }) {
  return scratch.evaluate(
    async (arg) => {
      const read = async (b64: string) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const g = c.getContext("2d") as OffscreenCanvasRenderingContext2D;
        g.drawImage(bmp, 0, 0);
        return g.getImageData(0, 0, bmp.width, bmp.height);
      };
      const [p, q] = [await read(arg.a), await read(arg.b)];
      let inside = 0;
      let outside = 0;
      for (let y = 0; y < p.height; y++)
        for (let x = 0; x < p.width; x++) {
          const i = (y * p.width + x) * 4;
          const d = Math.max(
            Math.abs(p.data[i] - q.data[i]),
            Math.abs(p.data[i + 1] - q.data[i + 1]),
            Math.abs(p.data[i + 2] - q.data[i + 2]),
          );
          if (d < 40) continue;
          if (x >= arg.box.x && x < arg.box.x + arg.box.w && y >= arg.box.y && y < arg.box.y + arg.box.h) inside++;
          else outside++;
        }
      return { inside, outside };
    },
    { a: a.toString("base64"), b: b.toString("base64"), box },
  );
}

/**
 * Is a focus indicator really drawn? Two shots with and without focus: the ring shows as changed pixels in the band around the
 * element (or its face changes). A clip-path (the chamfered buttons) cuts an outline, so a clipped ring shows nothing here. The
 * ring may also belong to a wrapper (a search capsule, a stretched card link), so the shot takes in the parents up to a card.
 */
async function ringProblem(page: Page, scratch: Page): Promise<string | null> {
  // Bring the whole element, ring included, into view (the browser only scrolls as far as it must).
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.scrollIntoView({ block: "center", inline: "center" }),
  );
  await page.waitForTimeout(160);
  const boxes = await page.evaluate(() => {
    const out: { x: number; y: number; w: number; h: number }[] = [];
    let n = document.activeElement as HTMLElement | null;
    for (let i = 0; n && i < 4; i++, n = n.parentElement) {
      const r = n.getBoundingClientRect();
      if (r.width > 700 || r.height > 500) break;
      out.push({ x: r.x, y: r.y, w: r.width, h: r.height });
    }
    return out;
  });
  const view = page.viewportSize();
  const s = boxes[0];
  if (!s || !view || s.w < 4 || s.h < 4 || s.x < 0 || s.y < 0) return null;
  const pad = 10;
  const x0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x)) - pad));
  const y0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - pad));
  const clip = {
    x: x0,
    y: y0,
    width: Math.min(view.width, Math.ceil(Math.max(...boxes.map((b) => b.x + b.w)) + pad)) - x0,
    height: Math.min(view.height, Math.ceil(Math.max(...boxes.map((b) => b.y + b.h)) + pad)) - y0,
  };
  if (clip.width < 8 || clip.height < 8) return null;
  const shot = { clip, animations: "disabled", caret: "hide" } as const;
  const on = await page.screenshot(shot);
  const active = await page.evaluateHandle(() => document.activeElement);
  await active.evaluate((el) => (el as HTMLElement).blur());
  await page.waitForTimeout(120);
  const off = await page.screenshot(shot);
  await active.evaluate((el) => (el as HTMLElement).focus());
  await active.dispose();
  const n = await changed(scratch, on, off, { x: s.x - x0, y: s.y - y0, w: s.w, h: s.h });
  const ring = n.outside >= 0.75 * 2 * (s.w + s.h);
  const face = n.inside >= 0.03 * s.w * s.h;
  return ring || face ? null : `${n.outside} changed pixels outside the box and ${n.inside} inside`;
}

const MAX_STOPS = 400;

for (const theme of THEMES) {
  test(`keyboard only: skip link, tab order, visible focus, no trap, ${theme}`, async ({ page, request }) => {
    test.setTimeout(900_000);
    const flow = await realFlowId(request);
    await installNames(page);
    await start(page, "en", theme);
    const scratch = await page.context().newPage();
    await scratch.goto("about:blank");
    const problems: string[] = [];
    for (const p of PAGES) {
      await show(page, p.path, flow);
      const at = `${p.path} [${theme}]`;
      await page.evaluate(toTop);
      const stops: Stop[] = [];
      const tested = new Set<string>();
      let sampled = 0;
      let ended = false;
      for (let i = 0; i < MAX_STOPS && !ended; i++) {
        await page.keyboard.press("Tab");
        const s = await page.evaluate(readStop, false);
        if (!s || s.seen) {
          ended = true;
          break;
        }
        stops.push(s);
        const where = `${at} stop ${i + 1} ${s.kind} "${s.label}"`;
        if (!s.shown) problems.push(`${where}: not visible`);
        if (s.hidden) problems.push(`${where}: inside aria-hidden or inert`);
        if (s.positive) problems.push(`${where}: positive tabindex`);
        if (!s.following) problems.push(`${where}: out of document order`);
        if (s.offscreen) problems.push(`${where}: off screen after it took focus`);
        else if (s.covered) problems.push(`${where}: covered by another element`);
        const novel = !tested.has(s.kind);
        if (s.shown && !s.hidden && ((novel && sampled < 14) || (s.clipped && sampled < 20) || i === 0)) {
          tested.add(s.kind);
          sampled++;
          const why = await ringProblem(page, scratch);
          if (why) problems.push(`${where}${s.clipped ? " (clipped)" : ""}: no visible focus ring, ${why}`);
        }
      }
      if (!ended) problems.push(`${at}: no end after ${MAX_STOPS} stops (a keyboard trap?)`);
      if (!/skip|건너/i.test(stops[0]?.label ?? ""))
        problems.push(`${at}: the first stop is "${stops[0]?.label}", not the skip link`);
      if (!stops.some((s) => s.region === "footer")) problems.push(`${at}: the walk never reached the footer`);

      // The skip link: Enter moves focus to <main> and leaves the address alone; the next Tab goes into the page.
      const hash = await page.evaluate(() => location.hash);
      await page.evaluate(toTop);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      const after = await page.evaluate(() => ({ id: document.activeElement?.id, hash: location.hash }));
      if (after.id !== "main") problems.push(`${at}: the skip link leaves focus on "${after.id}"`);
      if (after.hash !== hash) problems.push(`${at}: the skip link changed the address to ${after.hash}`);
      await page.keyboard.press("Tab");
      const next = await page.evaluate(readStop, false);
      if (next && next.region === "header") problems.push(`${at}: after the skip link focus is back in the header`);
    }
    await scratch.close();
    expect(problems).toEqual([]);
  });
}
