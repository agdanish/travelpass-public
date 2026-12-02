/** The Facet cut pattern: pure data and maths (no three.js), shared by the WebGL engine and the static fallback. */
export type V2 = [number, number];

export type Anchor = {
  key: string;
  x: number;
  y: number;
  /** drift amplitude and period (seconds) per axis */
  ax: number;
  ay: number;
  px: number;
  py: number;
  /** edge points slide along their edge only; corners stay put; junctions move freely */
  edge: "top" | "bottom" | "free" | "fixed";
};

// Panel-normalised points (x right, y down), measured from the reference composition.
export const ANCHORS: Anchor[] = [
  { key: "TL", x: 0, y: 0, ax: 0, ay: 0, px: 1, py: 1, edge: "fixed" },
  { key: "TR", x: 1, y: 0, ax: 0, ay: 0, px: 1, py: 1, edge: "fixed" },
  { key: "BL", x: 0, y: 1, ax: 0, ay: 0, px: 1, py: 1, edge: "fixed" },
  { key: "BR", x: 1, y: 1, ax: 0, ay: 0, px: 1, py: 1, edge: "fixed" },
  { key: "tAB", x: 0.22, y: 0, ax: 0.03, ay: 0, px: 13, py: 1, edge: "top" },
  { key: "tBC", x: 0.515, y: 0, ax: 0.03, ay: 0, px: 17, py: 1, edge: "top" },
  { key: "tCE", x: 0.84, y: 0, ax: 0.03, ay: 0, px: 11, py: 1, edge: "top" },
  { key: "bAD", x: 0.34, y: 1, ax: 0.03, ay: 0, px: 19, py: 1, edge: "bottom" },
  { key: "bDE", x: 0.865, y: 1, ax: 0.03, ay: 0, px: 15, py: 1, edge: "bottom" },
  { key: "J0", x: 0.385, y: 0.72, ax: 0.03, ay: 0.05, px: 14, py: 18, edge: "free" },
  { key: "J1", x: 0.48, y: 0.62, ax: 0.03, ay: 0.05, px: 16, py: 12, edge: "free" },
  { key: "J2", x: 0.716, y: 0.49, ax: 0.03, ay: 0.05, px: 20, py: 10, edge: "free" },
];

export const CELLS: string[][] = [
  ["TL", "tAB", "J0", "bAD", "BL"], // A: the hero cell
  ["tAB", "tBC", "J1", "J0"], // B
  ["tBC", "tCE", "J2", "J1"], // C
  ["J0", "J1", "J2", "bDE", "bAD"], // D
  ["tCE", "TR", "BR", "bDE", "J2"], // E
];

/** Pattern points at time t (0 = rest), pushed away from the pointer (given in displayed panel coordinates). */
export function livePoints(t: number, pointer: V2 | null, transpose: boolean): Record<string, V2> {
  const pat: V2 | null = pointer ? (transpose ? [pointer[1], pointer[0]] : pointer) : null;
  const out: Record<string, V2> = {};
  for (const a of ANCHORS) {
    let x = a.x + (t ? a.ax * Math.sin((t / a.px) * Math.PI * 2 + a.x * 9) : 0);
    let y = a.y + (t ? a.ay * Math.sin((t / a.py) * Math.PI * 2 + a.y * 7) : 0);
    if (pat && a.edge !== "fixed") {
      const dx = x - pat[0];
      const dy = y - pat[1];
      const d = Math.hypot(dx, dy);
      if (d < 0.6 && d > 1e-4) {
        const push = 0.05 * (1 - d / 0.6) ** 2;
        x += (dx / d) * push;
        if (a.edge === "free") y += (dy / d) * push;
      }
    }
    if (a.edge === "top") y = 0;
    if (a.edge === "bottom") y = 1;
    out[a.key] = transpose ? [y, x] : [x, y];
  }
  return out;
}
