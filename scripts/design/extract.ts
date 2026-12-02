/**
 * pnpm design:extract - measurement tool for the HashKey visual-language study (docs/design/README.md).
 *
 * Opens each public page in docs/design/sources.json in a real browser (Playwright; your installed Chrome by
 * default), measures the rendered design and writes, per source:
 *   docs/design/research/<id>/tokens.json    measured facts: colours, type, spacing, radii, shadows, motion,
 *                                            components (with hover/focus states), icons, layout, CSS variables
 *   docs/design/research/<id>/summary.md     the same facts, readable, with contrast ratios
 *   docs/design/research/<id>/palette.png    swatches of the measured colours
 *   docs/design/research/<id>/screens/*.png  desktop, dark-preference and mobile screenshots (LOCAL ONLY, gitignored)
 * plus docs/design/research/INDEX.md across all sources.
 *
 * Usage:  pnpm design:extract                       all sources except our own app
 *         pnpm design:extract --only hsk-chain-home,hsk-docs
 *         pnpm design:extract --url https://example.com/page --id example
 *         pnpm design:extract --with-ours            also measure TravelPass (needs `pnpm demo` on :4000)
 * Env:    PW_CHANNEL=chrome (default) | msedge | bundled
 *
 * Polite by design: one page at a time, only the listed URLs, nothing submitted; the only click is an
 * optional cookie-consent "accept". Screenshots and raw CSS stay on your machine.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import { fromRoot } from "@travelpass/config";

type Source = { id: string; url: string; product: string; priority?: number; ours?: boolean; notes?: string };
type Tally = { value: string; weight: number }[];
type Style = {
  tag: string;
  text: string;
  w: number;
  h: number;
  color: string | null;
  bg: string | null;
  bgImage: string | null;
  border: string | null;
  radius: string;
  padding: string;
  font: string;
  letterSpacing: string;
  textTransform: string | null;
  shadow: string | null;
  backdrop: string | null;
  transition: string | null;
  ref?: string;
  level?: string;
  hover?: Partial<Style>;
  focus?: Partial<Style>;
};
type Measured = {
  meta: {
    url: string;
    title: string;
    themeColor: string | null;
    bodyBg: string | null;
    bodyColor: string | null;
    bodyFont: string;
    colorScheme: string | null;
    documentHeight: number;
    elementsMeasured: number;
    frameworks: string[];
    icons: string[];
  };
  colors: { text: Tally; background: Tally; border: Tally; gradients: Tally };
  type: {
    families: Tally;
    sizes: Tally;
    weights: Tally;
    lineHeights: Tally;
    letterSpacing: Tally;
    loadedFonts: string[];
    fontFaces: { family: string; weight: string; src: string | null }[];
  };
  shape: { radii: Tally; shadows: Tally; backdrops: Tally };
  spacing: { values: Tally; maxWidths: Tally; breakpoints: Tally };
  motion: { transitions: Tally; prefersReducedMotion: boolean };
  theming: {
    prefersColorScheme: boolean;
    rootVars: { name: string; value: string; color: string | null }[];
    crossOriginSheets: number;
  };
  icons: {
    inlineSvg: number;
    sizes: Tally;
    strokeStyle: number;
    fillStyle: number;
    strokeWidths: Tally;
    iconFonts: Tally;
    images: number;
  };
  components: {
    buttons: Style[];
    links: Style[];
    inputs: Style[];
    headings: Style[];
    paragraphs: Style[];
    navigation: (Style & { position: string | null })[];
    footer: Style[];
    tabs: Style[];
    tables: { count: number; headers: Style[]; cells: Style[] };
    badges: Style[];
    cards: Style[];
  };
  sections: { tag: string; h: number; bg: string | null; bgImage: string | null; padY: string; firstHeading: string }[];
};

const OUT = fromRoot("docs", "design", "research");
const INPAGE = fromRoot("scripts", "design", "inpage.js");
const argv = process.argv.slice(2);
const arg = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const channel = process.env.PW_CHANNEL ?? "chrome";

function loadSources(): Source[] {
  const url = arg("url");
  if (url) return [{ id: arg("id") ?? new URL(url).hostname.replace(/\W+/g, "-"), url, product: arg("id") ?? url }];
  const all = (JSON.parse(readFileSync(fromRoot("docs", "design", "sources.json"), "utf8")) as { sources: Source[] })
    .sources;
  const only = arg("only")
    ?.split(",")
    .map((s) => s.trim());
  return all.filter((s) => (only ? only.includes(s.id) : !s.ours || argv.includes("--with-ours")));
}

// ---------- colour maths ----------
const rgb = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
};
const share = (t: Tally) => {
  const total = t.reduce((s, x) => s + x.weight, 0) || 1;
  return new Map(t.map((x) => [x.value, Math.round((x.weight / total) * 1000) / 10]));
};

// ---------- browser work ----------
async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page
    .getByRole("button", { name: /^(accept( all)?( cookies)?|agree|i agree|allow all|got it|ok)$/i })
    .first()
    .click({ timeout: 2_500 })
    .catch(() => {});
  await page.evaluate(
    "(async () => { const max = Math.min(document.documentElement.scrollHeight, 14000); for (let y = 0; y < max; y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); })()",
  );
  await page.waitForTimeout(1_200);
}

async function measure(page: Page): Promise<Measured> {
  await page.addScriptTag({ path: INPAGE });
  const data = (await page.evaluate("window.__tpExtract()")) as Measured;
  // Hover/focus states for the first components, measured by actually hovering/focusing them.
  const diff = (a: Style, b: Style | null): Partial<Style> | undefined => {
    if (!b) return undefined;
    const keys = ["color", "bg", "bgImage", "border", "shadow", "radius"] as const;
    const out: Partial<Style> = {};
    for (const k of keys) if (a[k] !== b[k]) (out as Record<string, unknown>)[k] = b[k];
    return Object.keys(out).length ? out : undefined;
  };
  for (const b of data.components.buttons.slice(0, 8)) {
    if (!b.ref) continue;
    const loc = page.locator(`[data-tpx="${b.ref}"]`);
    if (
      !(await loc
        .hover({ timeout: 1_500 })
        .then(() => true)
        .catch(() => false))
    )
      continue;
    await page.waitForTimeout(300);
    b.hover = diff(b, (await page.evaluate(`window.__tpStyle('[data-tpx="${b.ref}"]')`)) as Style | null);
  }
  for (const i of data.components.inputs.slice(0, 4)) {
    if (!i.ref) continue;
    const loc = page.locator(`[data-tpx="${i.ref}"]`);
    if (
      !(await loc
        .focus({ timeout: 1_500 })
        .then(() => true)
        .catch(() => false))
    )
      continue;
    await page.waitForTimeout(200);
    i.focus = diff(i, (await page.evaluate(`window.__tpStyle('[data-tpx="${i.ref}"]')`)) as Style | null);
  }
  await page.mouse.move(0, 0);
  return data;
}

async function shoot(page: Page, dir: string, name: string) {
  const h = (await page.evaluate("document.documentElement.scrollHeight")) as number;
  const vw = page.viewportSize()?.width ?? 1440;
  await page.screenshot({ path: join(dir, `${name}-hero.png`) });
  await page.screenshot({
    path: join(dir, `${name}-full.png`),
    fullPage: true,
    clip: { x: 0, y: 0, width: vw, height: Math.min(h, 7000) },
  });
}

async function visit(browser: Browser, src: Source, view: "desktop" | "dark" | "mobile", dir: string) {
  const mobile = view === "mobile";
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: view === "dark" ? "dark" : "light",
    locale: "en-US",
  });
  const page = await ctx.newPage();
  try {
    const res = await page.goto(src.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await settle(page);
    await shoot(page, dir, view);
    const data = await measure(page);
    return { status: res?.status() ?? null, data };
  } finally {
    await ctx.close();
  }
}

// ---------- outputs ----------
function paletteHtml(m: Measured) {
  const bg = share(m.colors.background);
  const tx = share(m.colors.text);
  const bd = share(m.colors.border);
  const all = [...new Set([...m.colors.background, ...m.colors.text, ...m.colors.border].map((x) => x.value))].slice(
    0,
    32,
  );
  const sw = all
    .map((hex) => {
      const fg = contrast(hex.slice(0, 7), "#ffffff") >= 4.5 ? "#fff" : "#000";
      return `<div class="s" style="background:${hex};color:${fg}"><b>${hex}</b><span>bg ${bg.get(hex) ?? 0}% · text ${tx.get(hex) ?? 0}% · border ${bd.get(hex) ?? 0}%</span></div>`;
    })
    .join("");
  return `<html><body style="margin:0;padding:16px;background:#eee;font:12px system-ui"><div style="display:grid;grid-template-columns:repeat(4,220px);gap:8px">${sw}</div><style>.s{height:84px;border-radius:10px;padding:10px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 0 0 1px rgba(0,0,0,.08) inset}.s b{font-size:14px}</style></body></html>`;
}

function summary(src: Source, status: number | null, m: Measured, dark: Measured | null, mob: Measured | null) {
  const L: string[] = [];
  const row = (cells: (string | number | null | undefined)[]) =>
    `| ${cells.map((c) => String(c ?? "-").replace(/\|/g, "\\|")).join(" | ")} |`;
  const list = (t: Tally, n = 12, unit = "") =>
    t
      .slice(0, n)
      .map((x) => `\`${x.value}${unit}\` (${x.weight})`)
      .join(", ") || "-";
  const bg = share(m.colors.background);
  const tx = share(m.colors.text);
  const bd = share(m.colors.border);
  L.push(`# ${src.product}`, "", `<${m.meta.url}>`, "");
  L.push(
    `Captured ${new Date().toISOString()} with ${channel} · HTTP ${status ?? "?"} · ${m.meta.elementsMeasured} elements measured · page height ${m.meta.documentHeight}px · stack hints: ${m.meta.frameworks.join(", ") || "-"}`,
    "",
    "> Measured facts from the public page (computed styles). Screenshots are in `screens/` on the machine that ran the tool (not committed).",
    "",
  );
  L.push("## Page", "", row(["Title", m.meta.title]), row(["---", "---"]));
  L.push(
    row(["Body background / text", `${m.meta.bodyBg} / ${m.meta.bodyColor}`]),
    row(["Body font", m.meta.bodyFont]),
  );
  L.push(
    row(["theme-color", m.meta.themeColor]),
    row(["color-scheme", m.meta.colorScheme]),
    row([
      "Dark-preference page differs?",
      dark ? (dark.meta.bodyBg !== m.meta.bodyBg ? `yes (body ${dark.meta.bodyBg})` : "no") : "not measured",
    ]),
    "",
  );

  L.push(
    "## Colour",
    "",
    row(["Hex", "Background %", "Text %", "Border %", "vs white", "vs black"]),
    row(["---", "---:", "---:", "---:", "---:", "---:"]),
  );
  const hexes = [...new Set([...m.colors.background, ...m.colors.text, ...m.colors.border].map((x) => x.value))].slice(
    0,
    28,
  );
  for (const h of hexes)
    L.push(
      row([
        `\`${h}\``,
        bg.get(h) ?? 0,
        tx.get(h) ?? 0,
        bd.get(h) ?? 0,
        contrast(h.slice(0, 7), "#ffffff"),
        contrast(h.slice(0, 7), "#000000"),
      ]),
    );
  L.push("", `Gradients: ${m.colors.gradients.map((g) => `\`${g.value}\``).join("; ") || "-"}`, "");
  const vars = m.theming.rootVars.filter((v) => v.value);
  if (vars.length) {
    L.push(`CSS custom properties on :root (${vars.length}; colours resolved):`, "", "```css");
    for (const v of vars.slice(0, 80))
      L.push(`${v.name}: ${v.value};${v.color && v.color !== v.value ? `  /* ${v.color} */` : ""}`);
    L.push("```", "");
  }
  L.push(
    `prefers-color-scheme rules: ${m.theming.prefersColorScheme ? "yes" : "no"} · cross-origin stylesheets not readable: ${m.theming.crossOriginSheets}`,
    "",
  );

  L.push("## Typography", "");
  L.push(`- Families by text volume: ${list(m.type.families, 6)}`);
  L.push(`- Loaded webfonts: ${m.type.loadedFonts.join(", ") || "-"}`);
  L.push(
    `- @font-face: ${
      m.type.fontFaces
        .map((f) => `${f.family} ${f.weight}`)
        .filter((v, i, a) => a.indexOf(v) === i)
        .join(", ") || "-"
    }`,
  );
  L.push(`- Sizes (px) by text volume: ${list(m.type.sizes, 16)}`);
  L.push(
    `- Weights: ${list(m.type.weights, 8)} · line-height ratios: ${list(m.type.lineHeights, 8)} · letter-spacing: ${list(m.type.letterSpacing, 6)}`,
    "",
  );
  L.push(
    row(["Heading", "Text", "Font", "Colour", "Letter-spacing", "Transform"]),
    row(["---", "---", "---", "---", "---", "---"]),
  );
  for (const h of m.components.headings)
    L.push(row([h.level, h.text.slice(0, 40), h.font, h.color, h.letterSpacing, h.textTransform]));
  L.push("");

  L.push("## Shape, depth and motion", "");
  L.push(`- Radii: ${list(m.shape.radii, 12)}`);
  L.push(
    `- Shadows: ${
      m.shape.shadows
        .slice(0, 8)
        .map((s) => `\`${s.value}\` (${s.weight})`)
        .join("; ") || "-"
    }`,
  );
  L.push(`- Backdrop filters: ${list(m.shape.backdrops, 4)}`);
  L.push(
    `- Transitions: ${list(m.motion.transitions, 8)} · prefers-reduced-motion rules: ${m.motion.prefersReducedMotion ? "yes" : "no"}`,
    "",
  );

  L.push("## Spacing and layout", "");
  L.push(`- Spacing values (px): ${list(m.spacing.values, 24)}`);
  L.push(`- Container max-widths: ${list(m.spacing.maxWidths, 8)}`);
  L.push(`- Breakpoints: ${list(m.spacing.breakpoints, 12)}`, "");
  L.push(
    row(["Section", "Height", "Background", "Padding Y", "First heading"]),
    row(["---", "---:", "---", "---", "---"]),
  );
  for (const s of m.sections.slice(0, 16))
    L.push(row([s.tag, s.h, s.bg ?? (s.bgImage ? "image/gradient" : null), s.padY, s.firstHeading]));
  L.push("");

  const comp = (title: string, items: Style[], extra = false) => {
    if (!items.length) return;
    L.push(
      `### ${title}`,
      "",
      row([
        "Text",
        "Size",
        "Background",
        "Text colour",
        "Border",
        "Radius",
        "Padding",
        "Font",
        ...(extra ? ["Hover / focus"] : []),
      ]),
    );
    L.push(row(["---", "---", "---", "---", "---", "---", "---", "---", ...(extra ? ["---"] : [])]));
    for (const c of items)
      L.push(
        row([
          c.text.slice(0, 28),
          `${c.w}×${c.h}`,
          c.bg ?? (c.bgImage ? "gradient/image" : null),
          c.color,
          c.border,
          c.radius,
          c.padding,
          c.font,
          ...(extra ? [JSON.stringify(c.hover ?? c.focus ?? null)] : []),
        ]),
      );
    L.push("");
  };
  L.push("## Components", "");
  comp("Buttons (default → hover)", m.components.buttons, true);
  comp("Inputs (default → focus)", m.components.inputs, true);
  comp("Links", m.components.links);
  comp("Navigation / header", m.components.navigation);
  comp("Tabs", m.components.tabs);
  comp("Badges / chips", m.components.badges);
  comp("Cards / surfaces", m.components.cards);
  comp("Table headers", m.components.tables.headers);
  comp("Table cells", m.components.tables.cells);
  comp("Footer", m.components.footer);
  comp("Paragraphs", m.components.paragraphs.slice(0, 4));

  L.push("## Icons", "");
  L.push(
    `- Inline SVG icons: ${m.icons.inlineSvg} (stroke-style ${m.icons.strokeStyle}, fill-style ${m.icons.fillStyle}); sizes: ${list(m.icons.sizes, 8)}; stroke widths: ${list(m.icons.strokeWidths, 6)}`,
  );
  L.push(`- Icon fonts: ${list(m.icons.iconFonts, 4)} · images: ${m.icons.images}`, "");

  if (mob) {
    L.push("## Mobile (390 px)", "");
    L.push(`- Sizes (px): ${list(mob.type.sizes, 12)}`);
    L.push(
      `- Navigation: ${mob.components.navigation.map((n) => `${n.tag} ${n.w}×${n.h} bg ${n.bg} ${n.position ?? ""}`).join("; ") || "-"}`,
    );
    L.push(
      `- Buttons: ${
        mob.components.buttons
          .slice(0, 6)
          .map((b) => `"${b.text.slice(0, 16)}" ${b.w}×${b.h} r${b.radius}`)
          .join("; ") || "-"
      }`,
      "",
    );
  }
  if (dark && dark.meta.bodyBg !== m.meta.bodyBg) {
    L.push(
      "## Dark preference",
      "",
      `- Body ${dark.meta.bodyBg} / ${dark.meta.bodyColor}; backgrounds: ${list(dark.colors.background, 8)}; text: ${list(dark.colors.text, 6)}`,
      "",
    );
  }
  return `${L.join("\n")}\n`;
}

async function main() {
  const sources = loadSources();
  if (!sources.length) throw new Error("no sources selected");
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(channel !== "bundled" ? { channel } : {}) });
  const failures = new Map<string, string>();
  try {
    for (const src of sources) {
      const dir = join(OUT, src.id);
      const screens = join(dir, "screens");
      mkdirSync(screens, { recursive: true });
      process.stdout.write(`→ ${src.id}  ${src.url}\n`);
      try {
        const desk = await visit(browser, src, "desktop", screens);
        const dark = await visit(browser, src, "dark", screens).catch(() => null);
        const mob = await visit(browser, src, "mobile", screens).catch(() => null);
        const tokens = {
          source: src,
          capturedAt: new Date().toISOString(),
          channel,
          status: desk.status,
          desktop: desk.data,
          dark: dark?.data ?? null,
          mobile: mob?.data ?? null,
        };
        writeFileSync(join(dir, "tokens.json"), `${JSON.stringify(tokens, null, 2)}\n`);
        writeFileSync(
          join(dir, "summary.md"),
          summary(src, desk.status, desk.data, dark?.data ?? null, mob?.data ?? null),
        );
        const p = await browser.newPage({ viewport: { width: 940, height: 400 } });
        await p.setContent(paletteHtml(desk.data));
        await p.screenshot({ path: join(dir, "palette.png"), fullPage: true });
        await p.close();
        const m = desk.data;
        process.stdout.write(`  ✓ ${m.meta.title.slice(0, 60)} - ${m.meta.elementsMeasured} elements\n`);
      } catch (e) {
        failures.set(src.id, (e as Error).message.split("\n")[0]?.slice(0, 120) ?? "failed");
        process.stdout.write(`  ✗ ${(e as Error).message.split("\n")[0]}\n`);
      }
    }
  } finally {
    await browser.close();
  }
  // The index covers every source measured so far (not only this run).
  const index: string[] = [];
  for (const id of readdirSync(OUT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()) {
    const file = join(OUT, id, "tokens.json");
    if (!existsSync(file)) {
      if (failures.has(id)) index.push(`| ${id} | - | failed: ${failures.get(id)} | | | | | |`);
      continue;
    }
    const t = JSON.parse(readFileSync(file, "utf8")) as {
      source: Source;
      status: number | null;
      desktop: Measured;
      capturedAt: string;
    };
    const m = t.desktop;
    index.push(
      `| [${id}](${id}/summary.md) | ${t.source.product} | ${t.status ?? "?"} | ${m.meta.bodyBg ?? "-"} | ${m.colors.background
        .slice(0, 4)
        .map((c) => `\`${c.value}\``)
        .join(" ")} | ${m.colors.text
        .slice(0, 3)
        .map((c) => `\`${c.value}\``)
        .join(
          " ",
        )} | ${m.type.families[0]?.value ?? "-"} | ${m.meta.frameworks.join(", ") || "-"} | ${t.capturedAt.slice(0, 10)} |`,
    );
  }
  const header = [
    "# Design research index",
    "",
    `Generated by \`pnpm design:extract\`; last run ${new Date().toISOString()} (${channel}). Screenshots stay local (gitignored).`,
    "",
    "| Source | Product | HTTP | Body bg | Top backgrounds | Top text colours | Main font | Stack hints | Captured |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  const indexPath = join(OUT, "INDEX.md");
  writeFileSync(indexPath, `${[...header, ...index].join("\n")}\n`);
  process.stdout.write(`\nwrote ${indexPath}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
