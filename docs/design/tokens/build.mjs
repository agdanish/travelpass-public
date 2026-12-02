// Builds the TravelPass design tokens from one source of truth.
//   node docs/design/tokens/build.mjs
// Writes (next to this file): hashkey-aligned.tokens.json (W3C DTCG 2025.10), theme.css (Tailwind v4 @theme preview),
// contrast-table.md. If ../hashkey-cookbook.md has <!-- gen:NAME --> … <!-- /gen:NAME --> markers they are refreshed too.
// Values are either MEASURED (copied from a source, with its id) or DERIVED (computed here, with the rule). Nothing is copied
// from HashKey code or assets: only colours, sizes and timings that a browser reports for public pages.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  STOPS, contrast, fmtOklch, hexToOklch, hexToRgb, minSeparation, mixOklch, oklchToHex, over, ramp,
} from "./color-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = (name, text) => writeFileSync(join(here, name), text);

// ───────────────────────────── 1. Primitives ─────────────────────────────
// ev = evidence, conf = High (2+ priority sources or web + app) | Medium (1 source / screenshot sample) | Low (derived).
const M = (hex, ev, conf = "Medium") => ({ hex, ev, conf });
const D = (hex, rule) => ({ hex, ev: `derived: ${rule}`, conf: "Low" });

const neutral = {
  0: M("#ffffff", "measured: hashkey-exchange, hashkey-global - page background (70–83 % of area)", "High"),
  50: M("#f9fafb", "measured: hashkey-exchange - panel bg 14 %", "Medium"),
  100: M("#f1f1f3", "measured: exchange + global - grey pill button, chip bg", "High"),
  200: M("#e7e7ea", "measured: exchange + global - hairline border", "High"),
  300: M("#d1d1d6", "measured: exchange + global - input/border, secondary text on dark", "High"),
  400: M("#9898a2", "measured: exchange + global - placeholder, tertiary text", "High"),
  500: M("#70707b", "measured: exchange + global - small print text", "High"),
  600: M("#51515c", "measured: exchange + global - secondary text", "High"),
  700: M("#3f3f46", "measured: exchange + global - body text, dark border", "High"),
  800: M("#2f2e36", "sampled: App Store screenshot 4 - card on dark app screen (JPEG ±3)", "Medium"),
  900: M("#1c1c20", "measured: exchange + global - ink, dark section bg, primary dark button", "High"),
  950: M("#101012", "measured: hashkey-global - darkest heading ink (6 % of text)", "Medium"),
  1000: M("#000000", "measured: exchange + global - headline colour; group - dark hero", "High"),
};
neutral[850] = D(mixOklch(neutral[800].hex, neutral[900].hex, 0.5), "OKLCH midpoint of neutral.800 and neutral.900");

const violetM = {
  25: M("#fafaff", "measured: exchange + global - lavender page wash (5 %)", "High"),
  50: M("#f5f5ff", "measured: hashkey-global - FAQ card bg, section wash", "Medium"),
  100: M("#eae4fa", "measured: hashkey-exchange - promo strip / banner tint", "Medium"),
  300: M("#c099ff", "measured: hashkey-global - hero disc fill (2 %)", "Medium"),
  500: M("#9f6ffd", "measured: exchange + global buttons/links; sampled #9a6afe on the app's Deposit pill", "High"),
  600: M("#8248f3", "measured: exchange + global - primary button hover", "High"),
  900: M("#331f5b", "measured: hashkey-exchange - deep violet footer band", "Medium"),
};
const violet = { ...violetM };
violet[200] = D(mixOklch(violetM[100].hex, violetM[300].hex, 0.5), "OKLCH midpoint of violet.100 and violet.300");
violet[400] = D(mixOklch(violetM[300].hex, violetM[500].hex, 0.5), "OKLCH midpoint of violet.300 and violet.500");
violet[700] = D(mixOklch(violetM[600].hex, violetM[900].hex, 1 / 3), "OKLCH 1/3 from violet.600 to violet.900");
violet[800] = D(mixOklch(violetM[600].hex, violetM[900].hex, 2 / 3), "OKLCH 2/3 from violet.600 to violet.900");
{
  const [L, C, h] = hexToOklch(violetM[900].hex);
  violet[950] = D(oklchToHex([L * 0.6, C * 0.8, h]), "violet.900 at 60 % lightness");
}

const statusAnchor = {
  green: M("#12b76a", "measured: exchange + global - success/positive colour (also sampled #1abf87 on the app)", "High"),
  red: M("#f04438", "measured: exchange + global - error/negative colour", "High"),
  amber: D("#f79009", "no warning colour observed on the HashKey pages; amber chosen to sit with the measured green and red"),
  blue: D("#2e90fa", "no info colour observed; blue chosen as the cool 'ice' hue for frozen/info"),
  teal: { hex: "#2dd4bf", ev: "TravelPass identity: brand/palette.json accent (the logo's arrow)", conf: "High" },
};
const ramps = {};
for (const [name, a] of Object.entries(statusAnchor)) {
  const r = ramp(a.hex);
  ramps[name] = Object.fromEntries(
    STOPS.map((s) => [s, s === 500 ? a : D(r[s], `ramp(${name}.500): lightness stepped, hue kept, chroma tapered`)]),
  );
}

const P = { neutral, violet, ...ramps };
const hexOf = (ref) => {
  const [fam, stop] = ref.split(".");
  const v = P[fam]?.[stop];
  if (!v) throw new Error(`unknown primitive ${ref}`);
  return v.hex;
};

// ───────────────────────────── 2. Semantic themes ─────────────────────────────
// Each entry: name -> primitive ref, or [fgRef, alpha, "otherSemanticName"] for a tint blended over that token.
const themes = {
  dark: {
    bg: "neutral.950", surface: "neutral.900", "surface-raised": "neutral.850", "surface-hover": "neutral.800",
    overlay: "neutral.850", line: "neutral.800", "line-strong": "neutral.700", "line-control": "neutral.500",
    text: "neutral.50", "text-muted": "neutral.300", "text-subtle": "neutral.400", "text-disabled": "neutral.600",
    "text-inverse": "neutral.950",
    primary: "violet.600", "primary-hover": "violet.700", "primary-pressed": "violet.800", "on-primary": "neutral.0",
    "primary-subtle": ["violet.500", 0.16, "surface"], "primary-line": ["violet.500", 0.45, "surface"],
    "primary-text": "violet.300",
    "focus-ring": "violet.300", link: "violet.300", "link-hover": "violet.200",
    success: "green.400", "success-solid": "green.500", "on-success-solid": "neutral.950",
    warning: "amber.400", "warning-solid": "amber.500", "on-warning-solid": "neutral.950",
    danger: "red.400", "danger-solid": "red.600", "on-danger-solid": "neutral.0", "danger-solid-hover": "red.700",
    info: "blue.400", "info-solid": "blue.500", "on-info-solid": "neutral.950",
    verified: "teal.400", "verified-solid": "teal.500", "on-verified-solid": "neutral.950",
  },
  light: {
    bg: "neutral.0", surface: "violet.25", "surface-raised": "neutral.0", "surface-hover": "violet.50",
    overlay: "neutral.0", line: "neutral.200", "line-strong": "neutral.300", "line-control": "neutral.500",
    text: "neutral.900", "text-muted": "neutral.600", "text-subtle": "neutral.500", "text-disabled": "neutral.400",
    "text-inverse": "neutral.0",
    primary: "violet.600", "primary-hover": "violet.700", "primary-pressed": "violet.800", "on-primary": "neutral.0",
    "primary-subtle": ["violet.500", 0.1, "surface"], "primary-line": ["violet.500", 0.4, "surface"],
    "primary-text": "violet.700",
    "focus-ring": "violet.600", link: "violet.600", "link-hover": "violet.700",
    success: "green.700", "success-solid": "green.700", "on-success-solid": "neutral.0",
    warning: "amber.700", "warning-solid": "amber.700", "on-warning-solid": "neutral.0",
    danger: "red.600", "danger-solid": "red.600", "on-danger-solid": "neutral.0", "danger-solid-hover": "red.700",
    info: "blue.700", "info-solid": "blue.600", "on-info-solid": "neutral.0",
    verified: "teal.800", "verified-solid": "teal.800", "on-verified-solid": "neutral.0",
  },
};

// Resolve themes to hex, then add the tinted -bg / -line variants for each status.
const resolved = {};
for (const [theme, map] of Object.entries(themes)) {
  const hex = {};
  for (const [k, v] of Object.entries(map)) if (typeof v === "string") hex[k] = hexOf(v);
  for (const [k, v] of Object.entries(map)) if (Array.isArray(v)) hex[k] = over(hexOf(v[0]), v[1], hex[v[2]]);
  // status tints: the solid hue at 14 % (bg) / 40 % (line) over the surface
  const tintBase = { success: "green.500", warning: "amber.500", danger: "red.500", info: "blue.500", verified: "teal.500" };
  for (const [s, ref] of Object.entries(tintBase)) {
    const a = theme === "dark" ? 0.14 : 0.1;
    hex[`${s}-bg`] = over(hexOf(ref), a, hex.surface);
    hex[`${s}-line`] = over(hexOf(ref), theme === "dark" ? 0.4 : 0.35, hex.surface);
  }
  resolved[theme] = hex;
}

// Domain tokens: TravelPass states mapped on the semantic ones.
const domain = {
  cleared: { base: "success", note: "Both institutions screened and co-signed; payment pre-cleared on HSK. Tinted, check icon." },
  refused: { base: "danger", note: "A check refused the payment; nothing was signed. Tinted, x-circle icon." },
  "pending-approval": { base: "primary", note: "A human decision is needed (pre-sign, pre-submit, step-up). Violet tint + hourglass; pulses unless reduced motion." },
  frozen: { base: "info", note: "Agent authority suspended on HSK (S4). Ice-blue so it is not confused with a refused payment; snowflake icon." },
  "verified-onchain": { base: "verified", note: "TravelPass checked it on-chain itself (the logo's teal). Teal tint + anchor icon." },
  simulated: { base: "warning", note: "Sandbox / simulated payment rail. Amber, dashed border + diagonal hatch, label always spelled out." },
  real: { base: "success", note: "A live HSP or HSK transaction. Solid fill (inverse), 'LIVE' dot - never a tint, so it cannot be mistaken for 'cleared'." },
};

// ───────────────────────────── 3. Contrast table ─────────────────────────────
const rows = [];
const pair = (theme, fgName, bgName, need, use) => {
  const t = resolved[theme];
  const ratio = contrast(t[fgName], t[bgName]);
  rows.push({ theme, fgName, bgName, fg: t[fgName], bg: t[bgName], ratio, need, ok: ratio >= need, use });
};
for (const theme of ["dark", "light"]) {
  for (const bg of ["bg", "surface", "surface-raised", "overlay"]) {
    pair(theme, "text", bg, 4.5, "body text");
    pair(theme, "text-muted", bg, 4.5, "secondary text");
    pair(theme, "text-subtle", bg, 4.5, "tertiary text, captions");
    pair(theme, "link", bg, 4.5, "link text");
    pair(theme, "primary-text", bg, 4.5, "accent text / overline");
    pair(theme, "line-control", bg, 3, "input / control border (WCAG 1.4.11)");
    pair(theme, "focus-ring", bg, 3, "focus ring (WCAG 2.4.13 / 1.4.11)");
  }
  pair(theme, "text", "surface-hover", 4.5, "text on hovered row");
  pair(theme, "text-muted", "surface-hover", 4.5, "secondary text on hovered row");
  for (const p of ["primary", "primary-hover", "primary-pressed"]) pair(theme, "on-primary", p, 4.5, `button label on ${p}`);
  pair(theme, "primary", "bg", 3, "primary button boundary against the page (UI)");
  pair(theme, "primary-text", "primary-subtle", 4.5, "text in primary-tinted chip / pending-approval");
  for (const s of ["success", "warning", "danger", "info", "verified"]) {
    pair(theme, s, `${s}-bg`, 4.5, `${s} text in its tinted pill`);
    pair(theme, s, "surface", 4.5, `${s} text/icon on surface`);
    pair(theme, `on-${s}-solid`, `${s}-solid`, 4.5, `label on solid ${s}`);
  }
  pair(theme, "on-danger-solid", "danger-solid-hover", 4.5, "label on danger hover");
  pair(theme, "success-solid", "surface", 3, "real-payment solid pill vs surface (UI)");
}
const fmtRatio = (r) => `${r.toFixed(2)}:1`;
const contrastMd = [
  "| Theme | Foreground | Background | FG hex | BG hex | Ratio | Needs | Result | Used for |",
  "| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |",
  ...rows.map((r) => `| ${r.theme} | \`${r.fgName}\` | \`${r.bgName}\` | \`${r.fg}\` | \`${r.bg}\` | ${fmtRatio(r.ratio)} | ${r.need}:1 | ${r.ok ? "✅ pass" : "❌ FAIL"} | ${r.use} |`),
].join("\n");
const failures = rows.filter((r) => !r.ok);

// ───────────────────────────── 4. Data-visualisation palette ─────────────────────────────
// derived: seeded search (viz-search.mjs) over OKLCH candidates, first series fixed to the brand violet, maximising the
// smallest pairwise OKLab ΔE across normal, protanopia, deuteranopia and tritanopia; every series ≥ 3:1 against its surface.
const viz = {
  dark: [["violet", "#ab91f2"], ["coral", "#d55948"], ["lemon", "#e5e75b"], ["amber", "#e1910d"], ["cyan", "#0797a9"], ["mint", "#93f7c3"]],
  light: [["violet", "#7b57c8"], ["teal", "#0d8c87"], ["crimson", "#a52836"], ["plum", "#78064e"], ["olive", "#95760d"], ["indigo", "#46278f"]],
};
const vizSep = { dark: minSeparation(viz.dark.map((x) => x[1])), light: minSeparation(viz.light.map((x) => x[1])) };
const sequential = ["100", "200", "300", "400", "500", "600", "700"].map((s) => violet[s].hex);
const diverging = [
  ...[600, 400, 200].map((s) => P.amber[s].hex), "#f1f1f3", ...["200", "400", "600"].map((s) => violet[s].hex),
];
const vizRows = ["dark", "light"].map((t) => {
  const against = resolved[t].surface;
  return viz[t].map(([n, h]) => `| ${t} | ${n} | \`${h}\` | ${fmtOklch(h)} | ${fmtRatio(contrast(h, against))} |`).join("\n");
}).join("\n");
const vizMd = [
  "| Theme | Series | Hex | OKLCH | vs surface (≥ 3:1 for graphics) |", "| --- | --- | --- | --- | ---: |", vizRows,
  "",
  `Smallest pairwise OKLab ΔE×100 (≥ 8 = clearly distinguishable; ≥ 5 acceptable with a second cue): dark ${JSON.stringify(vizSep.dark)} · light ${JSON.stringify(vizSep.light)}.`,
  "",
  `Sequential (violet 100→700): ${sequential.map((h) => `\`${h}\``).join(" ")}. Diverging (amber ↔ violet through \`#f1f1f3\`): ${diverging.map((h) => `\`${h}\``).join(" ")}.`,
].join("\n");

// ───────────────────────────── 5. Non-colour tokens ─────────────────────────────
const FONT = {
  display: ["Poppins", "Poppins Fallback", "Pretendard Variable", "Inter", "system-ui", "sans-serif"],
  text: ["Inter", "Inter Fallback", "Pretendard Variable", "system-ui", "-apple-system", "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", "sans-serif"],
  mono: ["ui-monospace", "SFMono-Regular", "JetBrains Mono", "Menlo", "Consolas", "monospace"],
};
// [name, size px, line px, weight, tracking em, family, use]
const TYPE = [
  ["display", 48, 60, 600, -0.02, "display", "About hero (≥ lg); 32/40 below md"],
  ["h1", 32, 40, 600, -0.01, "display", "Page title"],
  ["h2", 24, 32, 500, 0, "display", "Section title"],
  ["h3", 20, 28, 500, 0, "display", "Sub-section, drawer title"],
  ["title", 16, 24, 600, 0, "display", "Card title (replaces the uppercase label)"],
  ["body-lg", 18, 28, 400, 0, "text", "Lead paragraph"],
  ["body", 16, 24, 400, 0, "text", "Default reading text"],
  ["body-sm", 14, 20, 400, 0, "text", "Dense UI text, table cells, form labels"],
  ["caption", 12, 18, 400, 0, "text", "Helper text, timestamps, chips"],
  ["overline", 12, 16, 600, 0.04, "text", "Table headers, field groups (uppercase)"],
  ["kpi", 32, 40, 600, -0.01, "text", "Counter tiles (tabular-nums)"],
  ["amount", 20, 28, 600, 0, "text", "Amounts in drawer and tables (tabular-nums)"],
  ["code", 13, 20, 400, 0, "mono", "Hashes, addresses, JSON"],
];
const SPACE = [0, 1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 120];
const RADIUS = { none: 0, xs: 4, sm: 6, md: 8, lg: 12, xl: 16, "2xl": 24, pill: 9999 };
const SIZE = { "control-sm": 32, "control-md": 40, "control-lg": 48, "header-h": 56, "row-comfortable": 48, "row-compact": 36, "icon-sm": 16, "icon-md": 20, "icon-lg": 24, "target-min": 24 };
const CONTAINER = { content: 1200, wide: 1440, prose: 720, drawer: 460 };
const BREAKPOINT = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };
const DURATION = { instant: 100, fast: 150, base: 200, slow: 300, slower: 500 };
const EASE = { standard: [0.4, 0, 0.2, 1], inout: [0.645, 0.045, 0.355, 1], out: [0, 0, 0.2, 1], in: [0.4, 0, 1, 1] };
const Z = { header: 40, drawer: 50, toast: 60, tooltip: 70 };
const SHADOW = {
  dark: { sm: [[0, 1, 2, 0, 0.4]], md: [[0, 8, 24, 0, 0.45]], lg: [[0, 16, 48, 0, 0.55]] },
  light: { sm: [[0, 1, 2, 0, 0.06]], md: [[0, 8, 24, 0, 0.1]], lg: [[0, 16, 48, 0, 0.16]] },
};
// Hero wash (cookbook §2.4): light = white to a lavender tint (measured gradients on the HashKey pages), dark = a violet glow from the top.
const WASH = {
  light: "linear-gradient(180deg, var(--tp-bg) 0%, var(--tp-surface-hover) 100%)",
  dark: "radial-gradient(ellipse 70% 90% at 50% 0%, color-mix(in oklab, var(--tp-primary) 30%, transparent), transparent 72%)",
};
const DENSITY = {
  comfortable: { "row-h": 48, "cell-py": 12, "control-h": 40, "card-pad": 24, gap: 16 },
  compact: { "row-h": 36, "cell-py": 6, "control-h": 32, "card-pad": 16, gap: 8 },
};

// ───────────────────────────── 6. DTCG JSON ─────────────────────────────
const rgbObj = (hex, alpha = 1) => {
  const c = { colorSpace: "srgb", components: hexToRgb(hex).map((v) => Number((v / 255).toFixed(4))), hex };
  if (alpha !== 1) c.alpha = alpha;
  return c;
};
const px = (v) => ({ value: v, unit: "px" });
const tok = (type, value, desc, ext) => ({ $type: type, $value: value, ...(desc ? { $description: desc } : {}), ...(ext ? { $extensions: { "com.travelpass": ext } } : {}) });

const json = {
  $description: "TravelPass design tokens aligned to the HashKey / HSK Chain visual family. W3C Design Tokens (DTCG 2025.10). Generated by docs/design/tokens/build.mjs - do not edit by hand. Colour values are facts measured from public pages or derived by a stated rule; no HashKey asset or code is included.",
  color: { primitive: {}, theme: { dark: {}, light: {} }, domain: { dark: {}, light: {} }, dataviz: { dark: {}, light: {}, sequential: {}, diverging: {} } },
  font: { family: {}, weight: { regular: tok("fontWeight", 400), medium: tok("fontWeight", 500), semibold: tok("fontWeight", 600), bold: tok("fontWeight", 700) } },
  typography: {}, space: {}, radius: {}, size: {}, container: {}, breakpoint: {}, shadow: { dark: {}, light: {} }, duration: {}, easing: {}, z: {}, density: {},
};
for (const [fam, stops] of Object.entries(P)) {
  json.color.primitive[fam] = {};
  for (const [stop, v] of Object.entries(stops)) json.color.primitive[fam][stop] = tok("color", rgbObj(v.hex), v.ev, { confidence: v.conf, oklch: fmtOklch(v.hex) });
}
for (const theme of ["dark", "light"]) {
  for (const [k, v] of Object.entries(themes[theme])) {
    json.color.theme[theme][k] = typeof v === "string"
      ? tok("color", `{color.primitive.${v}}`)
      : tok("color", rgbObj(resolved[theme][k]), `${v[0]} at ${Math.round(v[1] * 100)} % over ${v[2]} (opaque result)`);
  }
  for (const s of ["success", "warning", "danger", "info", "verified"]) {
    json.color.theme[theme][`${s}-bg`] = tok("color", rgbObj(resolved[theme][`${s}-bg`]), `${s}.500 at ${theme === "dark" ? 14 : 10} % over surface (opaque result)`);
    json.color.theme[theme][`${s}-line`] = tok("color", rgbObj(resolved[theme][`${s}-line`]), `${s}.500 at ${theme === "dark" ? 40 : 35} % over surface (opaque result)`);
  }
  for (const [d, { base, note }] of Object.entries(domain)) {
    const t = resolved[theme];
    const isReal = d === "real";
    const b = base === "primary" ? "primary" : base;
    json.color.domain[theme][d] = {
      fg: tok("color", rgbObj(isReal ? t["on-success-solid"] : t[b === "primary" ? "primary-text" : b]), note),
      bg: tok("color", rgbObj(isReal ? t["success-solid"] : t[b === "primary" ? "primary-subtle" : `${b}-bg`])),
      line: tok("color", rgbObj(isReal ? t["success-solid"] : t[b === "primary" ? "primary-line" : `${b}-line`])),
    };
  }
  viz[theme].forEach(([n, h], i) => { json.color.dataviz[theme][`${i + 1}-${n}`] = tok("color", rgbObj(h)); });
}
sequential.forEach((h, i) => { json.color.dataviz.sequential[i + 1] = tok("color", rgbObj(h)); });
diverging.forEach((h, i) => { json.color.dataviz.diverging[i + 1] = tok("color", rgbObj(h)); });
for (const [k, v] of Object.entries(FONT)) json.font.family[k] = tok("fontFamily", v, k === "display" ? "measured: Poppins on hashkey-exchange + hashkey-global (all text). Used here for headings and UI chrome only." : undefined);
for (const [name, size, line, weight, ls, fam, use] of TYPE) {
  json.typography[name] = tok("typography", { fontFamily: `{font.family.${fam}}`, fontSize: px(size), fontWeight: weight, letterSpacing: { value: ls, unit: "em" }, lineHeight: Number((line / size).toFixed(4)) }, use);
}
for (const s of SPACE) json.space[s] = tok("dimension", px(s));
for (const [k, v] of Object.entries(RADIUS)) json.radius[k] = tok("dimension", px(v));
for (const [k, v] of Object.entries(SIZE)) json.size[k] = tok("dimension", px(v));
for (const [k, v] of Object.entries(CONTAINER)) json.container[k] = tok("dimension", px(v));
for (const [k, v] of Object.entries(BREAKPOINT)) json.breakpoint[k] = tok("dimension", px(v));
for (const [k, v] of Object.entries(DURATION)) json.duration[k] = tok("duration", { value: v, unit: "ms" });
for (const [k, v] of Object.entries(EASE)) json.easing[k] = tok("cubicBezier", v);
for (const [k, v] of Object.entries(Z)) json.z[k] = tok("number", v);
for (const [mode, set] of Object.entries(DENSITY)) {
  json.density[mode] = Object.fromEntries(Object.entries(set).map(([k, v]) => [k, tok("dimension", px(v))]));
}
for (const theme of ["dark", "light"]) {
  for (const [k, layers] of Object.entries(SHADOW[theme])) {
    json.shadow[theme][k] = tok("shadow", layers.map(([x, y, b, s, a]) => ({ color: rgbObj("#000000", a), offsetX: px(x), offsetY: px(y), blur: px(b), spread: px(s) })));
  }
}
out("hashkey-aligned.tokens.json", `${JSON.stringify(json, null, 2)}\n`);

// ───────────────────────────── 7. Tailwind v4 theme.css ─────────────────────────────
const L = [];
const w = (s = "") => L.push(s);
w("/*");
w(" * TravelPass design tokens - Tailwind v4 @theme (generated by docs/design/tokens/build.mjs; do not edit by hand).");
w(" * Copies: docs/design/tokens/theme.css (preview) and apps/web/src/theme.css (imported by styles.css after `@import \"tailwindcss\";`).");
w(" * Tiers: primitives (--color-<hue>-<stop>) → semantic (--tp-* switched by [data-theme]) → Tailwind names (--color-canvas …) → components (--tp-btn-*, --tp-row-*).");
w(" * Values are measured or derived facts (see hashkey-cookbook.md); no HashKey asset or code is used.");
w(" */");
w();
w("@theme {");
w("  /* 1 · Primitives (utilities: bg-violet-600, text-neutral-300 …) */");
w("  --color-*: initial; /* drop Tailwind's default palette so only tokens can be used */");
w("  --color-white: #ffffff;");
w("  --color-black: #000000;");
w("  --color-transparent: transparent;");
w("  --color-current: currentColor;");
for (const [fam, stops] of Object.entries(P)) for (const [s, v] of Object.entries(stops)) w(`  --color-${fam}-${s}: ${v.hex};`);
w();
w("  /* 2 · Type */");
for (const [k, v] of Object.entries(FONT)) w(`  --font-${k === "text" ? "sans" : k}: ${v.map((f) => (/[\s]/.test(f) ? `"${f}"` : f)).join(", ")};`);
for (const [name, size, line, weight, ls] of TYPE) {
  if (name === "code") continue;
  w(`  --text-${name}: ${size / 16}rem;`);
  w(`  --text-${name}--line-height: ${(line / size).toFixed(4).replace(/0+$/, "").replace(/\.$/, "")};`);
  w(`  --text-${name}--letter-spacing: ${ls}em;`);
  w(`  --text-${name}--font-weight: ${weight};`);
}
w("  --text-code: 0.8125rem;");
w("  --text-code--line-height: 1.5385;");
w();
w("  /* 3 · Shape, breakpoints, motion */");
for (const [k, v] of Object.entries(RADIUS)) w(`  --radius-${k}: ${v === 9999 ? "9999px" : `${v / 16}rem`};`);
w("  --breakpoint-*: initial;");
for (const [k, v] of Object.entries(BREAKPOINT)) w(`  --breakpoint-${k}: ${v / 16}rem;`);
for (const [k, v] of Object.entries(EASE)) w(`  --ease-${k}: cubic-bezier(${v.join(", ")});`);
w("  --animate-tp-enter: tp-enter 200ms var(--ease-out) both;");
w("  --animate-tp-pulse: tp-pulse 1.6s var(--ease-inout) infinite;");
w("}");
w();
w("/* 4 · Semantic tokens: one set per theme. Dark is the default; light follows data-theme or, if unset, the OS. */");
const block = (sel, theme) => {
  w(`${sel} {`);
  w(`  color-scheme: ${theme};`);
  for (const k of Object.keys(resolved[theme])) w(`  --tp-${k}: ${resolved[theme][k]};`);
  for (const [d, { base }] of Object.entries(domain)) {
    const t = resolved[theme];
    const isReal = d === "real";
    const b = base;
    w(`  --tp-st-${d}-fg: ${isReal ? t["on-success-solid"] : t[b === "primary" ? "primary-text" : b]};`);
    w(`  --tp-st-${d}-bg: ${isReal ? t["success-solid"] : t[b === "primary" ? "primary-subtle" : `${b}-bg`]};`);
    w(`  --tp-st-${d}-line: ${isReal ? t["success-solid"] : t[b === "primary" ? "primary-line" : `${b}-line`]};`);
  }
  viz[theme].forEach(([n], i) => w(`  --tp-viz-${i + 1}: ${viz[theme][i][1]};`));
  w(`  --tp-wash: ${WASH[theme]};`);
  for (const [k, layers] of Object.entries(SHADOW[theme])) {
    w(`  --tp-shadow-${k}: ${layers.map(([x, y, b, s, a]) => `${x}px ${y}px ${b}px ${s}px rgb(0 0 0 / ${a})`).join(", ")};`);
  }
  w("}");
};
block(":root,\n[data-theme=\"dark\"]", "dark");
w();
block("[data-theme=\"light\"]", "light");
w();
w("@media (prefers-color-scheme: light) {");
w("  :root:not([data-theme]) {");
w("    color-scheme: light;");
for (const k of Object.keys(resolved.light)) w(`    --tp-${k}: ${resolved.light[k]};`);
for (const [d, { base }] of Object.entries(domain)) {
  const t = resolved.light;
  const isReal = d === "real";
  w(`    --tp-st-${d}-fg: ${isReal ? t["on-success-solid"] : t[base === "primary" ? "primary-text" : base]};`);
  w(`    --tp-st-${d}-bg: ${isReal ? t["success-solid"] : t[base === "primary" ? "primary-subtle" : `${base}-bg`]};`);
  w(`    --tp-st-${d}-line: ${isReal ? t["success-solid"] : t[base === "primary" ? "primary-line" : `${base}-line`]};`);
}
viz.light.forEach(([, h], i) => w(`    --tp-viz-${i + 1}: ${h};`));
w(`    --tp-wash: ${WASH.light};`);
for (const [k, layers] of Object.entries(SHADOW.light)) w(`    --tp-shadow-${k}: ${layers.map(([x, y, b, s, a]) => `${x}px ${y}px ${b}px ${s}px rgb(0 0 0 / ${a})`).join(", ")};`);
w("  }");
w("}");
w();
w("/* 5 · Semantic → Tailwind names (inline = resolved at use, so the theme switch needs no rebuild). Utilities: bg-canvas, bg-surface, text-fg, border-line … */");
w("@theme inline {");
const tw = {
  canvas: "bg", surface: "surface", raised: "surface-raised", hover: "surface-hover", overlay: "overlay",
  line: "line", "line-strong": "line-strong", "line-control": "line-control",
  fg: "text", "fg-muted": "text-muted", "fg-subtle": "text-subtle", "fg-disabled": "text-disabled", "fg-inverse": "text-inverse",
  primary: "primary", "primary-hover": "primary-hover", "primary-pressed": "primary-pressed", "on-primary": "on-primary",
  "primary-subtle": "primary-subtle", "primary-line": "primary-line", "primary-fg": "primary-text",
  ring: "focus-ring", link: "link", "link-hover": "link-hover",
  success: "success", "success-bg": "success-bg", "success-line": "success-line", "success-solid": "success-solid", "on-success-solid": "on-success-solid",
  warning: "warning", "warning-bg": "warning-bg", "warning-line": "warning-line", "warning-solid": "warning-solid", "on-warning-solid": "on-warning-solid",
  danger: "danger", "danger-bg": "danger-bg", "danger-line": "danger-line", "danger-solid": "danger-solid", "on-danger-solid": "on-danger-solid", "danger-solid-hover": "danger-solid-hover",
  info: "info", "info-bg": "info-bg", "info-line": "info-line", "info-solid": "info-solid", "on-info-solid": "on-info-solid",
  verified: "verified", "verified-bg": "verified-bg", "verified-line": "verified-line", "verified-solid": "verified-solid", "on-verified-solid": "on-verified-solid",
};
for (const [name, v] of Object.entries(tw)) w(`  --color-${name}: var(--tp-${v});`);
for (const d of Object.keys(domain)) for (const part of ["fg", "bg", "line"]) w(`  --color-st-${d}-${part}: var(--tp-st-${d}-${part});`);
for (let i = 1; i <= 6; i++) w(`  --color-viz-${i}: var(--tp-viz-${i});`);
for (const k of ["sm", "md", "lg"]) w(`  --shadow-${k}: var(--tp-shadow-${k});`);
w("}");
w();
w("/* 6 · Density (data-density on <html> or any container) and component tokens */");
w(":root,\n[data-density=\"comfortable\"] {");
for (const [k, v] of Object.entries(DENSITY.comfortable)) w(`  --tp-${k}: ${v}px;`);
w("}");
w("[data-density=\"compact\"] {");
for (const [k, v] of Object.entries(DENSITY.compact)) w(`  --tp-${k}: ${v}px;`);
w("}");
w(":root {");
w("  --tp-header-h: 56px;");
w("  --tp-content-w: 1200px;");
w("  --tp-wide-w: 1440px;");
w("  --tp-gutter: 16px;");
w("  --tp-dur-fast: 150ms;");
w("  --tp-dur-base: 200ms;");
w("  --tp-dur-slow: 300ms;");
w("  --tp-focus: 0 0 0 2px var(--tp-bg), 0 0 0 4px var(--tp-focus-ring);");
w("  --tp-btn-radius: var(--radius-md);");
w("  --tp-card-radius: var(--radius-lg);");
w("  --tp-chip-radius: var(--radius-sm);");
w("}");
w("@media (min-width: 768px) { :root { --tp-gutter: 32px; } }");
w();
w("@keyframes tp-enter { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }");
w("@keyframes tp-pulse { 0%, 100% { box-shadow: 0 0 0 0 var(--tp-primary-line); } 50% { box-shadow: 0 0 0 6px transparent; } }");
w("@media (prefers-reduced-motion: reduce) {");
w("  *,");
w("  *::before,");
w("  *::after {");
for (const decl of ["animation-duration: 0.01ms", "animation-iteration-count: 1", "transition-duration: 0.01ms", "scroll-behavior: auto"]) {
  w("    /* biome-ignore lint/complexity/noImportantStyles: the reduced-motion override must beat every utility */");
  w(`    ${decl} !important;`);
}
w("  }");
w("}");
w();
w(":lang(ko) { word-break: keep-all; line-height: 1.6; }");
w(".tp-num { font-variant-numeric: tabular-nums; font-feature-settings: \"tnum\"; }");
out("theme.css", `${L.join("\n")}\n`);
// The app imports its own copy (apps/web/src/theme.css). It is linted by Biome, so format it the way the repo does.
const repoRoot = join(here, "..", "..", "..");
const appTheme = join(repoRoot, "apps", "web", "src", "theme.css");
writeFileSync(appTheme, `${L.join("\n")}\n`);
try {
  const biome = join(repoRoot, "node_modules", "@biomejs", "biome", "bin", "biome");
  execFileSync(process.execPath, [biome, "format", "--write", "--line-ending=auto", appTheme], { cwd: repoRoot, stdio: "ignore" });
} catch {
  console.warn("note: could not run Biome; run `pnpm exec biome format --write --line-ending=auto apps/web/src/theme.css`");
}

// ───────────────────────────── 8. Markdown fragments ─────────────────────────────
out("contrast-table.md", `# Contrast table (generated)\n\nWCAG 2.2: text 4.5:1 · large text and UI components/graphics 3:1. Generated by build.mjs.\n\n${contrastMd}\n\n## Data-visualisation palette\n\n${vizMd}\n`);

const stopKeys = (fam) => Object.keys(P[fam]).sort((a, b) => Number(a) - Number(b));
const primitivesMd = Object.keys(P).map((fam) => {
  const lines = [`**${fam}**`, "", "| Stop | Hex | OKLCH | Evidence | Confidence |", "| --- | --- | --- | --- | --- |"];
  for (const s of stopKeys(fam)) {
    const v = P[fam][s];
    lines.push(`| ${s} | \`${v.hex}\` | ${fmtOklch(v.hex)} | ${v.ev} | ${v.conf} |`);
  }
  return lines.join("\n");
}).join("\n\n");
const semanticMd = (() => {
  const names = Object.keys(resolved.dark);
  const refOf = (theme, k) => {
    const v = themes[theme][k];
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return `${v[0]} @ ${Math.round(v[1] * 100)} % over ${v[2]}`;
    return k.endsWith("-bg") ? `${k.replace("-bg", "")} tint 14 %/10 % over surface` : `${k.replace("-line", "")} tint 40 %/35 % over surface`;
  };
  return ["| Token | Dark | Dark hex | Light | Light hex |", "| --- | --- | --- | --- | --- |",
    ...names.map((k) => `| \`${k}\` | ${refOf("dark", k)} | \`${resolved.dark[k]}\` | ${refOf("light", k)} | \`${resolved.light[k]}\` |`)].join("\n");
})();
const domainMd = (() => {
  const lines = ["| Domain state | Meaning and treatment | Dark fg / bg / line | Light fg / bg / line |", "| --- | --- | --- | --- |"];
  for (const [d, { base, note }] of Object.entries(domain)) {
    const cell = (t) => {
      const r = resolved[t];
      const isReal = d === "real";
      const fg = isReal ? r["on-success-solid"] : r[base === "primary" ? "primary-text" : base];
      const bg = isReal ? r["success-solid"] : r[base === "primary" ? "primary-subtle" : `${base}-bg`];
      const ln = isReal ? r["success-solid"] : r[base === "primary" ? "primary-line" : `${base}-line`];
      return `\`${fg}\` / \`${bg}\` / \`${ln}\` (${fmtRatio(contrast(fg, bg))})`;
    };
    lines.push(`| \`${d}\` | ${note} | ${cell("dark")} | ${cell("light")} |`);
  }
  return lines.join("\n");
})();
const domainRows = [];
for (const theme of ["dark", "light"]) {
  for (const [d, { base }] of Object.entries(domain)) {
    const r = resolved[theme];
    const isReal = d === "real";
    const fg = isReal ? r["on-success-solid"] : r[base === "primary" ? "primary-text" : base];
    const bg = isReal ? r["success-solid"] : r[base === "primary" ? "primary-subtle" : `${base}-bg`];
    domainRows.push({ theme, d, ratio: contrast(fg, bg) });
  }
}
const domainFails = domainRows.filter((r) => r.ratio < 4.5);

const gen = { primitives: primitivesMd, semantic: semanticMd, domain: domainMd, contrast: contrastMd, dataviz: vizMd };
const cookbook = join(here, "..", "hashkey-cookbook.md");
if (existsSync(cookbook)) {
  let text = readFileSync(cookbook, "utf8");
  for (const [name, body] of Object.entries(gen)) {
    const re = new RegExp(`(<!-- gen:${name} -->)[\\s\\S]*?(<!-- /gen:${name} -->)`);
    text = text.replace(re, `$1\n${body}\n$2`);
  }
  writeFileSync(cookbook, text);
}

console.log(`primitives: ${Object.keys(P).map((f) => `${f}(${Object.keys(P[f]).length})`).join(" ")}`);
console.log(`contrast pairs: ${rows.length}, failing: ${failures.length}`);
for (const f of failures) console.log(`  FAIL ${f.theme} ${f.fgName} on ${f.bgName}: ${f.fg} / ${f.bg} = ${f.ratio.toFixed(2)} (needs ${f.need})`);
console.log(`domain pills failing 4.5: ${domainFails.length}`);
for (const f of domainFails) console.log(`  FAIL ${f.theme} ${f.d}: ${f.ratio.toFixed(2)}`);
console.log(`dataviz separation: ${JSON.stringify(vizSep)}`);
for (const t of ["dark", "light"]) {
  const lows = viz[t].filter(([, h]) => contrast(h, resolved[t].surface) < 3);
  if (lows.length) console.log(`  dataviz ${t} below 3:1 vs surface: ${lows.map((x) => x[0]).join(", ")}`);
}
