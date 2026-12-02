/**
 * pnpm brand:build - regenerates every TravelPass logo file from brand/palette.json and the OFL-licensed
 * Inter fonts in brand/fonts. All text is converted to outlines, so the SVGs look identical everywhere.
 *
 * The mark: a pass (rounded tile with ticket notches) carrying a check that turns into an arrow -
 * "cleared, then it moves": compliance first (the check), then value travels (the arrow, in the
 * verified-teal accent). The geometry is the owner's master artwork,
 * brand/TravelPass_Logo_Kit/TravelPass_01_violet_gradient.svg: the three paths (ticket with notches, white check,
 * teal arrow) are read from that file at build time, never redrawn. The kit's black backing square is NOT used:
 * the corners of every mark output are transparent. Original artwork: it does not use or imitate any HashKey/HSK logo.
 *
 * Colours come from brand/palette.json (gradient primary -> primaryDeep, accent teal, ink, paper); edit and re-run.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { fromRoot } from "@travelpass/config";
import opentype, { type Font } from "opentype.js";

type Palette = {
  ink: string;
  inkSoft: string;
  paper: string;
  primary: string;
  primaryDeep: string;
  accent: string;
  mutedOnDark: string;
  mutedOnLight: string;
};

const BRAND = fromRoot("brand");
const WEB_PUBLIC = fromRoot("apps", "web", "public");
const P = JSON.parse(readFileSync(join(BRAND, "palette.json"), "utf8")) as Palette;

function loadFont(file: string): Font {
  const b = readFileSync(join(BRAND, "fonts", file));
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}
const DISPLAY = loadFont("InterDisplay-SemiBold.otf");
const TEXT = loadFont("Inter-Medium.otf");

/** Text → outlined SVG path data with kerning and optional tracking (em). */
function outline(font: Font, s: string, x: number, baseline: number, size: number, trackingEm = 0) {
  // Plain cmap lookup (no GSUB shaping: opentype.js 2.0 can't run Inter's ccmp lookups; Latin text needs none).
  const glyphs = [...s].map((ch) => font.charToGlyph(ch));
  const scale = size / font.unitsPerEm;
  let pen = x;
  const parts: string[] = [];
  glyphs.forEach((g, i) => {
    parts.push(g.getPath(pen, baseline, size).toPathData({ decimalPlaces: 2, flipY: false }));
    const next = glyphs[i + 1];
    pen += (g.advanceWidth ?? 0) * scale;
    if (next) pen += font.getKerningValue(g, next) * scale + trackingEm * size;
  });
  return { d: parts.join(""), width: pen - x };
}
const capHeight = (font: Font, size: number) => (font.tables.os2.sCapHeight / font.unitsPerEm) * size;

// ---------- the mark: owner's logo kit, 1024 × 1024 units, scaled into the 64-unit box the lockups use ----------
const KIT_SVG = join(BRAND, "TravelPass_Logo_Kit", "TravelPass_01_violet_gradient.svg");
const kit = readFileSync(KIT_SVG, "utf8");
function fromKit(re: RegExp, what: string): string {
  const d = kit.match(re)?.[1];
  if (!d) throw new Error(`logo kit: ${what} not found in ${KIT_SVG}`);
  return d;
}
const TICKET = fromKit(/<path id="ticket" d="([^"]+)"/, "ticket path");
const CHECK = fromKit(/<path d="([^"]+)" fill="none" stroke="#FFFFFF" stroke-width="96"/, "check path");
const ARROW = fromKit(/<path d="([^"]+)" fill="#2DD4BF"/, "arrow path");
const STROKE = 'fill="none" stroke-width="96" stroke-linejoin="miter" stroke-linecap="butt"';
const KIT_SCALE = 'transform="scale(.0625)"'; // 1024 -> 64

function markDefs(id: string) {
  return `<linearGradient id="${id}-g" x1="0" y1="0" x2="1024" y2="1024" gradientUnits="userSpaceOnUse" color-interpolation="sRGB"><stop offset="0" stop-color="${P.primary}"/><stop offset="1" stop-color="${P.primaryDeep}"/></linearGradient>`;
}
function markBody(id: string) {
  return `<g ${KIT_SCALE}><path d="${TICKET}" fill="url(#${id}-g)"/><path d="${CHECK}" stroke="${P.paper}" ${STROKE}/><path d="${ARROW}" fill="${P.accent}"/></g>`;
}
/** One colour; the check-arrow is knocked out (transparent). */
function markMono(id: string, color: string) {
  return `<defs><mask id="${id}-k" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><path d="${TICKET}" fill="#fff"/><path d="${CHECK}" stroke="#000" ${STROKE}/><path d="${ARROW}" fill="#000"/></mask></defs><g ${KIT_SCALE}><rect width="1024" height="1024" fill="${color}" mask="url(#${id}-k)"/></g>`;
}
const svg = (w: number, h: number, inner: string, title = "TravelPass") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(w)} ${fmt(h)}" width="${fmt(w)}" height="${fmt(h)}" role="img" aria-label="${title}"><title>${title}</title>${inner}</svg>\n`;
const fmt = (n: number) => String(Math.round(n * 100) / 100);
const group = (x: number, y: number, s: number, inner: string) =>
  `<g transform="translate(${fmt(x)} ${fmt(y)}) scale(${fmt(s)})">${inner}</g>`;

// ---------- lockups ----------
function lockup(mode: "dark" | "light", tagline: boolean) {
  const fg = mode === "dark" ? P.paper : P.ink;
  const muted = mode === "dark" ? P.mutedOnDark : P.mutedOnLight;
  const gap = 16;
  if (!tagline) {
    const size = 32;
    const base = 32 + capHeight(DISPLAY, size) / 2;
    const word = outline(DISPLAY, "TravelPass", 64 + gap, base, size, -0.02);
    const w = 64 + gap + word.width + 2;
    return {
      w,
      h: 64,
      inner: `<defs>${markDefs("tp")}</defs>${markBody("tp")}<path d="${word.d}" fill="${fg}"/>`,
    };
  }
  const size = 31;
  const capTop = 10;
  const base = capTop + capHeight(DISPLAY, size);
  const word = outline(DISPLAY, "TravelPass", 64 + gap, base, size, -0.02);
  const tag = outline(TEXT, "Know-Your-Agent Travel Rule for HSP", 64 + gap + 1, 54.5, 11.5, 0.01);
  const w = 64 + gap + Math.max(word.width, tag.width + 1) + 2;
  return {
    w,
    h: 64,
    inner: `<defs>${markDefs("tp")}</defs>${markBody("tp")}<path d="${word.d}" fill="${fg}"/><path d="${tag.d}" fill="${muted}"/>`,
  };
}

function poster(w: number, h: number, footer: string) {
  const l = lockup("dark", true);
  const scale = Math.min((w * 0.62) / l.w, (h * 0.34) / l.h);
  const lx = (w - l.w * scale) / 2;
  const ly = h * 0.36 - (l.h * scale) / 2;
  const pillars = outline(
    TEXT,
    "Travel Rule + signed mandate  ·  screened by both institutions  ·  paid through HSP, anchored on HSK Chain",
    0,
    0,
    h * 0.032,
    0.005,
  );
  const px = (w - pillars.width) / 2;
  const foot = outline(TEXT, footer, 0, 0, h * 0.026, 0.02);
  const fx = (w - foot.width) / 2;
  const glow = `<defs><radialGradient id="glow" cx="${fmt(w * 0.3)}" cy="${fmt(h * 0.2)}" r="${fmt(w * 0.7)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${P.primary}" stop-opacity=".28"/><stop offset="1" stop-color="${P.primary}" stop-opacity="0"/></radialGradient></defs>`;
  return svg(
    w,
    h,
    `${glow}<rect width="${w}" height="${h}" fill="${P.ink}"/><rect width="${w}" height="${h}" fill="url(#glow)"/>${group(lx, ly, scale, l.inner)}<g transform="translate(${fmt(px)} ${fmt(h * 0.66)})"><path d="${pillars.d}" fill="${P.paper}" fill-opacity=".86"/></g><g transform="translate(${fmt(fx)} ${fmt(h * 0.9)})"><path d="${foot.d}" fill="${P.mutedOnDark}"/></g>`,
    "TravelPass - the Know-Your-Agent Travel Rule for HSP",
  );
}

// ---------- write everything ----------
const files: Record<string, string> = {};
files["logo/travelpass-mark.svg"] = svg(64, 64, `<defs>${markDefs("tp")}</defs>${markBody("tp")}`);
files["logo/travelpass-mark-mono-ink.svg"] = svg(64, 64, markMono("tp", P.ink));
files["logo/travelpass-mark-mono-white.svg"] = svg(64, 64, markMono("tp", P.paper));
for (const mode of ["dark", "light"] as const) {
  const a = lockup(mode, false);
  files[`logo/travelpass-lockup-${mode}.svg`] = svg(a.w, a.h, a.inner);
  const b = lockup(mode, true);
  files[`logo/travelpass-lockup-tagline-${mode}.svg`] = svg(b.w, b.h, b.inner);
}
// Square (avatars, DoraHacks logo): ink background, mark at 80% - survives circle crops.
files["logo/travelpass-square.svg"] = svg(
  1024,
  1024,
  `<rect width="1024" height="1024" fill="${P.ink}"/>${group(102.4, 102.4, 12.8, `<defs>${markDefs("tp")}</defs>${markBody("tp")}`)}`,
);
files["logo/travelpass-og.svg"] = poster(
  1200,
  630,
  "HSK Chain Horizon Hackathon · Seoul · Track 2 - Agent Payments & A2A Settlement",
);
files["logo/travelpass-cover.svg"] = poster(
  1600,
  900,
  "HSK Chain Horizon Hackathon · Seoul · Track 2 - Agent Payments & A2A Settlement",
);

mkdirSync(join(BRAND, "logo"), { recursive: true });
mkdirSync(join(BRAND, "png"), { recursive: true });
for (const [rel, content] of Object.entries(files)) writeFileSync(join(BRAND, rel), content);

const png = (svgText: string, width: number, out: string, background?: string) => {
  const r = new Resvg(svgText, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: false },
    ...(background ? { background } : {}),
  });
  writeFileSync(out, r.render().asPng());
};
const P_ = (n: string) => join(BRAND, "png", n);
png(files["logo/travelpass-mark.svg"] as string, 512, P_("travelpass-mark-512.png"));
png(files["logo/travelpass-mark.svg"] as string, 1024, P_("travelpass-mark-1024.png"));
png(files["logo/travelpass-square.svg"] as string, 1024, P_("travelpass-square-1024.png"));
png(files["logo/travelpass-square.svg"] as string, 400, P_("travelpass-square-400.png"));
png(files["logo/travelpass-lockup-dark.svg"] as string, 1600, P_("travelpass-lockup-dark-1600.png"), P.ink);
png(files["logo/travelpass-lockup-light.svg"] as string, 1600, P_("travelpass-lockup-light-1600.png"), P.paper);
png(
  files["logo/travelpass-lockup-tagline-dark.svg"] as string,
  1600,
  P_("travelpass-lockup-tagline-dark-1600.png"),
  P.ink,
);
png(files["logo/travelpass-og.svg"] as string, 1200, P_("travelpass-og-1200x630.png"));
png(files["logo/travelpass-cover.svg"] as string, 1600, P_("travelpass-cover-1600x900.png"));

// Web app copies (favicon, header mark, social card).
mkdirSync(join(WEB_PUBLIC, "brand"), { recursive: true });
writeFileSync(join(WEB_PUBLIC, "favicon.svg"), files["logo/travelpass-mark.svg"] as string);
writeFileSync(join(WEB_PUBLIC, "brand", "travelpass-mark.svg"), files["logo/travelpass-mark.svg"] as string);
png(files["logo/travelpass-square.svg"] as string, 180, join(WEB_PUBLIC, "apple-touch-icon.png"));
png(files["logo/travelpass-og.svg"] as string, 1200, join(WEB_PUBLIC, "og.png"));

console.log(`✓ brand: ${Object.keys(files).length} SVGs + PNGs in brand/, web copies in apps/web/public`);
