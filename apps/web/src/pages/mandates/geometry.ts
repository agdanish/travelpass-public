/**
 * A glass prism: an equilateral triangle extruded along z with every one of its nine edges rounded. The three corner fillets
 * are arcs of the contour; the rim of each cap is a quarter-round profile swept along that contour. Normals are analytic
 * (the contour normal tilted by the profile angle), so the fillets shade smoothly and the large faces stay exactly flat.
 * World units are pixels, y up, apex up, centred on the origin, z from -depth/2 to +depth/2.
 */
export type PrismMesh = { positions: Float32Array; normals: Float32Array; indices: Uint16Array };

export function prismMesh(side: number, depth: number, r: number, cornerSeg = 4, bevelSeg = 4): PrismMesh {
  const R = side / Math.sqrt(3);
  // contour samples, counter-clockwise: the corners apex (90 deg), left (210) and right (330), each an arc of radius r
  const pts: { x: number; y: number; nx: number; ny: number }[] = [];
  for (const c of [90, 210, 330]) {
    const cx = (R - 2 * r) * Math.cos((c * Math.PI) / 180);
    const cy = (R - 2 * r) * Math.sin((c * Math.PI) / 180);
    for (let s = 0; s <= cornerSeg; s++) {
      const a = ((c - 60 + (120 * s) / cornerSeg) * Math.PI) / 180;
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
    }
  }
  const n = pts.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const ring = (inset: number, z: number, cosT: number, sinT: number, sign: number) => {
    const base = pos.length / 3;
    for (const p of pts) {
      pos.push(p.x - p.nx * inset, p.y - p.ny * inset, z);
      nor.push(p.nx * cosT, p.ny * cosT, sign * sinT);
    }
    return base;
  };
  // rings from the lateral wall (profile angle 0) to the cap (90 deg), on both ends
  const front: number[] = [];
  const back: number[] = [];
  for (let m = 0; m <= bevelSeg; m++) {
    const t = (Math.PI / 2) * (m / bevelSeg);
    const inset = r * (1 - Math.cos(t));
    const dz = depth / 2 - r + r * Math.sin(t);
    front.push(ring(inset, dz, Math.cos(t), Math.sin(t), 1));
    back.push(ring(inset, -dz, Math.cos(t), Math.sin(t), -1));
  }
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  // strips between consecutive rings. Outward is counter-clockwise seen from outside.
  for (let m = 0; m < bevelSeg; m++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      // front half: ring m -> ring m+1 (towards +z)
      quad(front[m] + i, front[m] + j, front[m + 1] + j, front[m + 1] + i);
      // back half: ring m+1 -> ring m (towards the wall)
      quad(back[m] + j, back[m] + i, back[m + 1] + i, back[m + 1] + j);
    }
  }
  // the lateral wall between the two ring-0s
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad(back[0] + i, back[0] + j, front[0] + j, front[0] + i);
  }
  // caps: a fan from the centre over the last ring of each end
  for (const [ringStart, z, sign] of [
    [front[bevelSeg], depth / 2, 1],
    [back[bevelSeg], -depth / 2, -1],
  ] as const) {
    const c = pos.length / 3;
    pos.push(0, 0, z);
    nor.push(0, 0, sign);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (sign > 0) idx.push(c, ringStart + i, ringStart + j);
      else idx.push(c, ringStart + j, ringStart + i);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), indices: new Uint16Array(idx) };
}

/** The five ideal planes of the prism (outward unit normal and the offset: dot(normal, p) = offset on the plane). */
export function prismPlanes(side: number, depth: number): [number, number, number, number][] {
  const rho = side / (2 * Math.sqrt(3)); // the distance from the centre to each side face
  const planes: [number, number, number, number][] = [30, 270, 150].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return [Math.cos(a), Math.sin(a), 0, rho];
  });
  planes.push([0, 0, 1, depth / 2], [0, 0, -1, depth / 2]);
  return planes;
}
