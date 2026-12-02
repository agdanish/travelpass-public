// Colour maths for the design tokens: sRGB <-> OKLCH, WCAG 2.2 contrast, alpha blending, ramp
// generation and a colour-vision-deficiency check. No dependencies. Used by build.mjs.

export const hexToRgb = (hex) => {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h.slice(0, 6);
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
};
export const rgbToHex = (rgb) =>
  `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

const toLin = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLin = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map(toLin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Björn Ottosson's OKLab
export const hexToOklab = (hex) => {
  const [r, g, b] = hexToRgb(hex).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const oklabToLinear = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};
export const hexToOklch = (hex) => {
  const [L, a, b] = hexToOklab(hex);
  const C = Math.hypot(a, b);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return [L, C, C < 1e-4 ? 0 : (h + 360) % 360];
};
const inGamut = (lin) => lin.every((v) => v >= -0.0005 && v <= 1.0005);
export const oklchToHex = ([L, C, h]) => {
  let c = C;
  const rad = (h * Math.PI) / 180;
  for (let i = 0; i < 80; i++) {
    const lin = oklabToLinear([L, c * Math.cos(rad), c * Math.sin(rad)]);
    if (inGamut(lin)) return rgbToHex(lin.map(fromLin));
    c *= 0.96;
  }
  return rgbToHex(oklabToLinear([L, 0, 0]).map(fromLin));
};
export const fmtOklch = (hex) => {
  const [L, C, h] = hexToOklch(hex);
  return `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${h.toFixed(0)})`;
};

// Composite `fg` at `alpha` over opaque `bg`; returns an opaque hex.
export const over = (fg, alpha, bg) => {
  const f = hexToRgb(fg);
  const b = hexToRgb(bg);
  return rgbToHex(f.map((v, i) => v * alpha + b[i] * (1 - alpha)));
};

// Mix two hex colours in OKLCH (shorter hue arc).
export const mixOklch = (a, b, t) => {
  const [L1, C1, h1] = hexToOklch(a);
  const [L2, C2, h2] = hexToOklch(b);
  let dh = h2 - h1;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return oklchToHex([L1 + (L2 - L1) * t, C1 + (C2 - C1) * t, (h1 + dh * t + 360) % 360]);
};

export const STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const ABOVE = { 400: 0.25, 300: 0.5, 200: 0.72, 100: 0.88, 50: 0.96 };
const BELOW = { 600: 0.2, 700: 0.4, 800: 0.6, 900: 0.78, 950: 0.9 };

/** 50..950 ramp around an anchor at 500 (hue kept, lightness stepped, chroma tapered). */
export const ramp = (anchor500) => {
  const [a, c, h] = hexToOklch(anchor500);
  const out = { 500: anchor500 };
  for (const [stop, t] of Object.entries(ABOVE)) out[stop] = oklchToHex([a + (0.975 - a) * t, c * (1 - 0.85 * t), h]);
  for (const [stop, t] of Object.entries(BELOW)) out[stop] = oklchToHex([a + (0.2 - a) * t, c * (1 - 0.35 * t), h]);
  return out;
};

// Colour-vision-deficiency simulation (Machado et al. 2009, severity 1.0), linear RGB.
const CVD = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
export const simulate = (hex, kind) => {
  const lin = hexToRgb(hex).map(toLin);
  const m = CVD[kind];
  return rgbToHex(m.map((row) => fromLin(Math.min(1, Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])))));
};
const deltaE = (a, b) => {
  const [L1, a1, b1] = hexToOklab(a);
  const [L2, a2, b2] = hexToOklab(b);
  return Math.hypot(L1 - L2, a1 - a2, b1 - b2) * 100; // OKLab ΔE ×100 (JND ≈ 2)
};
/** Smallest pairwise OKLab ΔE of a palette under normal vision and each CVD type. */
export const minSeparation = (palette) => {
  const result = {};
  for (const kind of ["normal", "protan", "deutan", "tritan"]) {
    const cols = palette.map((p) => (kind === "normal" ? p : simulate(p, kind)));
    let min = Number.POSITIVE_INFINITY;
    for (let i = 0; i < cols.length; i++)
      for (let j = i + 1; j < cols.length; j++) min = Math.min(min, deltaE(cols[i], cols[j]));
    result[kind] = Number(min.toFixed(1));
  }
  return result;
};
