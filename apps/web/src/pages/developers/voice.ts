/**
 * The equaliser of the Developers scene (template "Vocari"): a matrix of square dots that "talks". It is decoration only: there
 * is no audio and nothing is measured. The picture is a pure function of time, so any moment can be drawn on its own (the calm
 * version is a single frame) and a loop only has to keep a clock. Phrases last 1.6 to 2.8 s with pauses of 0.2 to 0.5 s,
 * syllables beat about six times a second, and each phrase ripples out from the head, so the far columns follow a moment later.
 */

/** A small integer hash in [0, 1): the same input always gives the same number. */
const hash = (n: number): number => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

const smooth = (v: number): number => {
  const c = Math.min(1, Math.max(0, v));
  return c * c * (3 - 2 * c);
};

type Phrase = { at: number; len: number; amp: number; ph: number };

function buildPhrases(count: number): { phrases: Phrase[]; cycle: number } {
  const phrases: Phrase[] = [];
  let at = 0.5;
  for (let i = 0; i < count; i++) {
    const len = 1.6 + hash(i * 4 + 1) * 1.2;
    phrases.push({ at, len, amp: 0.72 + hash(i * 4 + 2) * 0.28, ph: hash(i * 4 + 3) * Math.PI });
    at += len + 0.2 + hash(i * 4 + 4) * 0.3;
  }
  return { phrases, cycle: at };
}

const { phrases: PHRASES, cycle: CYCLE } = buildPhrases(14);

/** How loud the voice is at the head at time `t` (seconds), from 0 (a pause) to 1. */
export function envelope(t: number): number {
  const u = ((t % CYCLE) + CYCLE) % CYCLE;
  for (const p of PHRASES) {
    if (u < p.at || u >= p.at + p.len) continue;
    const x = (u - p.at) / p.len;
    const edge = smooth(Math.min(x / 0.1, (1 - x) / 0.18));
    const syllable = 0.34 + 0.66 * Math.abs(Math.sin(Math.PI * 6 * u + p.ph)) ** 0.7;
    const swell = 0.82 + 0.18 * Math.sin(Math.PI * 3 * x + p.ph);
    return p.amp * edge * syllable * swell;
  }
  return 0.04;
}

/** The frame the calm version shows: a moment in the middle of a phrase. */
export const CALM_TIME = 1.42;

export type Grid = {
  width: number;
  cols: number;
  rows: number;
  pitch: number;
  dot: number;
  left: number;
  headX: number;
};

/** The dot matrix that fits a canvas of the given size (CSS pixels); `head` is where the head is, as a share of the width. */
export function gridFor(width: number, height: number, head = 0.54): Grid {
  const pitch = Math.max(7, Math.min(16, Math.round(Math.min(width / 105, height / 22))));
  const cols = Math.max(8, Math.floor(width / pitch));
  return {
    width,
    cols,
    rows: Math.max(4, Math.floor(height / pitch)),
    pitch,
    dot: Math.max(4, Math.round(pitch * 0.62)),
    left: (width - cols * pitch) / 2,
    headX: width * head,
  };
}

const PALE = [220, 255, 249];
const TEAL = [45, 212, 191];
/** Lit-dot colours from the baseline (pale) up to the top (teal, a little fainter). */
const ramp = (rows: number): string[] =>
  Array.from({ length: rows }, (_, r) => {
    const k = rows > 1 ? r / (rows - 1) : 0;
    const c = PALE.map((v, i) => Math.round(v + (TEAL[i] - v) * smooth(k * 1.25)));
    return `rgb(${c[0]} ${c[1]} ${c[2]} / ${(1 - 0.45 * k).toFixed(2)})`;
  });

let rampCache: { rows: number; css: string[] } | null = null;
const colours = (rows: number): string[] => {
  if (!rampCache || rampCache.rows !== rows) rampCache = { rows, css: ramp(rows) };
  return rampCache.css;
};

/** How many dots column `col` lights at time `t`, and how many extra sparkles sit above it (up to four). */
export function column(grid: Grid, col: number, t: number): { lit: number; extra: number } {
  const x = grid.left + (col + 0.5) * grid.pitch;
  const d = Math.abs(x - grid.headX) / Math.max(grid.headX, grid.width - grid.headX);
  const wave = t - d * 0.32;
  const e = envelope(wave);
  const frame = Math.floor(wave * 16);
  const jitter = hash(Math.imul(col, 7919) + Math.imul(frame, 104729));
  const profile = 0.16 + 0.84 * Math.exp(-(d * d) / 0.32);
  const level = Math.min(1, e * profile * (0.55 + 0.45 * jitter) * 1.25);
  const spark = hash(Math.imul(col, 31) + Math.imul(Math.floor(wave * 9), 977) + 5);
  return { lit: Math.round(level * grid.rows), extra: e > 0.5 ? Math.floor(spark * 5) : 0 };
}

/**
 * Draws one frame: every cell of the matrix as a faint square, the lit ones in colour. `dpr` is the canvas's pixel ratio; squares
 * are snapped to whole device pixels so they stay crisp. Returns the voice level at the head, for the pulse on the card.
 */
export function drawVoice(g: CanvasRenderingContext2D, grid: Grid, t: number, dpr: number): number {
  const { cols, rows, pitch, dot, left } = grid;
  const w = g.canvas.width / dpr;
  const h = g.canvas.height / dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const size = Math.max(1, Math.round(dot * dpr)) / dpr;
  const css = colours(rows);
  const top = h - rows * pitch;
  const gap = (pitch - dot) / 2;
  const xs = Array.from({ length: cols }, (_, c) => snap(left + c * pitch + gap));
  const lit = new Array<number>(cols);
  const extra = new Array<number>(cols);
  for (let c = 0; c < cols; c++) {
    const k = column(grid, c, t);
    lit[c] = k.lit;
    extra[c] = k.extra;
  }

  g.fillStyle = "rgb(120 255 238)";
  for (let r = 0; r < rows; r++) {
    const y = snap(top + (rows - 1 - r) * pitch + gap);
    // the unlit matrix fades out towards the top, so its upper edge dissolves into the sky
    g.globalAlpha = 0.095 * (1 - r / rows) ** 1.4;
    for (let c = 0; c < cols; c++) g.fillRect(xs[c], y, size, size);
  }
  for (let r = 0; r < rows; r++) {
    const y = snap(top + (rows - 1 - r) * pitch + gap);
    g.fillStyle = css[r];
    g.globalAlpha = 1;
    for (let c = 0; c < cols; c++) if (r < lit[c]) g.fillRect(xs[c], y, size, size);
    g.globalAlpha = 0.38;
    for (let c = 0; c < cols; c++) if (r >= lit[c] && r < lit[c] + extra[c]) g.fillRect(xs[c], y, size, size);
  }
  g.globalAlpha = 1;
  return envelope(t);
}
