/**
 * Verify scene engine: a robot camera-eye drawn as a grid of monospace characters on a canvas (template "UNIT/0 loader",
 * recoloured). The shutters open, the eye looks around, blinks once, zooms in, the iris morphs into a four-point star,
 * sparkles bloom, and the whole picture falls apart into pixels from every sparkle outward.
 * Two ways to play it: `intro()` runs the whole timeline once; `verify()` wakes the eye and keeps it looking around until
 * `finish(tint)` lets the rest play, so the animation is the waiting time of a real lookup (the star takes the verdict colour).
 * The template text stops before the star, the sparkles and the break-up; those are designed from its timeline table.
 */
export type Tint = "ok" | "warn" | "bad";
export type EyeEvents = { onLoaded?: () => void; onDone?: () => void };
export type EyeHandle = {
  resize(): void;
  intro(): void;
  verify(): void;
  finish(tint: Tint): void;
  skip(): void;
  stop(): void;
  dispose(): void;
  readonly running: boolean;
};

const CELL_W = 8;
const CELL_H = 12;
const RAMP = " .`-':,_^=;><+!rc*/z?sLTv)J7(|Fi{C}fI31tlu[neoZ5Yxjya]2ESwqkP6h9d4VpOGbUAKXHm8RD#$Bg0MNWQ%&@";
const LAST = RAMP.length - 1;
const BG = "#07070a";
const CREAM = "#ecebf4";
const ACCENTS = ["#9b6df5", "#2dd4bf", "#f5a524", "#f06565"];
const TINT_INDEX: Record<Tint, number> = { ok: 1, warn: 2, bad: 3 };
const CREAM_ROW = 4;

// Timeline, seconds at speed 1.
const T_OPEN = 0.5;
const D_OPEN = 1.0;
const T_LOOK = 1.5;
const D_LOOK = 2.0;
const T_ZOOM = 3.5;
const D_ZOOM = 1.3;
const T_MORPH = 4.215;
const D_MORPH = 1.2;
const T_SPARK = 4.935;
const D_SPARK = 1.3;
const T_DIS = 6.235;
const D_DIS = 1.3;
const LIFE = 0.55;

const GAZE: [number, number, number][] = [
  [0, 0, 0],
  [0.12, 0, 0],
  [0.24, -0.42, 0.02],
  [0.4, -0.42, 0.02],
  [0.5, 0.38, -0.04],
  [0.64, 0.38, -0.04],
  [0.74, -0.12, -0.16],
  [0.86, -0.12, -0.16],
  [1, 0, 0],
];

type RGB = [number, number, number];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const inOut = (x: number) => {
  const v = clamp01(x);
  return v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2;
};
const outBack = (x: number) => {
  const v = clamp01(x);
  return 1 + 2.70158 * (v - 1) ** 3 + 1.70158 * (v - 1) ** 2;
};
const hex = (h: string): RGB => [
  Number.parseInt(h.slice(1, 3), 16),
  Number.parseInt(h.slice(3, 5), 16),
  Number.parseInt(h.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

/** 16 colours across the stops, linear in RGB. */
function ramp(stops: RGB[]): string[] {
  return Array.from({ length: 16 }, (_, i) => {
    const f = (i / 15) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(f));
    const c = mix(stops[k] as RGB, stops[k + 1] as RGB, f - k).map(Math.round);
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  });
}

function hash(i: number, k: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Periodic value noise of an angle with `cells` cells around the circle. */
function angNoise(a: number, cells: number, seed: number): number {
  const f = ((a / (Math.PI * 2) + 1) % 1) * cells;
  const i = Math.floor(f);
  const u = f - i;
  const s = u * u * (3 - 2 * u);
  return lerp(hash(i % cells, seed), hash((i + 1) % cells, seed), s);
}

type Frame = {
  cx: number;
  cy: number;
  U: number;
  gx: number;
  gy: number;
  topEdge: number;
  botEdge: number;
  morph: number;
  spark: number;
  accent: number;
  t: number;
};
type Out = { b: number; pos: number; row: number };

/** One cell of the picture: brightness, ramp position and colour ramp, from eye-space geometry (housing half-width = 1). */
function sample(px: number, py: number, f: Frame, o: Out): void {
  const ex = (px - f.cx) / f.U;
  const ey = (py - f.cy) / f.U;
  const r = Math.hypot(ex, ey);
  const house = 1 - f.morph;
  o.b = 0;
  o.pos = 0;
  o.row = CREAM_ROW;

  if (house > 0.001) {
    const ax = Math.abs(ex);
    const inSocket = r < 0.6;
    const top = ey < f.topEdge && (inSocket || (ey > f.topEdge - 0.17 && ax < 0.64));
    const bottom = ey > f.botEdge && (inSocket || (ey < f.botEdge + 0.17 && ax < 0.64));
    if (top || bottom) {
      const edge = top ? f.topEdge : f.botEdge;
      let b = Math.floor(ey / 0.042) & 1 ? 0.7 : 0.95;
      let pos = 0.56;
      if (Math.abs(ey - edge) < 0.025) {
        b += 0.25;
        pos += 0.15;
      }
      b *= 1 - 0.3 * (Math.min(ax, 0.64) / 0.64) ** 4;
      o.b = b * house;
      o.pos = pos;
      o.row = 0;
      return;
    }
  }

  // Iris, pupil and catchlights; the iris becomes a four-point star as `morph` rises (superellipse exponent 2 to 0.55).
  const dx = ex - f.gx * 0.5;
  const dy = ey - f.gy * 0.5;
  const n = lerp(2, 0.55, f.morph);
  const rho = n === 2 ? Math.hypot(dx, dy) : (Math.abs(dx) ** n + Math.abs(dy) ** n) ** (1 / n);
  const irisR = 0.47 * (1 + 0.1 * f.morph);
  if (rho < irisR && r < lerp(0.6, 3, f.morph)) {
    const rr = rho / irisR;
    const k = 1 - f.morph;
    const ang = Math.atan2(dy, dx);
    const rings = 0.5 + 0.5 * Math.cos(rr * 9 * Math.PI);
    const fibres = angNoise(ang, 24, 1) * 0.5 + angNoise(ang, 48, 2) * 0.3 + angNoise(ang, 96, 3) * 0.2;
    const collarette = 0.25 * Math.exp(-(((rr - 0.6) / 0.06) ** 2));
    const limbal = rr > 0.9 ? 0.55 : 1;
    const near = rr < 0.5 ? 0.9 : 1;
    const light = 1 + 0.15 * (dy / irisR);
    const shadow = ey > f.topEdge ? 0.55 * Math.exp(-(ey - f.topEdge) / 0.12) : 0.55;
    let b = (0.74 + (0.22 * rings + 0.12 * fibres + collarette) * k) * limbal * near * light * (1 - shadow * k);
    let pos = 0.58 + 0.2 * (1 - rr) + 0.08 * rings * k;
    if (f.morph > 0) {
      // the star glows from its centre and goes to white while the sparkles bloom
      b = lerp(b, 0.55 + 0.45 * (1 - rr) ** 0.6, f.morph);
      b = lerp(b, 1, f.spark * 0.85);
      pos = lerp(pos, 0.78 + 0.22 * (1 - rr), f.morph);
      pos = lerp(pos, 1, f.spark);
    }
    if (rr < 0.39 * (1 + 0.05 * Math.sin(f.t * 1.6)) * k) {
      if (
        Math.hypot(dx / irisR + 0.22, dy / irisR + 0.24) < 0.1 ||
        Math.hypot(dx / irisR - 0.18, dy / irisR - 0.2) < 0.045
      ) {
        o.b = 1;
        o.pos = 1;
        o.row = CREAM_ROW;
      } else {
        o.b = 0.02;
        o.pos = 0.1;
        o.row = f.accent;
      }
      return;
    }
    o.b = b;
    o.pos = pos;
    o.row = f.accent;
    return;
  }

  if (house <= 0.001) return;

  if (r < 0.6) {
    const glow = Math.exp(-(((r - 0.6) / 0.03) ** 2));
    const under = ey > f.topEdge ? 1 - 0.5 * Math.exp(-(ey - f.topEdge) / 0.1) : 0.5;
    o.b = (0.13 + 0.45 * glow) * under * house;
    o.pos = 0.12 + 0.3 * (r / 0.6);
    o.row = 0;
    return;
  }
  if (r < 0.67) {
    o.b = 0.22 * house;
    o.pos = 0.08;
    o.row = 0;
    return;
  }
  const bd = Math.hypot(Math.abs(Math.abs(ex) - 0.82), Math.abs(Math.abs(ey) - 0.47));
  if (bd < 0.055) {
    o.b = (bd < 0.025 ? 0.85 : 0.2) * house;
    o.pos = bd < 0.025 ? 0.9 : 0.25;
    return;
  }
  const q = Math.abs(ex) ** 4 + (Math.abs(ey) / 0.74) ** 4;
  if (q < 1) {
    const dome = 1 - 0.32 * q * q;
    const lit = 1 - 0.12 * ey;
    const seam = Math.abs(Math.abs(ex) - 0.74) < 0.012 ? 0.45 : 1;
    const outline = q > 0.92 ? 0.55 : 1;
    o.b = 0.95 * dome * lit * seam * outline * house;
    o.pos = 0.6 + 0.2 * dome;
  }
}

type Spark = { x: number; y: number; size: number; start: number; speed: number; phase: number };

export function createEye(canvas: HTMLCanvasElement, events: EyeEvents = {}): EyeHandle {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  let dpr = 1;
  let W = 0;
  let H = 0;
  let cols = 0;
  let rows = 0;
  let atlas: HTMLCanvasElement | null = null;
  let chars = new Uint8Array(0);
  let rowSel = new Uint8Array(0);
  let alpha = new Float32Array(0);
  let appear = new Float32Array(0);
  let dust = new Float32Array(0);
  let dT = new Float32Array(0);
  let dVX = new Float32Array(0);
  let dVY = new Float32Array(0);
  let sparks: Spark[] = [];
  // Cells already on the canvas (character, colour row, quantised alpha), so the first part of the timeline repaints only
  // the cells that changed; zoom, star, sparkles and break-up change everything and repaint the whole grid.
  let prevCi = new Uint8Array(0);
  let prevRow = new Uint8Array(0);
  let prevA = new Uint8Array(0);
  let mode: "none" | "dirty" | "full" = "none";

  let raf = 0;
  let last = 0;
  let t = 0;
  let speed = 1;
  let hold = false;
  let finished = true;
  let accent = 0;
  let loaded = false;
  let frozen = false;
  let running = false;
  // dispose() is final: a late intro() or verify() from a stale effect must not begin a new loop
  let disposed = false;
  const out: Out = { b: 0, pos: 0, row: 0 };

  function buildAtlas() {
    const a = document.createElement("canvas");
    const cw = CELL_W * dpr;
    const ch = CELL_H * dpr;
    a.width = RAMP.length * cw;
    a.height = 5 * 16 * ch;
    const g = a.getContext("2d") as CanvasRenderingContext2D;
    const bg = hex(BG);
    const sets: string[][] = ACCENTS.map((c) => {
      const ac = hex(c);
      return ramp([mix(ac, bg, 0.8), mix(ac, BLACK, 0.38), ac, mix(ac, WHITE, 0.5), WHITE]);
    });
    const cream = hex(CREAM);
    sets.push(ramp([mix(hex(ACCENTS[0] as string), bg, 0.8), mix(cream, bg, 0.62), cream, WHITE]));
    g.font = `600 ${11 * dpr}px ui-monospace, Menlo, Consolas, monospace`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    sets.forEach((colors, s) => {
      colors.forEach((col, step) => {
        g.fillStyle = col;
        for (let c = 1; c < RAMP.length; c++) {
          g.fillText(RAMP[c] as string, c * cw + cw / 2, (s * 16 + step) * ch + ch / 2 + dpr * 0.5);
        }
      });
    });
    atlas = a;
  }

  function layout() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    const d = Math.min(2, window.devicePixelRatio || 1);
    if (d !== dpr || !atlas) {
      dpr = d;
      buildAtlas();
    }
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    cols = Math.ceil(W / CELL_W);
    rows = Math.ceil(H / CELL_H);
    const n = cols * rows;
    chars = new Uint8Array(n);
    rowSel = new Uint8Array(n);
    alpha = new Float32Array(n);
    appear = new Float32Array(n);
    dust = new Float32Array(n);
    dT = new Float32Array(n);
    dVX = new Float32Array(n);
    dVY = new Float32Array(n);
    prevCi = new Uint8Array(n);
    prevRow = new Uint8Array(n);
    prevA = new Uint8Array(n);
    mode = "none";
    for (let i = 0; i < n; i++) {
      appear[i] = hash(i, 7) * 0.33 + (Math.floor(i / cols) / rows) * 0.12;
      dust[i] = hash(i, 11) < 0.4 ? 0.03 + hash(i, 13) * 0.1 : 0;
    }
    const count = Math.max(12, Math.min(34, Math.round((W * H) / 40000)));
    sparks = Array.from({ length: count }, (_, i) => ({
      x: hash(i, 21) * W,
      y: hash(i, 22) * H,
      size: 14 + hash(i, 23) * 34,
      start: hash(i, 24) * 0.55,
      speed: 3 + hash(i, 25) * 5,
      phase: hash(i, 26) * 6.28,
    }));
  }

  function frame(): Frame {
    const lt = (t - T_LOOK) / D_LOOK;
    let gx = 0;
    let gy = 0;
    if (lt > 0 && lt < 1) {
      for (let i = 0; i < GAZE.length - 1; i++) {
        const a = GAZE[i] as [number, number, number];
        const b = GAZE[i + 1] as [number, number, number];
        if (lt >= a[0] && lt <= b[0]) {
          const u = inOut((lt - a[0]) / (b[0] - a[0]));
          gx = lerp(a[1], b[1], u);
          gy = lerp(a[2], b[2], u);
          break;
        }
      }
    }
    let open = t < T_OPEN ? 0.04 : lerp(0.04, 1, inOut((t - T_OPEN) / D_OPEN));
    const bp = (t - (T_LOOK + 0.45 * D_LOOK)) / 0.24;
    if (bp > 0 && bp < 1) open *= 1 - 0.97 * Math.sin(Math.PI * bp);
    const morph = inOut((t - T_MORPH) / D_MORPH);
    return {
      cx: W / 2,
      cy: H / 2,
      U: Math.min(W * 0.37, H * 0.6) * lerp(1, 1.9, inOut((t - T_ZOOM) / D_ZOOM)),
      gx,
      gy,
      topEdge: -(0.5 + 0.06 * -gy) * open,
      botEdge: 0.5 * open,
      morph,
      spark: inOut((t - T_SPARK) / D_SPARK),
      accent: morph > 0.02 ? accent : 0,
      t,
    };
  }

  function drawSparks(fade: number) {
    const sp = clamp01((t - T_SPARK) / D_SPARK);
    if (sp <= 0 || fade <= 0) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const tint = ACCENTS[accent] as string;
    for (const s of sparks) {
      const u = clamp01((sp - s.start) / 0.45);
      if (u <= 0) continue;
      ctx.globalAlpha = u * (0.55 + 0.45 * Math.sin(t * s.speed + s.phase)) * fade;
      ctx.fillStyle = s.size > 30 ? tint : CREAM;
      ctx.font = `${Math.max(1, s.size * outBack(u))}px system-ui, "Segoe UI Symbol", sans-serif`;
      ctx.fillText("\u2726", s.x, s.y);
    }
    ctx.restore();
  }

  function paintCells(dissolving: boolean, td: number) {
    if (!atlas) return;
    const cw = CELL_W * dpr;
    const ch = CELL_H * dpr;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i] as number;
      if (!c) continue;
      const col = i % cols;
      let a = alpha[i] as number;
      let x = col * CELL_W;
      let y = ((i - col) / cols) * CELL_H;
      if (dissolving) {
        const p = (td - (dT[i] as number)) / LIFE;
        if (p >= 1) continue;
        if (p > 0) {
          x += (dVX[i] as number) * p;
          y += (dVY[i] as number) * p + 90 * p * p;
          a *= 1 - p;
        }
      }
      ctx.globalAlpha = a;
      ctx.drawImage(atlas, c * cw, (rowSel[i] as number) * ch, cw, ch, x * dpr, y * dpr, cw, ch);
    }
    ctx.globalAlpha = 1;
  }

  /** Repaints only the cells whose character, colour or alpha changed since the last frame. */
  function paintDirty() {
    if (!atlas) return;
    const cw = CELL_W * dpr;
    const ch = CELL_H * dpr;
    if (mode !== "dirty") {
      clear();
      prevCi.fill(255);
      mode = "dirty";
    }
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i] as number;
      const rs = rowSel[i] as number;
      const aq = Math.round((alpha[i] as number) * 63);
      if (c === prevCi[i] && rs === prevRow[i] && aq === prevA[i]) continue;
      prevCi[i] = c;
      prevRow[i] = rs;
      prevA[i] = aq;
      const col = i % cols;
      const x = col * cw;
      const y = ((i - col) / cols) * ch;
      ctx.clearRect(x, y, cw, ch);
      if (c) {
        ctx.globalAlpha = aq / 63;
        ctx.drawImage(atlas, c * cw, rs * ch, cw, ch, x, y, cw, ch);
      }
    }
    ctx.globalAlpha = 1;
  }

  function fill() {
    const f = frame();
    const dim = f.spark > 0 ? 0.5 : 1;
    const flick = t * 12;
    for (let i = 0; i < chars.length; i++) {
      const col = i % cols;
      const row = (i - col) / cols;
      sample(col * CELL_W + CELL_W / 2, row * CELL_H + CELL_H / 2, f, out);
      let b = out.b;
      let pos = out.pos;
      let rowIdx = out.row;
      if (b <= 0) {
        const d = dust[i] as number;
        if (!d) {
          chars[i] = 0;
          alpha[i] = 0;
          continue;
        }
        b = d * dim;
        pos = 0.05;
        rowIdx = CREAM_ROW;
      }
      // Each cell re-rolls its flicker 12 times a second, in one of five phases, so a frame repaints a fifth of them.
      b = clamp01(b + (hash(i, Math.floor(flick + (i % 5) * 0.2) + 100) - 0.5) * 0.16);
      if (row & 1) b *= 0.84;
      const ci = Math.round(b * LAST);
      if (ci <= 0) {
        chars[i] = 0;
        alpha[i] = 0;
        continue;
      }
      chars[i] = ci;
      rowSel[i] = rowIdx * 16 + Math.round(clamp01(pos) * 15);
      alpha[i] = clamp01((t - (appear[i] as number)) / 0.15) * (0.3 + 0.7 * b);
    }
  }

  function startDissolve() {
    frozen = true;
    canvas.classList.add("is-dissolving");
    const reach = Math.hypot(W, H) * 0.5;
    for (let i = 0; i < chars.length; i++) {
      const col = i % cols;
      const px = col * CELL_W + CELL_W / 2;
      const py = ((i - col) / cols) * CELL_H + CELL_H / 2;
      let best = 1e9;
      let bx = 0;
      let by = 0;
      for (const s of sparks) {
        const d = Math.hypot(px - s.x, py - s.y);
        if (d < best) {
          best = d;
          bx = px - s.x;
          by = py - s.y;
        }
      }
      const len = Math.hypot(bx, by) || 1;
      const v = 50 + hash(i, 32) * 170;
      dT[i] = clamp01(best / reach) * 0.55 + hash(i, 31) * 0.2;
      dVX[i] = (bx / len) * v + (hash(i, 33) - 0.5) * 60;
      dVY[i] = (by / len) * v + (hash(i, 34) - 0.5) * 60;
    }
  }

  function clear() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function tick(now: number) {
    if (!running) return;
    t += Math.min(0.1, (now - last) / 1000) * speed;
    last = now;
    if (hold && !finished && t >= T_ZOOM) t -= D_LOOK;
    if (t < T_DIS) {
      fill();
      if (t < T_ZOOM) paintDirty();
      else {
        mode = "full";
        clear();
        paintCells(false, 0);
        drawSparks(1);
      }
    } else {
      mode = "full";
      clear();
      if (!frozen) startDissolve();
      const td = t - T_DIS;
      if (!loaded && td >= D_DIS * 0.25) {
        loaded = true;
        events.onLoaded?.();
      }
      paintCells(true, td);
      drawSparks(clamp01(1 - td / 0.6));
      if (td >= D_DIS) {
        running = false;
        clear();
        canvas.classList.remove("is-dissolving");
        events.onDone?.();
        return;
      }
    }
    raf = requestAnimationFrame(tick);
  }

  function begin(from: number, sp: number, h: boolean) {
    if (disposed) return;
    cancelAnimationFrame(raf);
    layout();
    t = from;
    speed = sp;
    hold = h;
    finished = !h;
    accent = 0;
    loaded = false;
    frozen = false;
    running = true;
    last = performance.now();
    canvas.classList.remove("is-dissolving");
    raf = requestAnimationFrame(tick);
  }

  return {
    resize() {
      if (running && !frozen) layout();
    },
    intro() {
      begin(0, 1, false);
    },
    verify() {
      begin(1.0, 1.8, true);
    },
    finish(tint) {
      accent = TINT_INDEX[tint];
      finished = true;
    },
    skip() {
      if (running && finished && t < T_DIS) t = T_DIS;
    },
    stop() {
      if (!running) return;
      running = false;
      cancelAnimationFrame(raf);
      clear();
      canvas.classList.remove("is-dissolving");
    },
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(raf);
      atlas = null;
    },
    get running() {
      return running;
    },
  };
}
