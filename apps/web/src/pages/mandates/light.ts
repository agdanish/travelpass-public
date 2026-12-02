import { SPECTRUM, type Trace, type Vec, WAVES } from "./optics";

/** Maps a point on the light plane (y down, pixels) to the stage in CSS pixels (through the 3D camera when there is one). */
export type Project = (x: number, y: number) => Vec;
/** A band of wavelength indices [from, to) that is drawn at full strength while the rest is dimmed. */
export type Band = readonly [number, number] | null;

/** How bright the white-balanced core lines are: each channel of the cores sums to 1 over the spectrum, so this is about 1 / their share. */
const CORE_GAIN = 30;
/** How much of the template's fill strength the rainbow keeps: the words sit over it, so it is dimmer than the template's. */
const FILL = 0.5;

const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const rgba = (c: readonly number[], a: number, gain = 255) =>
  `rgba(${Math.min(255, Math.round(c[0] * gain))},${Math.min(255, Math.round(c[1] * gain))},${Math.min(255, Math.round(c[2] * gain))},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

type Opts = { S: number; mobile: boolean; time: number; band: Band };

/**
 * Draws the light into a 2D canvas, additively: the incoming white beam with its dust, then for every path through and out of
 * the prism a white-balanced core line per wavelength and, between neighbouring wavelengths, a filled quad in the vivid colour
 * (outgoing quads fade along their length). Where the beam meets a face, that face glints. `W` and `H` are CSS pixels and
 * `scale` is how many canvas pixels there are to a CSS pixel.
 */
export function drawLight(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scale: number,
  t: Trace,
  project: Project,
  o: Opts,
) {
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, W, H);
  g.globalCompositeOperation = "lighter";
  g.lineCap = "round";
  g.lineJoin = "round";
  const k = o.S / 480;
  const dim = (i: number) => (o.band ? (i >= o.band[0] && i < o.band[1] ? 1 : 0.08) : 1);

  // the incoming beam
  const src = project(t.source.x, t.source.y);
  const ent = project(t.entry.x, t.entry.y);
  g.beginPath();
  g.moveTo(src.x, src.y);
  g.lineTo(ent.x, ent.y);
  g.strokeStyle = "rgba(255,255,255,0.3)";
  g.lineWidth = 12 * k * (o.mobile ? 0.8 : 1);
  g.stroke();
  g.strokeStyle = "rgba(255,255,255,1)";
  g.lineWidth = 4.5 * k * (o.mobile ? 0.8 : 1);
  g.stroke();

  // dust drifting along the beam, wider the further it is from the prism
  const bx = ent.x - src.x;
  const by = ent.y - src.y;
  const bl = Math.hypot(bx, by) || 1;
  const ux = bx / bl;
  const uy = by / bl;
  const reach = Math.min(bl, W * 0.75);
  for (let i = 0; i < 70; i++) {
    const d = ((hash(i) + o.time * (0.012 + 0.02 * hash(i + 9))) % 1) * reach;
    const spread = (6 + 70 * (d / reach) ** 1.3) * k;
    const off = (hash(i + 31) - 0.5) * spread;
    const x = ent.x - ux * d - uy * off;
    const y = ent.y - uy * d + ux * off;
    const a = (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(o.time * (1.2 + hash(i + 5) * 2.4) + i))) * 0.75;
    g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    g.beginPath();
    g.arc(x, y, 0.5 + hash(i + 17) * 1.1, 0, Math.PI * 2);
    g.fill();
  }

  // everything the prism does with it
  for (const path of t.paths) {
    const segs = path.segs;
    for (let i = 0; i < WAVES - 1; i++) {
      const s0 = segs[i];
      const s1 = segs[i + 1];
      if (!s0 || !s1) continue;
      const e = (s0.energy + s1.energy) / 2;
      const a0 = project(s0.a.x, s0.a.y);
      const b0 = project(s0.b.x, s0.b.y);
      const a1 = project(s1.a.x, s1.a.y);
      const b1 = project(s1.b.x, s1.b.y);
      const v = SPECTRUM[i].vivid;
      g.beginPath();
      g.moveTo(a0.x, a0.y);
      g.lineTo(b0.x, b0.y);
      g.lineTo(b1.x, b1.y);
      g.lineTo(a1.x, a1.y);
      g.closePath();
      const base = (path.inside ? 0.5 : 0.78) * e * dim(i) * FILL;
      if (path.inside) {
        g.fillStyle = rgba(v, base);
      } else {
        const gx0 = (a0.x + a1.x) / 2;
        const gy0 = (a0.y + a1.y) / 2;
        const gx1 = (b0.x + b1.x) / 2;
        const gy1 = (b0.y + b1.y) / 2;
        const grad = g.createLinearGradient(gx0, gy0, gx1, gy1);
        grad.addColorStop(0, rgba(v, base));
        grad.addColorStop(0.3, rgba(v, base * 0.75));
        grad.addColorStop(0.7, rgba(v, base * 0.25));
        grad.addColorStop(1, rgba(v, 0));
        g.fillStyle = grad;
      }
      g.fill();
    }
    for (let i = 0; i < WAVES; i++) {
      const s = segs[i];
      if (!s) continue;
      const a = project(s.a.x, s.a.y);
      const b = project(s.b.x, s.b.y);
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.strokeStyle = rgba(SPECTRUM[i].core, Math.min(1, 2.2 * s.energy * dim(i) * 0.5), 255 * CORE_GAIN);
      g.lineWidth = (path.inside ? 4 : 3.4) * k;
      g.stroke();
    }
  }

  // glints: where the beam meets a face, the whole face lights up around that point
  const tri = t.triangle;
  for (const h of t.hits) {
    const p = project(h.x, h.y);
    const a = project(tri.v[h.face].x, tri.v[h.face].y);
    const b = project(tri.v[(h.face + 1) % 3].x, tri.v[(h.face + 1) % 3].y);
    const grad = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, 0.2 * o.S);
    grad.addColorStop(0, "rgba(255,255,255,0.9)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.strokeStyle = grad;
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = "rgba(255,255,255,0.95)";
    g.beginPath();
    g.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = "source-over";
}

const HAS_FILTER = typeof CanvasRenderingContext2D !== "undefined" && "filter" in CanvasRenderingContext2D.prototype;
let small: HTMLCanvasElement[] | null = null;

/** Everything soft: the light is composited three times, blurred wide, medium and slightly, and never sharp. */
export function bloom(dst: CanvasRenderingContext2D, src: HTMLCanvasElement, W: number, H: number, scale: number) {
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.clearRect(0, 0, dst.canvas.width, dst.canvas.height);
  dst.globalCompositeOperation = "source-over";
  const cw = dst.canvas.width;
  const ch = dst.canvas.height;
  if (HAS_FILTER) {
    for (const [blur, alpha] of [
      [34, 0.6],
      [12, 0.9],
      [3.2, 1],
    ] as const) {
      dst.filter = `blur(${(blur * scale).toFixed(1)}px)`;
      dst.globalAlpha = alpha;
      dst.drawImage(src, 0, 0, cw, ch);
    }
    dst.filter = "none";
  } else {
    // no canvas filters: draw through buffers a 16th, a 6th and a half the size and scale them back up
    small ??= [16, 6, 2].map(() => document.createElement("canvas"));
    [16, 6, 2].forEach((div, i) => {
      const c = small?.[i];
      if (!c) return;
      c.width = Math.max(2, Math.round(cw / div));
      c.height = Math.max(2, Math.round(ch / div));
      const cg = c.getContext("2d");
      if (!cg) return;
      cg.imageSmoothingQuality = "high";
      cg.clearRect(0, 0, c.width, c.height);
      cg.drawImage(src, 0, 0, c.width, c.height);
      dst.globalAlpha = [0.6, 0.9, 1][i];
      dst.imageSmoothingQuality = "high";
      dst.drawImage(c, 0, 0, cw, ch);
    });
  }
  dst.globalAlpha = 1;
  dst.globalCompositeOperation = "source-over";
  void W;
  void H;
}
