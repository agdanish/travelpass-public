import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  FrontSide,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  Matrix4,
  Mesh,
  NoBlending,
  NoColorSpace,
  NoToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { releaseRenderer, webglAvailable } from "../../scene/motion";
import { prismMesh, prismPlanes } from "./geometry";
import { type Band, bloom, drawLight } from "./light";
import { traceLight, triangle, WAVES } from "./optics";

/**
 * Prism scene engine (template "Halo Prism"). A white beam comes in from the right, is refracted by a glass prism (2D optics on
 * the light plane, see optics.ts) and fans out as a rainbow. The light is drawn on a 2D canvas; the glass is three.js: the
 * light canvas and the page colour go into a half-float target, the back faces add what the studio reflects inside the glass,
 * and the front faces refract that target to the exit point on the prism's five ideal planes, with Beer-Lambert absorption and
 * Fresnel reflection of an analytic studio. Without WebGL2 the light canvas is shown as it is, over a thin outline.
 * The glass and its shaders are written for this page after the technique of vercel-labs/vgpu (MIT License, Copyright (c)
 * Vercel, Inc.), apps/docs/app/[lang]/(home)/components/prism-background; nothing is copied from it.
 */
export type PrismLayout = { W: number; H: number; cx: number; cy: number; S: number; mobile: boolean };
export type PrismMode = "webgl" | "canvas";
export type PrismHandle = {
  resize(l: PrismLayout): void;
  /** Light up one of the six bands of the spectrum (0..5), or none (-1). */
  setBand(i: number): void;
  setActive(on: boolean): void;
  /** Listen to the pointer on this element. */
  attach(el: HTMLElement): void;
  mode(): PrismMode;
  dispose(): void;
};

const COMMON = /* glsl */ `
uniform vec4 uPlanes[5];
uniform vec3 uCam;
uniform float uIor;
uniform float uF0;
uniform float uReflect;
uniform float uExposure;
uniform vec3 uAbsorb;

float rect(vec3 d, vec3 c, vec2 size, float f) {
  float cd = dot(d, c);
  if (cd <= 0.05) return 0.0;
  vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), c));
  vec3 u = cross(c, r);
  vec2 p = abs(vec2(dot(d, r), dot(d, u)) / cd);
  vec2 m = 1.0 - smoothstep(size - f, size + f, p);
  return m.x * m.y;
}

// The studio: a near-black room with a darker back wall and a slightly lighter floor, a dim panel on the back left, a soft warm
// fill from below and a small, bright, cool key on the right.
vec3 studio(vec3 d) {
  vec3 c = vec3(0.012, 0.012, 0.014);
  c *= mix(1.0, 0.5, step(d.z, 0.0));
  c += vec3(0.018) * smoothstep(0.0, -0.9, d.y);
  c += vec3(0.82, 0.84, 0.88) * 0.011 * rect(d, normalize(vec3(-0.82, 0.08, 0.57)), vec2(1.35, 1.1), 0.22);
  c += vec3(1.0, 0.97, 0.91) * 0.22 * rect(d, normalize(vec3(0.0, -0.707, 0.707)), vec2(0.38, 0.62), 0.18);
  c += vec3(0.76, 0.88, 1.0) * 20.0 * rect(d, normalize(vec3(0.612, 0.354, 0.707)), vec2(0.5, 0.16), 0.035);
  c = c / (1.0 + c);
  return c * uExposure;
}

// The distance along r from p to the nearest ideal plane it is heading out through (x), and which plane (y).
vec2 exitPlane(vec3 p, vec3 r) {
  float best = 1e9;
  float bi = -1.0;
  for (int k = 0; k < 5; k++) {
    float dn = dot(r, uPlanes[k].xyz);
    if (dn > 1e-4) {
      float t = (uPlanes[k].w - dot(p, uPlanes[k].xyz)) / dn;
      if (t > 1e-2 && t < best) { best = t; bi = float(k); }
    }
  }
  return vec2(best, bi);
}`;

const VERT = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vPos = position;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Back faces: what a ray inside the glass finds when it reaches the far side: part of it leaves and sees the studio, the rest
// is reflected back inside (total internal reflection included) and tries the next face, up to three times. Added to the target.
const BACK = /* glsl */ `${COMMON}
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec3 v = normalize(vPos - uCam);
  vec3 n = normalize(vNormal);
  vec3 p = vPos;
  vec3 d = v;
  vec3 acc = vec3(0.0);
  float w = 1.0;
  for (int i = 0; i < 3; i++) {
    vec3 t = refract(d, -n, uIor);
    float F = 1.0;
    if (dot(t, t) > 1e-6) {
      float cosT = clamp(dot(normalize(t), -n), 0.0, 1.0);
      F = uF0 + (1.0 - uF0) * pow(1.0 - cosT, 5.0);
      acc += w * (1.0 - F) * studio(normalize(t));
    }
    d = reflect(d, -n);
    w *= F;
    if (w < 0.02) break;
    vec2 ex = exitPlane(p, d);
    if (ex.y < 0.0) break;
    p += d * ex.x;
    n = uPlanes[int(ex.y)].xyz;
  }
  gl_FragColor = vec4(acc * uReflect * 0.5, 1.0);
}`;

// Front faces: reflect the studio, refract into the glass, march to the exit point on the ideal planes, look up what is behind
// it in the target (the page and the light) and let the glass absorb a little of it.
const FRONT = /* glsl */ `${COMMON}
uniform sampler2D uTex;
uniform mat4 uViewProj;
varying vec3 vPos;
varying vec3 vNormal;
vec3 shoulder(vec3 c) {
  vec3 over = max(c - 0.8, 0.0);
  return min(c, vec3(0.8)) + over / (1.0 + over / 0.2);
}
void main() {
  vec3 v = normalize(vPos - uCam);
  vec3 n = normalize(vNormal);
  float facing = clamp(dot(-v, n), 0.0, 1.0);
  float F = uF0 + (1.0 - uF0) * pow(1.0 - facing, 5.0);
  vec3 envR = studio(reflect(v, n));
  vec3 refl = envR * uReflect;
  vec3 t = refract(v, n, 1.0 / uIor);
  vec2 ex = exitPlane(vPos, t);
  vec3 pe = vPos + t * ex.x;
  vec4 clip = uViewProj * vec4(pe, 1.0);
  vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
  vec3 trans = texture2D(uTex, uv).rgb * exp(-uAbsorb * ex.x);
  float lum = dot(envR, vec3(0.2126, 0.7152, 0.0722));
  vec3 hi = vec3(smoothstep(0.5, 0.82, lum)) * clamp(refl * 0.4, 0.0, 0.7) * (0.65 + 0.35 * pow(1.0 - facing, 1.5));
  vec3 col = shoulder(trans * (1.0 - F) + refl * F + hi);
  gl_FragColor = vec4(pow(max(col, 0.0), vec3(1.0 / 2.2)), 1.0);
}`;

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
// The page colour with the light screened over it (as the CSS blend would), stored linear.
const BG_FRAG = /* glsl */ `
uniform sampler2D uLight;
uniform vec3 uBg;
varying vec2 vUv;
void main() {
  vec3 l = texture2D(uLight, vUv).rgb;
  vec3 s = 1.0 - (1.0 - uBg) * (1.0 - l);
  gl_FragColor = vec4(pow(s, vec3(2.2)), 1.0);
}`;
const COPY_FRAG = /* glsl */ `
uniform sampler2D uTex;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(pow(max(texture2D(uTex, vUv).rgb, 0.0), vec3(1.0 / 2.2)), 1.0);
}`;

const PAGE_BG: [number, number, number] = [0x15 / 255, 0x15 / 255, 0x17 / 255];
const FOV = 48;

export function createPrism(o: {
  gl: HTMLCanvasElement;
  fx: HTMLCanvasElement;
  still: boolean;
  onMode: (m: PrismMode) => void;
}): PrismHandle {
  const { gl: glCanvas, fx, still } = o;
  const fxG = fx.getContext("2d");
  const off = document.createElement("canvas");
  const offG = off.getContext("2d");
  if (!fxG || !offG) throw new Error("2D canvas is not available");

  let mode: PrismMode = "canvas";
  let renderer: WebGLRenderer | null = null;
  let rt: WebGLRenderTarget | null = null;
  let lightTex: CanvasTexture | null = null;
  let bgScene: Scene | null = null;
  let copyScene: Scene | null = null;
  let backScene: Scene | null = null;
  let frontScene: Scene | null = null;
  let quadCam: OrthographicCamera | null = null;
  let geometry: BufferGeometry | null = null;
  let backMat: ShaderMaterial | null = null;
  let frontMat: ShaderMaterial | null = null;
  let copyMat: ShaderMaterial | null = null;
  const cam = new PerspectiveCamera(FOV, 1, 1, 10);
  const planes = Array.from({ length: 5 }, () => new Vector4());
  const viewProj = new Matrix4();
  const tmp = new Vector3();

  try {
    // ask first, on a canvas of its own: a WebGLRenderer that cannot start logs an error to the console, and there is nothing to report
    if (!webglAvailable()) throw new Error("Accelerated WebGL2 is not available");
    const r = new WebGLRenderer({
      canvas: glCanvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    const half = r.extensions.has("EXT_color_buffer_float") || r.extensions.has("EXT_color_buffer_half_float");
    if (!r.capabilities.isWebGL2 || !half) {
      releaseRenderer(r);
      throw new Error("WebGL2 with half-float targets is not available");
    }
    renderer = r;
    r.autoClear = false;
    r.outputColorSpace = LinearSRGBColorSpace;
    r.toneMapping = NoToneMapping;
    r.setClearColor(0x000000, 1);
    mode = "webgl";
  } catch {
    renderer = null;
    mode = "canvas";
  }
  o.onMode(mode);

  const uniforms = () => ({
    uPlanes: { value: planes },
    uCam: { value: new Vector3() },
    uIor: { value: 1.645 },
    uF0: { value: ((1.645 - 1) / (1.645 + 1)) ** 2 },
    uReflect: { value: 2.14 },
    uExposure: { value: 2.3 },
    uAbsorb: { value: new Vector3(1, 1, 0.54) },
  });

  if (renderer) {
    rt = new WebGLRenderTarget(2, 2, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
    });
    rt.texture.colorSpace = NoColorSpace;
    lightTex = new CanvasTexture(fx);
    lightTex.colorSpace = NoColorSpace;
    lightTex.premultiplyAlpha = true;
    lightTex.minFilter = LinearFilter;
    lightTex.generateMipmaps = false;
    quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new PlaneGeometry(2, 2);
    const bgMat = new ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: BG_FRAG,
      uniforms: { uLight: { value: lightTex }, uBg: { value: new Vector3(...PAGE_BG) } },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    copyMat = new ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: COPY_FRAG,
      uniforms: { uTex: { value: rt.texture } },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    bgScene = new Scene();
    bgScene.add(new Mesh(quad, bgMat));
    copyScene = new Scene();
    copyScene.add(new Mesh(quad, copyMat));
    backMat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: BACK,
      uniforms: uniforms(),
      side: BackSide,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
      transparent: true,
    });
    frontMat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRONT,
      uniforms: { ...uniforms(), uTex: { value: rt.texture }, uViewProj: { value: viewProj } },
      side: FrontSide,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    backScene = new Scene();
    frontScene = new Scene();
    glCanvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      mode = "canvas";
      o.onMode(mode);
      requestRender();
    });
  }

  // ---- state
  let L: PrismLayout | null = null;
  let ld = 1;
  let active = false;
  // dispose() is final: a late call from a stale effect must not render again or re-attach listeners
  let disposed = false;
  let raf = 0;
  let last = 0;
  let band: Band = null;
  const aim = { px: 0.5, py: 0.5, yaw: 0, pitch: 0 };
  const goal = { px: 0.5, py: 0.5, yaw: 0, pitch: 0 };
  let lastMove = -1e9;
  let el: HTMLElement | null = null;

  const project = (x: number, y: number) => {
    if (!L) return { x, y };
    if (mode !== "webgl") return { x, y };
    tmp.set(x - L.cx, -(y - L.cy), 0).project(cam);
    return { x: ((tmp.x + 1) / 2) * L.W, y: ((1 - tmp.y) / 2) * L.H };
  };

  function setCamera() {
    if (!L) return;
    const D = L.H / 2 / Math.tan((FOV / 2) * (Math.PI / 180));
    cam.aspect = L.W / L.H;
    cam.near = D * 0.1;
    cam.far = D * 4;
    cam.position.set(
      D * Math.sin(aim.yaw) * Math.cos(aim.pitch),
      D * Math.sin(aim.pitch),
      D * Math.cos(aim.yaw) * Math.cos(aim.pitch),
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    cam.setViewOffset(L.W, L.H, L.W / 2 - L.cx, L.H / 2 - L.cy, L.W, L.H);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  }

  function render(now: number) {
    if (!L) return;
    const { W, H, cx, cy, S, mobile } = L;
    setCamera();
    const trace = traceLight(triangle(cx, cy, S), aim.px, aim.py);
    drawLight(offG as CanvasRenderingContext2D, W, H, ld, trace, project, { S, mobile, time: now / 1000, band });
    bloom(fxG as CanvasRenderingContext2D, off, W, H, ld);
    if (
      mode === "webgl" &&
      renderer &&
      rt &&
      lightTex &&
      bgScene &&
      copyScene &&
      backScene &&
      frontScene &&
      quadCam &&
      backMat &&
      frontMat
    ) {
      lightTex.needsUpdate = true;
      for (const m of [backMat, frontMat]) {
        (m.uniforms.uCam.value as Vector3).copy(cam.position);
      }
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(bgScene, quadCam);
      renderer.render(backScene, cam);
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.render(copyScene, quadCam);
      renderer.render(frontScene, cam);
    } else {
      // no WebGL: the light over a thin outline of the prism
      const g = fxG as CanvasRenderingContext2D;
      g.setTransform(ld, 0, 0, ld, 0, 0);
      g.beginPath();
      const t = triangle(cx, cy, S);
      g.moveTo(t.v[0].x, t.v[0].y);
      g.lineTo(t.v[1].x, t.v[1].y);
      g.lineTo(t.v[2].x, t.v[2].y);
      g.closePath();
      g.strokeStyle = "rgba(255,255,255,0.38)";
      g.lineWidth = 1.5;
      g.lineJoin = "round";
      g.stroke();
    }
  }

  const ease = (rate: number, dt: number) => 1 - (1 - rate) ** (dt * 60);

  function frame(now: number) {
    raf = 0;
    if (disposed) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    const auto = !still && L !== null && (L.mobile || now - lastMove > 6000);
    if (auto) {
      const a = (2 * Math.PI * (now / 1000)) / 18;
      goal.px = 0.5 + 0.34 * Math.cos(a);
      goal.py = 0.5 + 0.34 * Math.sin(a);
      goal.yaw = 0;
      goal.pitch = 0;
    }
    const ka = ease(0.12, dt);
    const kc = ease(0.08, dt);
    let moved = 0;
    for (const [k, rate] of [
      ["px", ka],
      ["py", ka],
      ["yaw", kc],
      ["pitch", kc],
    ] as const) {
      const d = goal[k] - aim[k];
      aim[k] += still ? d : d * rate;
      moved = Math.max(moved, Math.abs(goal[k] - aim[k]));
    }
    render(now);
    if (active && !still && (auto || moved > 1e-3)) raf = requestAnimationFrame(frame);
  }
  function requestRender() {
    if (!disposed && !raf && (active || still)) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  const toGoal = (nx: number, ny: number) => {
    const x = Math.min(1, Math.max(0, nx));
    const y = Math.min(1, Math.max(0, ny));
    goal.px = x;
    goal.py = y;
    if (L && !L.mobile) {
      goal.yaw = ((x * 2 - 1) * (3.5 * Math.PI)) / 180;
      goal.pitch = ((y * 2 - 1) * (3.5 * Math.PI)) / 180;
    }
  };
  const onMove = (e: PointerEvent) => {
    if (!e.isPrimary || !el) return;
    const r = el.getBoundingClientRect();
    lastMove = performance.now();
    toGoal((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    requestRender();
  };
  const onTouch = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!t || !el) return;
    const r = el.getBoundingClientRect();
    lastMove = performance.now();
    toGoal((t.clientX - r.left) / r.width, (t.clientY - r.top) / r.height);
    requestRender();
  };
  const onLeave = () => {
    goal.yaw = 0;
    goal.pitch = 0;
    requestRender();
  };

  void WAVES;

  return {
    resize(l) {
      if (disposed) return;
      L = l;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // the light is soft (everything is blurred), so the glass takes it at no more than 1.25 canvas pixels to a CSS pixel
      ld = mode === "webgl" ? Math.min(dpr, 1.25) : Math.min(dpr, l.mobile ? 1.5 : 2);
      for (const c of [fx, off]) {
        c.width = Math.max(2, Math.round(l.W * ld));
        c.height = Math.max(2, Math.round(l.H * ld));
      }
      if (renderer && rt) {
        renderer.setPixelRatio(dpr);
        renderer.setSize(l.W, l.H, false);
        rt.setSize(Math.max(2, Math.round(l.W * dpr)), Math.max(2, Math.round(l.H * dpr)));
        const depth = (l.S * 0.3) / 0.57;
        const r = (l.S * 0.008) / 0.57;
        const m = prismMesh(l.S, depth, r);
        geometry?.dispose();
        geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(m.positions, 3));
        geometry.setAttribute("normal", new BufferAttribute(m.normals, 3));
        geometry.setIndex(new BufferAttribute(m.indices, 1));
        const ps = prismPlanes(l.S, depth);
        for (const [i, p] of ps.entries()) planes[i].set(p[0], p[1], p[2], p[3]);
        for (const mat of [backMat, frontMat])
          (mat?.uniforms.uAbsorb.value as Vector3 | undefined)?.set(1, 1, 0.54).multiplyScalar(0.57 / l.S);
        for (const sc of [backScene, frontScene]) sc?.clear();
        if (backMat && frontMat && backScene && frontScene) {
          backScene.add(new Mesh(geometry, backMat));
          frontScene.add(new Mesh(geometry, frontMat));
        }
      }
      // there is always a first frame, whether or not the scene is running yet
      render(performance.now());
      requestRender();
    },
    setBand(i) {
      if (disposed) return;
      band = i < 0 ? null : [Math.round((i * WAVES) / 6), Math.round(((i + 1) * WAVES) / 6)];
      requestRender();
    },
    setActive(on) {
      if (disposed) return;
      active = on;
      if (on) requestRender();
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    attach(target) {
      if (disposed) return;
      el = target;
      target.addEventListener("pointermove", onMove, { passive: true });
      target.addEventListener("pointerdown", onMove, { passive: true });
      target.addEventListener("pointerleave", onLeave);
      target.addEventListener("touchmove", onTouch, { passive: true });
    },
    mode: () => mode,
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      active = false;
      if (el) {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerdown", onMove);
        el.removeEventListener("pointerleave", onLeave);
        el.removeEventListener("touchmove", onTouch);
      }
      geometry?.dispose();
      backMat?.dispose();
      frontMat?.dispose();
      copyMat?.dispose();
      rt?.dispose();
      lightTex?.dispose();
      if (renderer) releaseRenderer(renderer);
    },
  };
}
