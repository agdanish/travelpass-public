import {
  ACESFilmicToneMapping,
  CanvasTexture,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  type IUniform,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { releaseRenderer } from "../../../scene/motion";
import { CELLS, livePoints, type V2 } from "./pattern";

/**
 * Facet scene engine: a slab of thick smoked-glass shards floating on black. The page content is printed on the shards
 * (a canvas drawn from the DOM layer, mapped onto each shard by page position), the whole slab tilts toward the pointer,
 * the shard under the pointer lifts and tips, and "Read the terms" shatters the page into the definitions view ("Back"
 * reassembles it). The DOM layer stays real (selectable text, focusable controls) and is warped onto the slab with a CSS
 * homography, so what you click is what you see.
 */

export type FacetView = "page" | "defs";

export type FacetDom = {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  /** DOM layer with the nav slab and the panel text. The engine sizes it and writes `transform: matrix3d(...)` each frame. */
  block: HTMLElement;
};

export type FacetHandle = {
  setView(view: FacetView): void;
  /** Re-reads the DOM layer and redraws the printed texture (language, hover, fonts, layout). */
  refreshPrint(): void;
  setActive(active: boolean): void;
  dispose(): void;
};

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeInCubic = (t: number) => t * t * t;
const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};
const rand = (i: number, k: number) => {
  const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/* ───────────── polygon helpers (world px, y up) ───────────── */

const signedArea = (p: V2[]) =>
  p.reduce((s, a, i) => {
    const b = p[(i + 1) % p.length] as V2;
    return s + (a[0] * b[1] - b[0] * a[1]);
  }, 0) / 2;

/** Moves every edge inward by d (miter joins, limited). */
function inset(poly: V2[], d: number): V2[] {
  const n = poly.length;
  const ccw = signedArea(poly) > 0 ? poly : [...poly].reverse();
  const norm = (a: V2, b: V2): V2 => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  const res: V2[] = [];
  for (let i = 0; i < n; i++) {
    const p = ccw[i] as V2;
    const prev = ccw[(i + n - 1) % n] as V2;
    const next = ccw[(i + 1) % n] as V2;
    const n0 = norm(prev, p);
    const n1 = norm(p, next);
    const k = Math.max(0.35, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
    res.push([p[0] + ((n0[0] + n1[0]) * d) / k, p[1] + ((n0[1] + n1[1]) * d) / k]);
  }
  return res;
}

/** A closed Shape with every corner rounded by (at most) r. */
function roundedShape(poly: V2[], r: number): Shape {
  const n = poly.length;
  const shape = new Shape();
  poly.forEach((p, i) => {
    const a = poly[(i + n - 1) % n] as V2;
    const b = poly[(i + 1) % n] as V2;
    const ux = a[0] - p[0];
    const uy = a[1] - p[1];
    const wx = b[0] - p[0];
    const wy = b[1] - p[1];
    const lu = Math.hypot(ux, uy) || 1;
    const lw = Math.hypot(wx, wy) || 1;
    const theta = Math.acos(clamp((ux * wx + uy * wy) / (lu * lw), -1, 1));
    const t = Math.min(r / Math.max(Math.tan(theta / 2), 1e-3), 0.45 * Math.min(lu, lw));
    const sx = p[0] + (ux / lu) * t;
    const sy = p[1] + (uy / lu) * t;
    if (i === 0) shape.moveTo(sx, sy);
    else shape.lineTo(sx, sy);
    shape.quadraticCurveTo(p[0], p[1], p[0] + (wx / lw) * t, p[1] + (wy / lw) * t);
  });
  shape.closePath();
  return shape;
}

const centroidOf = (poly: V2[]): V2 => {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p[0];
    y += p[1];
  }
  return [x / poly.length, y / poly.length];
};

/* ───────────── springs and the CSS homography ───────────── */

class Spring {
  x = 0;
  v = 0;
  target = 0;
  step(dt: number, k = 170, c = 19) {
    this.v += (k * (this.target - this.x) - c * this.v) * dt;
    this.x += this.v * dt;
  }
}

/** matrix3d that maps the rectangle (0,0)-(w,h) onto the quad TL, TR, BR, BL (transform-origin must be 0 0). */
function homography(w: number, h: number, q: V2[]): string {
  const [p0, p1, p2, p3] = q as [V2, V2, V2, V2];
  const dx1 = p1[0] - p2[0];
  const dx2 = p3[0] - p2[0];
  const dx3 = p0[0] - p1[0] + p2[0] - p3[0];
  const dy1 = p1[1] - p2[1];
  const dy2 = p3[1] - p2[1];
  const dy3 = p0[1] - p1[1] + p2[1] - p3[1];
  let g = 0;
  let hh = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    hh = (dx1 * dy3 - dx3 * dy1) / det;
  }
  const a = p1[0] - p0[0] + g * p1[0];
  const b = p3[0] - p0[0] + hh * p3[0];
  const d = p1[1] - p0[1] + g * p1[1];
  const e = p3[1] - p0[1] + hh * p3[1];
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, hh / h, 0, 0, 1, 0, p0[0], p0[1], 0, 1];
  return `matrix3d(${m.map((v) => (Number.isFinite(v) ? v.toFixed(6) : "0")).join(",")})`;
}

/* ───────────── engine ───────────── */

type Piece = {
  nav: boolean;
  group: Group;
  glass: Mesh;
  print: Mesh;
  mat: MeshPhysicalMaterial;
  centroid: V2;
  /** half of the shorter side, to normalise the tilt */
  size: number;
  lift: Spring;
  rx: Spring;
  ry: Spring;
  hov: number;
  fly: { off: Vector3; axis: Vector3; angle: number; delay: number };
  /** 0 = in place, 1 = flown off (may dip below 0 while the reassembly overshoots) */
  amount: number;
  from: number;
};

type GlowUniforms = { pos: IUniform<Vector3>; amt: IUniform<number>; r: IUniform<number> };
const glowUniforms = (): GlowUniforms => ({
  pos: { value: new Vector3() },
  amt: { value: 0 },
  r: { value: 300 },
});

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);

export function createFacet(dom: FacetDom, opts: { stackH: () => number }): FacetHandle {
  const { host, canvas, block } = dom;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setClearColor(new Color(0x050507), 1);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 10, 20000);
  const pmrem = new PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  const keyLight = new DirectionalLight(0xdfe8ff, 1.6);
  keyLight.position.set(-600, 700, 900);
  scene.add(keyLight);
  const slab = new Group();
  scene.add(slab);

  const glow = glowUniforms();
  const noGlow = glowUniforms();
  const glassMaterial = (u: GlowUniforms, iridescence: number) => {
    const m = new MeshPhysicalMaterial({
      color: 0x17171b,
      roughness: 0.36,
      clearcoat: 0.7,
      clearcoatRoughness: 0.12,
      specularIntensity: 0.7,
      iridescence,
      iridescenceIOR: 1.3,
      iridescenceThicknessRange: [250, 650],
      envMap: envRT.texture,
      envMapIntensity: 0.42,
    });
    // Soft lavender emission around the pointer, injected into the glass shader.
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGlowPos = u.pos;
      sh.uniforms.uGlowAmt = u.amt;
      sh.uniforms.uGlowR = u.r;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGlowWorld;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvGlowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vGlowWorld;\nuniform vec3 uGlowPos;\nuniform float uGlowAmt;\nuniform float uGlowR;",
        )
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\nfloat gd = distance(vGlowWorld.xy, uGlowPos.xy) / uGlowR;\ntotalEmissiveRadiance += vec3(0.42, 0.37, 0.62) * 0.16 * uGlowAmt * exp(-1.6 * gd * gd);",
        );
    };
    m.customProgramCacheKey = () => "facet-glass";
    return m;
  };

  // The printed layer: one canvas of the whole DOM block, mapped onto every shard by page position.
  const printCanvas = document.createElement("canvas");
  const printTex = new CanvasTexture(printCanvas);
  printTex.colorSpace = SRGBColorSpace;
  const printMat = new MeshBasicMaterial({ map: printTex, transparent: true, depthWrite: false, toneMapped: false });
  printMat.polygonOffset = true;
  printMat.polygonOffsetFactor = -2;
  const sliverMat = glassMaterial(noGlow, 0.35);

  let W = 1;
  let H = 1;
  let BW = 1;
  let BH = 1;
  let S = 1;
  let navH = 1;
  let gap = 14;
  let pieces: Piece[] = [];
  let sliver: Mesh | null = null;
  let view: FacetView = "page";
  let viewAt = -10;
  let active = true;
  let disposed = false;
  let raf = 0;
  let last = performance.now();
  let clock = 0;
  let rebuildAcc = 0;
  const ptr = { x: 0, y: 0, inside: false };
  const tilt = new Vector2();
  let sliverScale = 0;
  let anim: { dir: "out" | "in"; start: number } | null = null;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const qFly = new Quaternion();
  const qY = new Quaternion();
  const qX = new Quaternion();

  const depth = () => 13 * S;
  const bevel = () => 2.6 * S;
  const zTop = () => depth() + bevel();

  const pointerNorm = (): V2 => {
    const wx = ptr.x - W / 2 - slab.position.x;
    const wy = H / 2 - ptr.y - slab.position.y;
    return [(wx + BW / 2) / BW, (BH / 2 - wy - navH - gap) / (BH - navH - gap)];
  };

  const cellPolys = (t: number): V2[][] => {
    const ph = BH - navH - gap;
    const pts = livePoints(t, ptr.inside && view === "page" ? pointerNorm() : null, false);
    // panel-normalised (x right, y down) to block-local world (origin at the centre, y up)
    const toWorld = ([nx, ny]: V2): V2 => [nx * BW - BW / 2, BH / 2 - (navH + gap + ny * ph)];
    return CELLS.map((keys) => keys.map((k) => toWorld(pts[k] as V2)));
  };
  const navPoly = (): V2[] => [
    [-BW / 2, BH / 2],
    [-BW / 2, BH / 2 - navH],
    [BW / 2, BH / 2 - navH],
    [BW / 2, BH / 2],
  ];

  const faceGeometry = (poly: V2[], c: V2) => {
    const local = poly.map((p): V2 => [p[0] - c[0], p[1] - c[1]]);
    // pieces sit 14 S apart: inset by half the gap plus the bevel, which grows the side wall back out
    const face = roundedShape(inset(local, 7 * S + bevel()), 20 * S);
    const glass = new ExtrudeGeometry(face, {
      depth: depth(),
      bevelEnabled: true,
      bevelThickness: bevel(),
      bevelSize: bevel(),
      bevelSegments: 3,
      curveSegments: 5,
      steps: 1,
    });
    const printGeo = new ShapeGeometry(face, 5);
    const pos = printGeo.getAttribute("position");
    const uv = printGeo.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + c[0] + BW / 2) / BW, (pos.getY(i) + c[1] + BH / 2) / BH);
    }
    uv.needsUpdate = true;
    return { glass, printGeo };
  };

  const makePiece = (poly: V2[], nav: boolean, order: number): Piece => {
    const c = centroidOf(poly);
    const { glass, printGeo } = faceGeometry(poly, c);
    const mat = glassMaterial(glow, 0.55);
    const glassMesh = new Mesh(glass, mat);
    const printMesh = new Mesh(printGeo, printMat);
    printMesh.position.z = zTop() + 0.6;
    printMesh.renderOrder = 2;
    const group = new Group();
    group.add(glassMesh, printMesh);
    group.position.set(c[0], c[1], 0);
    slab.add(group);
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const size = Math.max(30, Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2);
    const dir = new Vector3(c[0], c[1], 0);
    if (dir.lengthSq() < 1) dir.set(rand(order, 9) - 0.5, rand(order, 10) - 0.5, 0);
    dir.normalize();
    const off = new Vector3(
      dir.x * (520 + 240 * rand(order, 1)) * S,
      dir.y * 220 * S - (200 + 260 * rand(order, 2)) * S,
      (420 + 380 * rand(order, 3)) * S,
    );
    const axis = new Vector3(rand(order, 4) - 0.5, rand(order, 5) - 0.5, rand(order, 6) - 0.5).normalize();
    const angle = (2 + 1.6 * rand(order, 7)) * (rand(order, 8) > 0.5 ? 1 : -1);
    return {
      nav,
      group,
      glass: glassMesh,
      print: printMesh,
      mat,
      centroid: c,
      size,
      lift: new Spring(),
      rx: new Spring(),
      ry: new Spring(),
      hov: 0,
      fly: { off, axis, angle, delay: nav ? 0 : 0.05 + order * 0.035 },
      amount: 0,
      from: 0,
    };
  };

  const disposePiece = (p: Piece) => {
    slab.remove(p.group);
    p.glass.geometry.dispose();
    p.print.geometry.dispose();
    p.mat.dispose();
  };

  const buildPieces = () => {
    const old = pieces;
    pieces = [navPoly(), ...cellPolys(clock)].map((poly, i) => {
      const p = makePiece(poly, i === 0, i);
      const o = old[i];
      if (o) {
        p.lift = o.lift;
        p.rx = o.rx;
        p.ry = o.ry;
        p.hov = o.hov;
        p.amount = o.amount;
        p.from = o.from;
      }
      return p;
    });
    for (const o of old) disposePiece(o);
  };

  /** Rebuilds the five drifting cells in place (the nav slab never moves). */
  const rebuildCells = () => {
    cellPolys(clock).forEach((poly, i) => {
      const p = pieces[i + 1];
      if (!p) return;
      const c = centroidOf(poly);
      const { glass, printGeo } = faceGeometry(poly, c);
      p.glass.geometry.dispose();
      p.print.geometry.dispose();
      p.glass.geometry = glass;
      p.print.geometry = printGeo;
      p.centroid = c;
    });
  };

  const buildSliver = () => {
    if (sliver) {
      scene.remove(sliver);
      sliver.geometry.dispose();
    }
    const k = W / 1918;
    const pts = (
      [
        [0.147, 0.243],
        [0.252, 0.169],
        [0.287, 0.277],
        [0.151, 0.258],
      ] as V2[]
    ).map(([x, y]): V2 => [x * W - W / 2, H / 2 - y * H]);
    const c = centroidOf(pts);
    const local = pts.map((p): V2 => [p[0] - c[0], p[1] - c[1]]);
    const geo = new ExtrudeGeometry(roundedShape(inset(local, 2.4 * k + 3 * k), 8 * k), {
      depth: 11 * k,
      bevelEnabled: true,
      bevelThickness: 2.4 * k,
      bevelSize: 2.4 * k,
      bevelSegments: 3,
      curveSegments: 4,
    });
    sliver = new Mesh(geo, sliverMat);
    sliver.position.set(c[0], c[1], 0);
    sliver.visible = false;
    scene.add(sliver);
  };

  /** Draws the DOM layer's [data-print] elements into the texture (positions come from layout, so they match the DOM). */
  const drawPrint = () => {
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2);
    const scale = Math.min(dpr, renderer.capabilities.maxTextureSize / Math.max(BW, BH));
    printCanvas.width = Math.max(1, Math.round(BW * scale));
    printCanvas.height = Math.max(1, Math.round(BH * scale));
    const ctx = printCanvas.getContext("2d") as (CanvasRenderingContext2D & { letterSpacing: string }) | null;
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, BW, BH);
    const place = (el: HTMLElement) => {
      let x = 0;
      let y = 0;
      let e: HTMLElement | null = el;
      while (e && e !== block) {
        x += e.offsetLeft;
        y += e.offsetTop;
        e = e.offsetParent as HTMLElement | null;
      }
      return { x, y, w: el.offsetWidth, h: el.offsetHeight };
    };
    for (const el of block.querySelectorAll<HTMLElement>("[data-print]")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = place(el);
      if (el instanceof HTMLImageElement) {
        if (el.complete && el.naturalWidth) ctx.drawImage(el, r.x, r.y, r.w, r.h);
        continue;
      }
      const fs = Number.parseFloat(cs.fontSize);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;
      const raw = (el.textContent ?? "").trim();
      const text = cs.textTransform === "uppercase" ? raw.toUpperCase() : raw;
      const m = ctx.measureText("Hg");
      const asc = m.fontBoundingBoxAscent ?? fs * 0.9;
      const desc = m.fontBoundingBoxDescent ?? fs * 0.25;
      const pill = el.dataset.print === "pill";
      if (pill) {
        ctx.fillStyle = cs.getPropertyValue("--print-bg").trim() || "#ececf0";
        ctx.beginPath();
        const rad = Number.parseFloat(cs.borderTopLeftRadius) || 6;
        if (ctx.roundRect) ctx.roundRect(r.x, r.y, r.w, r.h, rad);
        else ctx.rect(r.x, r.y, r.w, r.h);
        ctx.fill();
      }
      const padT = Number.parseFloat(cs.paddingTop) || 0;
      const padB = Number.parseFloat(cs.paddingBottom) || 0;
      const padL = Number.parseFloat(cs.paddingLeft) || 0;
      const baseline = r.y + padT + (r.h - padT - padB - (asc + desc)) / 2 + asc;
      if (el.dataset.grad) {
        const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
        g.addColorStop(0, cs.getPropertyValue("--print-from").trim() || "#dcdce0");
        g.addColorStop(1, cs.getPropertyValue("--print-to").trim() || "#bdbdc3");
        ctx.fillStyle = g;
      } else ctx.fillStyle = cs.getPropertyValue("--print").trim() || "#fff";
      ctx.textBaseline = "alphabetic";
      const center = pill || cs.textAlign === "center";
      ctx.textAlign = center ? "center" : "left";
      const tx = center ? r.x + r.w / 2 : r.x + padL;
      ctx.fillText(text, tx, baseline);
      if (el.dataset.underline && el.dataset.hover) {
        const w = ctx.measureText(text).width;
        ctx.fillRect(center ? tx - w / 2 : tx, baseline + 2, w, Math.max(1, fs / 15));
      }
    }
    printTex.needsUpdate = true;
  };

  const layout = () => {
    W = Math.max(1, host.clientWidth);
    H = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.position.set(0, 0, H / 2 / Math.tan(MathUtils.degToRad(15)));
    camera.far = camera.position.z * 4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const mx = W * 0.055;
    const top = Math.max(H * 0.085, opts.stackH() + 10);
    const bottom = H * 0.085;
    BW = Math.max(240, W - 2 * mx);
    BH = Math.max(320, H - top - bottom);
    S = clamp(BW / 1730, 0.42, 1);
    navH = Math.max(40, 0.108 * BH);
    gap = 14 * S;
    block.style.width = `${BW}px`;
    block.style.height = `${BH}px`;
    block.style.setProperty("--fc", `${S}px`);
    block.style.setProperty("--nav-h", `${navH}px`);
    block.style.setProperty("--panel-top", `${navH + gap}px`);
    block.style.setProperty("--panel-h", `${BH - navH - gap}px`);
    slab.position.set(mx + BW / 2 - W / 2, H / 2 - (top + BH / 2), 0);
    glow.r.value = 300 * S;
    buildPieces();
    buildSliver();
    drawPrint();
  };

  /* pointer */
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const r = host.getBoundingClientRect();
    ptr.x = e.clientX - r.left;
    ptr.y = e.clientY - r.top;
    ptr.inside = true;
  };
  const onLeave = () => {
    ptr.inside = false;
  };
  host.addEventListener("pointermove", onMove);
  host.addEventListener("pointerleave", onLeave);
  host.addEventListener("pointercancel", onLeave);
  const ro = new ResizeObserver(() => {
    if (!disposed) layout();
  });
  ro.observe(host);

  /* animation of the shatter and the reassembly */
  const flyTime = 0.72;
  const startAnim = (dir: "out" | "in") => {
    for (const p of pieces) p.from = p.amount;
    anim = { dir, start: clock };
  };
  const stepAnim = () => {
    if (!anim) return;
    let done = true;
    for (const p of pieces) {
      const t = (clock - anim.start - p.fly.delay) / flyTime;
      if (t < 1) done = false;
      const k = clamp(t);
      p.amount = anim.dir === "out" ? p.from + (1 - p.from) * easeInCubic(k) : p.from * (1 - easeOutBack(k));
    }
    if (done) {
      for (const p of pieces) p.amount = anim.dir === "out" ? 1 : 0;
      anim = null;
    }
  };

  const frame = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (!active) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;

    // global tilt: the slab rotates as if pressed at the pointer, smoothed over about 0.3 s
    const nx = ptr.inside ? (ptr.x / W) * 2 - 1 : 0;
    const ny = ptr.inside ? -((ptr.y / H) * 2 - 1) : 0;
    const tx = ptr.inside ? MathUtils.degToRad(nx * 7 - 1.2) : 0;
    const ty = ptr.inside ? MathUtils.degToRad(-ny * 5.5 + 0.8) : 0;
    const a = 1 - Math.exp(-dt / 0.3);
    tilt.x += (tx - tilt.x) * a;
    tilt.y += (ty - tilt.y) * a;
    slab.rotation.set(tilt.y, tilt.x, 0);
    slab.updateMatrixWorld(true);

    stepAnim();
    rebuildAcc += dt;
    if (rebuildAcc > 1 / 45 && view === "page") {
      rebuildAcc = 0;
      rebuildCells();
    }

    // the shard under the pointer
    let hovered = -1;
    let hit: Vector3 | null = null;
    if (ptr.inside && view === "page" && !anim) {
      ndc.set((ptr.x / W) * 2 - 1, -((ptr.y / H) * 2 - 1));
      raycaster.setFromCamera(ndc, camera);
      const h = raycaster.intersectObjects(
        pieces.map((p) => p.glass),
        false,
      )[0];
      if (h) {
        hovered = pieces.findIndex((p) => p.glass === h.object);
        hit = h.point;
      }
    }
    glow.pos.value.set(ptr.x - W / 2, H / 2 - ptr.y, 0);
    glow.amt.value += ((ptr.inside && view === "page" ? 1 : 0) - glow.amt.value) * (1 - Math.exp(-dt / 0.18));

    pieces.forEach((p, i) => {
      const hot = i === hovered;
      p.lift.target = hot ? (p.nav ? 32 : 50) * S : 0;
      if (hot && hit) {
        const lp = p.group.worldToLocal(hit.clone());
        p.ry.target = clamp(lp.x / p.size, -1, 1) * 0.24;
        p.rx.target = -clamp(lp.y / p.size, -1, 1) * 0.24;
      } else {
        p.ry.target = 0;
        p.rx.target = 0;
      }
      p.lift.step(dt);
      p.rx.step(dt);
      p.ry.step(dt);
      p.hov += ((hot ? 1 : 0) - p.hov) * (1 - Math.exp(-dt / 0.12));
      p.mat.iridescence = 0.55 + 0.45 * p.hov;
      p.mat.envMapIntensity = 0.42 * (1 + 0.9 * p.hov);
      const f = p.amount;
      p.group.position.set(
        p.centroid[0] + p.fly.off.x * f,
        p.centroid[1] + p.fly.off.y * f - 160 * S * f * f,
        p.lift.x + p.fly.off.z * f,
      );
      qFly.setFromAxisAngle(p.fly.axis, p.fly.angle * f);
      qY.setFromAxisAngle(Y_AXIS, p.ry.x);
      qX.setFromAxisAngle(X_AXIS, p.rx.x);
      p.group.quaternion.copy(qFly).multiply(qY).multiply(qX);
      p.group.visible = f < 0.999;
    });

    // the "Back" sliver grows in 0.3 s after the click and shrinks away on Back
    if (sliver) {
      const want = view === "defs" && clock - viewAt > 0.3 ? 1 : 0;
      sliverScale += (want - sliverScale) * (1 - Math.exp(-dt / 0.09));
      sliver.visible = sliverScale > 0.01;
      const wobble = Math.sin(clock * Math.PI * 2) * 0.035;
      const lean = ptr.inside ? clamp((ptr.x / W - 0.219) * 3, -1, 1) * 0.14 : 0;
      sliver.rotation.set(0.08 + wobble, -0.16 + lean, 0);
      sliver.scale.setScalar(Math.max(0.0001, sliverScale));
    }

    // the DOM layer follows the slab (homography of the block's four corners on the printed surface)
    const z = zTop();
    const corners = (
      [
        [-BW / 2, BH / 2],
        [BW / 2, BH / 2],
        [BW / 2, -BH / 2],
        [-BW / 2, -BH / 2],
      ] as V2[]
    ).map(([x, y]): V2 => {
      const v = new Vector3(x, y, z).applyMatrix4(slab.matrixWorld).project(camera);
      return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
    });
    block.style.transform = homography(BW, BH, corners);

    renderer.render(scene, camera);
  };

  layout();
  // The load fly-in: everything starts flown off and assembles (the same motion as "Back").
  for (const p of pieces) p.amount = 1;
  startAnim("in");
  raf = requestAnimationFrame(frame);

  return {
    setView(v) {
      if (v === view) return;
      view = v;
      viewAt = clock;
      startAnim(v === "defs" ? "out" : "in");
    },
    refreshPrint() {
      if (!disposed) drawPrint();
    },
    setActive(a) {
      active = a;
      last = performance.now();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      host.removeEventListener("pointercancel", onLeave);
      for (const p of pieces) disposePiece(p);
      sliver?.geometry.dispose();
      sliverMat.dispose();
      printMat.dispose();
      printTex.dispose();
      envRT.dispose();
      pmrem.dispose();
      releaseRenderer(renderer);
    },
  };
}
