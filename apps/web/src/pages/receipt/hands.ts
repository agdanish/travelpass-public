/**
 * Kindred hands scene engine: two hands reach toward each other, drawn live as a halftone of horizontal scanline rows of
 * dots on a <canvas> (not a video). The luminance source is a self-hosted photo sheet of four isolated hands; the hands
 * drift, roll and breathe, and each periodically glitch-dissolves dot by dot into a second pose and back (a 20 s loop).
 */
export type HandsHandle = {
  /** Draws one frame at time t seconds (used for the static frame and by the loop). */
  draw(t: number): void;
  start(): void;
  stop(): void;
  setInk(color: string): void;
  resize(): void;
  dispose(): void;
};

const LOOP = 20;
const LEVELS = [0, 0.26, 0.52, 0.78, 1];
// Sheet layout (fractions of the sheet): [x, y, w, h]. Pose A points (LA + RA), pose B is open (LB + RB).
const SRC = {
  LA: [0, 0.06, 0.47, 0.4],
  RA: [0.53, 0.06, 0.47, 0.4],
  LB: [0, 0.55, 0.47, 0.4],
  RB: [0.53, 0.55, 0.47, 0.4],
} as const;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const fract = (v: number) => v - Math.floor(v);
const hash = (a: number, b: number) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
const mixAt = (t: number, on: number, off: number, dur: number) =>
  smooth(on, on + dur, t) * (1 - smooth(off, off + dur, t));

export function createHands(
  canvas: HTMLCanvasElement,
  sheet: HTMLImageElement,
  opts: { portrait: () => boolean },
): HandsHandle {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  let ink = "#111";
  let W = 1;
  let H = 1;
  let DPR = 1;
  let step = 7;
  let rowStep = 14;
  let cols = 1;
  let rows = 1;
  let raf = 0;
  let running = false;
  // dispose() is final: a late start() from a stale effect must not begin a new loop
  let disposed = false;
  let t0 = 0;
  let offset = 0;

  // Four pre-downscaled tiles, one 420 px wide canvas per hand.
  const tiles = Object.fromEntries(
    (Object.keys(SRC) as (keyof typeof SRC)[]).map((k) => {
      const [x, y, w, h] = SRC[k];
      const sw = sheet.naturalWidth * w;
      const sh = sheet.naturalHeight * h;
      const c = document.createElement("canvas");
      c.width = 420;
      c.height = Math.round((420 * sh) / sw);
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.imageSmoothingQuality = "high";
      g.drawImage(sheet, sheet.naturalWidth * x, sheet.naturalHeight * y, sw, sh, 0, 0, c.width, c.height);
      return [k, c];
    }),
  ) as Record<keyof typeof SRC, HTMLCanvasElement>;
  const aspect = (SRC.LA[3] * sheet.naturalHeight) / (SRC.LA[2] * sheet.naturalWidth);

  const field = () => {
    const c = document.createElement("canvas");
    return { c, g: c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D };
  };
  const fA = field();
  const fB = field();

  const resize = () => {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    step = Math.max(5, W / 205);
    rowStep = step * 2.05;
    cols = Math.ceil(W / step);
    rows = Math.ceil(H / rowStep);
    for (const f of [fA, fB]) {
      f.c.width = cols;
      f.c.height = rows;
    }
  };

  /** One hand into a field: scaled to field space, pivoted at its outer edge, rolled and breathed. */
  const place = (g: CanvasRenderingContext2D, tile: HTMLCanvasElement, left: boolean, t: number) => {
    const portrait = opts.portrait();
    const a = (2 * Math.PI * t) / LOOP;
    const ph = left ? 0 : Math.PI;
    const hw = W * (portrait ? 0.66 : 0.53);
    const hh = hw * aspect;
    const cy = H * (portrait ? 0.66 : 0.54);
    const reach = (0.035 * Math.sin(a + ph) + 0.012 * Math.sin(2 * a + 1.3 + ph)) * W;
    const sc = 1 + 0.07 * Math.sin(a + 0.9 + ph);
    const rot = (left ? 1 : -1) * 0.045 * Math.sin(a + 2.1 + ph);
    const x = left ? reach - W * 0.045 : W - hw + W * 0.045 - reach;
    const px = left ? x : x + hw;
    g.save();
    g.scale(cols / W, rows / H);
    g.translate(px, cy);
    g.rotate(rot);
    g.scale(sc, sc);
    g.translate(-px, -cy);
    g.drawImage(tile, x, cy - hh / 2, hw, hh);
    g.restore();
  };

  const draw = (time: number) => {
    const t = ((time % LOOP) + LOOP) % LOOP;
    const portrait = opts.portrait();
    for (const [f, left, right] of [
      [fA, "LA", "RA"],
      [fB, "LB", "RB"],
    ] as const) {
      f.g.fillStyle = "#fff";
      f.g.fillRect(0, 0, cols, rows);
      place(f.g, tiles[left], true, t);
      place(f.g, tiles[right], false, t);
    }
    const A = fA.g.getImageData(0, 0, cols, rows).data;
    const B = fB.g.getImageData(0, 0, cols, rows).data;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = ink;
    ctx.beginPath();
    const R = step * 0.46;
    const mL = mixAt(t, 6.2, 14.6, 1.6);
    const mR = mixAt(t, 2.4, 10.4, 1.6);
    const tick = Math.floor(t * 7);
    const quietX = portrait ? 0.44 : 0.2;
    const quietY = portrait ? 0.33 : 0.385;
    for (let j = 0; j < rows; j++) {
      const shift = hash(j, tick) > 0.965 ? Math.round((hash(tick, j) - 0.5) * 8) : 0;
      const cyPos = (j + 0.5) * rowStep;
      const ey = (cyPos / H - quietY) / 0.085;
      for (let i = 0; i < cols; i++) {
        const si = clamp(i - shift, 0, cols - 1);
        const seed = 0.55 * hash(i, j) + 0.45 * hash(j * 3.1, 7.7);
        const m = i < cols / 2 ? mL : mR;
        const src = seed < m ? B : A;
        const lum = (src[(j * cols + si) * 4] as number) / 255;
        let v = clamp((1 - lum - 0.16) / 0.42);
        if (v <= 0) continue;
        if (m > 0.001 && m < 0.999) {
          const d = Math.abs(seed - m);
          if (d < 0.12) {
            v *= d / 0.12;
            if (hash(i + tick, j) <= 0.4) v *= 0.3;
          }
        }
        v *= 0.86 + 0.14 * Math.sin(t * 3.2 + seed * 40);
        const cx = Math.abs((i + 0.5) / cols - 0.5);
        v *= smooth(0.035, 0.11, cx);
        v *= smooth(0.85, 1.25, Math.hypot(cx / quietX, ey));
        let lvl = 0;
        for (let k = LEVELS.length - 1; k > 0; k--) {
          if (v >= (LEVELS[k] as number) - 0.13) {
            lvl = k;
            break;
          }
        }
        if (!lvl) continue;
        const r = lvl === 1 ? R * 0.38 : R * (LEVELS[lvl] as number);
        const x = (i + 0.5) * step;
        ctx.moveTo(x + r, cyPos);
        ctx.arc(x, cyPos, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  };

  const loop = (now: number) => {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    draw(offset + (now - t0) / 1000);
  };

  resize();
  return {
    draw,
    start() {
      if (disposed || running) return;
      running = true;
      t0 = performance.now();
      raf = requestAnimationFrame(loop);
    },
    stop() {
      if (!running) return;
      running = false;
      cancelAnimationFrame(raf);
      offset += (performance.now() - t0) / 1000;
    },
    setInk(color) {
      ink = color;
    },
    resize,
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(raf);
    },
  };
}
