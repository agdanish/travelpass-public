/**
 * The four card thumbnails of the Trust scene, drawn in code (the template's cards are third-party screen recordings with
 * other companies' names in them, which are not shipped). Each one is a small 2D animation of the section it opens:
 *  - lattice: solid dots (real) beside hollow rings (simulated);
 *  - chain: a dotted ring of data on one side, hashes on the other, and the hashing in between;
 *  - threats: dots coming in from every side and turned back at a ring;
 *  - limits: blocks that fall and stop at a line.
 * `t` is in seconds; a still frame is drawn with a fixed `t`.
 */
export type Ink = { ink: string; dim: string; accent: string };

type Draw = (g: CanvasRenderingContext2D, w: number, h: number, t: number, c: Ink) => void;

const TAU = Math.PI * 2;
const ease = (x: number) => x * x * (3 - 2 * x);

const lattice: Draw = (g, w, h, t, c) => {
  const cols = 16;
  const rows = 6;
  const gx = w / (cols + 1);
  const gy = h / (rows + 2);
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < cols; i++) {
      const x = gx * (i + 1);
      const y = gy * (r + 1.5) + Math.sin(t * 1.3 + i * 0.5 + r * 0.7) * 3.5;
      const real = i < cols / 2;
      g.beginPath();
      g.arc(x, y, real ? 2.2 : 3, 0, TAU);
      if (real) {
        g.fillStyle = c.ink;
        g.fill();
      } else {
        g.strokeStyle = c.dim;
        g.setLineDash([2, 2]);
        g.lineWidth = 1;
        g.stroke();
        g.setLineDash([]);
      }
    }
  }
  g.fillStyle = c.accent;
  g.fillRect(w / 2 - 0.5, 8, 1, h - 16);
  g.beginPath();
  g.arc(w / 2, h / 2 + Math.sin(t * 0.9) * (h / 2 - 14), 3.5, 0, TAU);
  g.fill();
};

const chain: Draw = (g, w, h, t, c) => {
  const cy = h / 2;
  const left = w * 0.27;
  const n = 26;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + t * 0.4;
    g.beginPath();
    g.arc(left + Math.cos(a) * 46, cy + Math.sin(a) * 46, 1.8, 0, TAU);
    g.fillStyle = c.dim;
    g.fill();
  }
  const bx = w * 0.7;
  for (let r = 0; r < 3; r++)
    for (let k = 0; k < 3; k++) {
      const on = (Math.floor(t * 1.2) + r * 3 + k) % 4 === 0;
      g.fillStyle = on ? c.accent : c.ink;
      g.globalAlpha = on ? 1 : 0.55;
      g.fillRect(bx + k * 14, cy - 21 + r * 14, 10, 10);
    }
  g.globalAlpha = 1;
  for (let i = 0; i < 4; i++) {
    const f = (t * 0.55 + i / 4) % 1;
    const x = left + 46 + (bx - left - 52) * ease(f);
    g.beginPath();
    g.arc(x, cy, f > 0.5 ? 1.6 : 2.4, 0, TAU);
    g.fillStyle = f > 0.5 ? c.accent : c.dim;
    g.fill();
  }
};

const threats: Draw = (g, w, h, t, c) => {
  const cx = w / 2;
  const cy = h / 2;
  g.beginPath();
  g.arc(cx, cy, 30, 0, TAU);
  g.strokeStyle = c.accent;
  g.lineWidth = 1.5;
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, 3, 0, TAU);
  g.fillStyle = c.ink;
  g.fill();
  for (let i = 0; i < 14; i++) {
    const a = i * 2.399;
    const f = (t * 0.5 + i * 0.37) % 1;
    const inbound = f < 0.55;
    const r = inbound ? 96 - (96 - 34) * ease(f / 0.55) : 34 + 60 * ease((f - 0.55) / 0.45);
    g.globalAlpha = inbound ? 0.9 : 0.9 * (1 - (f - 0.55) / 0.45);
    g.beginPath();
    g.arc(cx + Math.cos(a) * r * 1.35, cy + Math.sin(a) * r * 0.62, 2, 0, TAU);
    g.fillStyle = inbound ? c.ink : c.dim;
    g.fill();
  }
  g.globalAlpha = 1;
};

const limits: Draw = (g, w, h, t, c) => {
  const base = h - 22;
  g.setLineDash([4, 4]);
  g.strokeStyle = c.accent;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(10, base + 0.5);
  g.lineTo(w - 10, base + 0.5);
  g.stroke();
  g.setLineDash([]);
  const cols = 9;
  const gx = (w - 40) / cols;
  const heights = [3, 2, 4, 1, 3, 2, 4, 2, 3];
  for (let i = 0; i < cols; i++) {
    const x = 20 + i * gx + (gx - 14) / 2;
    const cycle = (t * 0.45 + i * 0.13) % 1;
    const stacked = heights[i] as number;
    for (let k = 0; k < stacked; k++) {
      g.fillStyle = c.ink;
      g.globalAlpha = 0.5 + 0.1 * k;
      g.fillRect(x, base - 15 - k * 16, 14, 14);
    }
    g.globalAlpha = 1;
    const fall = ease(Math.min(1, cycle / 0.7));
    const top = base - 15 - stacked * 16;
    const y = -16 + (top + 16) * fall;
    g.fillStyle = c.accent;
    g.fillRect(x, y, 14, 14);
  }
};

export const CARD_DRAWS: Draw[] = [lattice, chain, threats, limits];
