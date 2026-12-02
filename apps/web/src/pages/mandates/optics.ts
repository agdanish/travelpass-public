/**
 * 2D optics for the prism scene: rays are traced through a triangle on the "light plane", one for each of 72 wavelengths,
 * with Snell refraction, unpolarised Fresnel reflection and total internal reflection. Pure functions: nothing here touches the
 * DOM or three.js, so the physics can be checked on its own.
 *
 * Coordinates: pixels on the plane, y down. The triangle has its apex up; edge 0 is the right face (apex to right corner),
 * edge 1 the base, edge 2 the left face. The lamp is always on the right and aims at the right face.
 */
export type Vec = { x: number; y: number };

export type Tri = {
  cx: number;
  cy: number;
  /** Side length. */
  S: number;
  /** Corners in the order apex, right, left. */
  v: [Vec, Vec, Vec];
  /** Outward unit normals of edge 0 (right face), edge 1 (base) and edge 2 (left face). */
  n: [Vec, Vec, Vec];
};

export function triangle(cx: number, cy: number, S: number): Tri {
  const R = S / Math.sqrt(3);
  const v: Tri["v"] = [
    { x: cx, y: cy - R },
    { x: cx + S / 2, y: cy + R / 2 },
    { x: cx - S / 2, y: cy + R / 2 },
  ];
  const n = [0, 1, 2].map((i) => {
    const a = v[i];
    const b = v[(i + 1) % 3];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let nx = (b.y - a.y) / len;
    let ny = -(b.x - a.x) / len;
    // point away from the centre
    if ((a.x - cx) * nx + (a.y - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { x: nx, y: ny };
  }) as Tri["n"];
  return { cx, cy, S, v, n };
}

export const WAVES = 72;
export const LAMBDA_MIN = 410;
export const LAMBDA_MAX = 695;
export const lambdaAt = (k: number) => LAMBDA_MIN + ((LAMBDA_MAX - LAMBDA_MIN) * k) / (WAVES - 1);

/** Cauchy dispersion: n(lambda) = 1.2 + 0.1 / lambda^2, lambda in micrometres. */
export const indexAt = (nm: number) => 1.2 + 0.1 / (nm / 1000) ** 2;

/** An approximation of the visible spectrum as RGB (0..1) for a wavelength in nanometres. */
export function wavelengthRgb(nm: number): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm < 440) {
    r = (440 - nm) / 60;
    b = 1;
  } else if (nm < 490) {
    g = (nm - 440) / 50;
    b = 1;
  } else if (nm < 510) {
    g = 1;
    b = (510 - nm) / 20;
  } else if (nm < 580) {
    r = (nm - 510) / 70;
    g = 1;
  } else if (nm < 645) {
    r = 1;
    g = (645 - nm) / 65;
  } else {
    r = 1;
  }
  // fade towards the ends of the visible range
  const f = nm < 420 ? 0.35 + (0.65 * (nm - LAMBDA_MIN)) / 10 : nm > 680 ? 0.35 + (0.65 * (LAMBDA_MAX - nm)) / 15 : 1;
  return [r * f, g * f, b * f];
}

/** The vivid fill colour and the white-balanced core colour of each wavelength: each channel of the cores sums to 1 over the spectrum, so all of them together are white. */
export const SPECTRUM = (() => {
  const raw = Array.from({ length: WAVES }, (_, k) => wavelengthRgb(lambdaAt(k)));
  const sum: [number, number, number] = [0, 0, 0];
  for (const c of raw) {
    sum[0] += c[0];
    sum[1] += c[1];
    sum[2] += c[2];
  }
  return raw.map((c) => ({
    vivid: c,
    core: [c[0] / sum[0], c[1] / sum[1], c[2] / sum[2]] as [number, number, number],
  }));
})();

export type Seg = { a: Vec; b: Vec; energy: number; inside: boolean; depth: number };
export type Path = { key: string; inside: boolean; segs: (Seg | null)[] };
export type Hit = { face: number; x: number; y: number };
export type Trace = {
  triangle: Tri;
  source: Vec;
  entry: Vec;
  dir: Vec;
  /** Every path the light takes after the entry, each as one segment for each wavelength (null where that wavelength does not go). */
  paths: Path[];
  /** Where the middle wavelength meets a face: the entry first, then each crossing or bounce. */
  hits: Hit[];
};

/** The nearest edge the ray p + t d meets (t > 0), skipping the edge it has just left. */
function nearest(tri: Tri, p: Vec, d: Vec, skip: number): { t: number; face: number } | null {
  let best: { t: number; face: number } | null = null;
  for (let i = 0; i < 3; i++) {
    if (i === skip) continue;
    const a = tri.v[i];
    const b = tri.v[(i + 1) % 3];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den;
    const u = ((a.x - p.x) * d.y - (a.y - p.y) * d.x) / den;
    if (t > 1e-4 && u >= -1e-6 && u <= 1 + 1e-6 && (!best || t < best.t)) best = { t, face: i };
  }
  return best;
}

/** Unpolarised Fresnel reflectance for light going from index n1 to n2 (1 for total internal reflection), and cos of the refracted angle. */
export function fresnel(cosI: number, n1: number, n2: number): { R: number; cosT: number } {
  const sinT2 = (n1 / n2) ** 2 * (1 - cosI * cosI);
  if (sinT2 >= 1) return { R: 1, cosT: 0 };
  const cosT = Math.sqrt(1 - sinT2);
  const rs = ((n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT)) ** 2;
  const rp = ((n1 * cosT - n2 * cosI) / (n1 * cosT + n2 * cosI)) ** 2;
  return { R: (rs + rp) / 2, cosT };
}

const MAX_DEPTH = 7;

type Ctx = { tri: Tri; k: number; far: number; out: Map<string, Path>; hits: Hit[] | null };

function walk(c: Ctx, p: Vec, d: Vec, inside: boolean, energy: number, depth: number, key: string, skip: number) {
  const { tri, k, out } = c;
  const nIdx = indexAt(lambdaAt(k));
  const hit = nearest(tri, p, d, skip);
  const push = (a: Vec, b: Vec, ins: boolean) => {
    const path = out.get(key) ?? { key, inside: ins, segs: new Array<Seg | null>(WAVES).fill(null) };
    path.segs[k] = { a, b, energy, inside: ins, depth };
    out.set(key, path);
  };
  if (!hit) {
    push(p, { x: p.x + d.x * c.far, y: p.y + d.y * c.far }, false);
    return;
  }
  const q = { x: p.x + d.x * hit.t, y: p.y + d.y * hit.t };
  push(p, q, inside);
  c.hits?.push({ face: hit.face, x: q.x, y: q.y });
  if (depth >= MAX_DEPTH) return;
  const N = tri.n[hit.face];
  const dn = d.x * N.x + d.y * N.y;
  const cosI = Math.abs(dn);
  const n1 = inside ? nIdx : 1;
  const n2 = inside ? 1 : nIdx;
  const { R, cosT } = fresnel(cosI, n1, n2);
  // the reflected part stays on the same side of the face
  if (energy * R > 0.12) {
    walk(
      c,
      q,
      { x: d.x - 2 * dn * N.x, y: d.y - 2 * dn * N.y },
      inside,
      energy * R,
      depth + 1,
      `${key}R${hit.face}`,
      hit.face,
    );
  }
  // the transmitted part crosses it: Snell in vector form, with the normal that opposes the incoming ray
  if (R < 1 && energy * (1 - R) > 0.08) {
    const sg = dn > 0 ? -1 : 1;
    const ratio = n1 / n2;
    const f = ratio * cosI - cosT;
    const t = { x: ratio * d.x + f * sg * N.x, y: ratio * d.y + f * sg * N.y };
    const len = Math.hypot(t.x, t.y);
    walk(c, q, { x: t.x / len, y: t.y / len }, !inside, energy * (1 - R), depth + 1, `${key}T${hit.face}`, hit.face);
  }
}

/** Incidence angle (degrees from the face normal) for a pointer height 0..1: -35 at the top, 60 in the middle, 75 at the bottom. */
export function incidenceAt(y: number): number {
  const t = Math.min(1, Math.max(0, y));
  return t < 0.5 ? -35 + (95 * t) / 0.5 : 60 + (15 * (t - 0.5)) / 0.5;
}

/** Trace the white beam for a lamp aimed with pointer height `py` (the incidence) and pointer width `px` (where on the face). */
export function traceLight(tri: Tri, px: number, py: number): Trace {
  const far = Math.hypot(tri.S * 2, tri.S * 2) * 1.5;
  const [apex, right] = [tri.v[0], tri.v[1]];
  const f = 0.08 + 0.84 * Math.min(1, Math.max(0, px));
  const entry = { x: apex.x + (right.x - apex.x) * f, y: apex.y + (right.y - apex.y) * f };
  // the inward normal of the right face, turned by the incidence angle (y is down, so a positive angle is clockwise on screen)
  const inward = { x: -tri.n[0].x, y: -tri.n[0].y };
  const a = (incidenceAt(py) * Math.PI) / 180;
  const dir = {
    x: inward.x * Math.cos(a) - inward.y * Math.sin(a),
    y: inward.x * Math.sin(a) + inward.y * Math.cos(a),
  };
  const source = { x: entry.x - dir.x * far, y: entry.y - dir.y * far };
  const out = new Map<string, Path>();
  const hits: Hit[] = [];
  const mid = Math.floor(WAVES / 2);
  for (let k = 0; k < WAVES; k++) {
    // the lamp's first leg is the incoming beam (outside, towards the entry); everything after it is the light in and out
    const first = { x: entry.x, y: entry.y };
    const ctx: Ctx = { tri, k, far, out, hits: k === mid ? hits : null };
    const N = tri.n[0];
    const dn = dir.x * N.x + dir.y * N.y;
    const cosI = Math.abs(dn);
    const n2 = indexAt(lambdaAt(k));
    const { R, cosT } = fresnel(cosI, 1, n2);
    if (k === mid) hits.push({ face: 0, x: first.x, y: first.y });
    if (R < 1) {
      const sg = dn > 0 ? -1 : 1;
      const ratio = 1 / n2;
      const f2 = ratio * cosI - cosT;
      const t = { x: ratio * dir.x + f2 * sg * N.x, y: ratio * dir.y + f2 * sg * N.y };
      const len = Math.hypot(t.x, t.y);
      walk(ctx, first, { x: t.x / len, y: t.y / len }, true, 1 - R, 1, "T0", 0);
    }
    if (R > 0.12) {
      walk(ctx, first, { x: dir.x - 2 * dn * N.x, y: dir.y - 2 * dn * N.y }, false, R, 1, "R0", 0);
    }
  }
  return { triangle: tri, source, entry, dir, paths: [...out.values()], hits };
}
