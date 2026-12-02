import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DataTexture,
  Euler,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  type Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { acceleratedWebgl, releaseRenderer } from "../../../scene/motion";

/**
 * Trust and limits scene engine (template "Axon"): a GPU particle cloud shaped as a twisted ring, stirred by the cursor
 * through a fluid simulation. Every particle lives in a float position texture that a fullscreen pass updates each frame
 * (curl noise, a swirl along the surface, a pull onto the surface from a signed distance field, a spring back to its origin
 * and the fluid's push where the cursor has been); the points are drawn additively from that texture. The fluid is the
 * classic GPU solver (curl, vorticity, divergence, pressure, gradient subtract, two advections) on half-float targets.
 * The cloud is decoration: the page never depends on it. A quality governor steps the particle count down on a slow GPU.
 */
export type CloudHandle = {
  /** Run or pause the loop (a hidden tab or an off-screen scene pauses it). */
  setActive(on: boolean): void;
  resize(): void;
  dispose(): void;
};

type Options = {
  /** Side of the position texture: 512 gives 262,144 points, 256 gives 65,536, 128 gives 16,384. */
  size: number;
  /** Keep `size` whatever the frame time (tests and the still-image render). */
  lock?: boolean;
  /** Called when the governor lowers the particle count. */
  onQuality?: (size: number) => void;
  /** Called when the browser takes the GPU context away; the page then shows the still image. */
  onLost?: () => void;
  /** The free horizontal band (canvas pixels) between the page's text columns: the ring is centred in it and sized to fit. */
  band?: () => { left: number; right: number };
};

/** Ring width as a fraction of the canvas height at scale 1 (measured on the 1440x900 render). */
const RING_W = 0.42;

/** WebGL2 with renderable float targets: what the position texture and the fluid need. */
export function cloudSupported(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    const ok = acceleratedWebgl(gl) && Boolean(gl.getExtension("EXT_color_buffer_float"));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform vec2 texelSize;
void main() {
  vUv = uv;
  vL = uv - vec2(texelSize.x, 0.0);
  vR = uv + vec2(texelSize.x, 0.0);
  vT = uv + vec2(0.0, texelSize.y);
  vB = uv - vec2(0.0, texelSize.y);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = {
  copy: /* glsl */ `
varying vec2 vUv; uniform sampler2D uTexture;
void main() { gl_FragColor = texture2D(uTexture, vUv); }`,
  clear: /* glsl */ `
varying vec2 vUv; uniform sampler2D uTexture; uniform float value;
void main() { gl_FragColor = value * texture2D(uTexture, vUv); }`,
  splat: /* glsl */ `
varying vec2 vUv; uniform sampler2D uTarget; uniform float aspectRatio; uniform vec3 color; uniform vec2 point; uniform float radius;
void main() {
  vec2 p = vUv - point;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + splat, 1.0);
}`,
  curl: /* glsl */ `
varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB; uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uVelocity, vL).y;
  float R = texture2D(uVelocity, vR).y;
  float T = texture2D(uVelocity, vT).x;
  float B = texture2D(uVelocity, vB).x;
  gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,
  vorticity: /* glsl */ `
varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;
uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform float curl; uniform float dt;
void main() {
  float L = texture2D(uCurl, vL).x;
  float R = texture2D(uCurl, vR).x;
  float T = texture2D(uCurl, vT).x;
  float B = texture2D(uCurl, vB).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 velocity = texture2D(uVelocity, vUv).xy + force * dt;
  gl_FragColor = vec4(clamp(velocity, -1000.0, 1000.0), 0.0, 1.0);
}`,
  divergence: /* glsl */ `
varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB; uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uVelocity, vL).x;
  float R = texture2D(uVelocity, vR).x;
  float T = texture2D(uVelocity, vT).y;
  float B = texture2D(uVelocity, vB).y;
  vec2 C = texture2D(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }
  gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,
  pressure: /* glsl */ `
varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;
uniform sampler2D uPressure; uniform sampler2D uDivergence;
void main() {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  float div = texture2D(uDivergence, vUv).x;
  gl_FragColor = vec4((L + R + B + T - div) * 0.25, 0.0, 0.0, 1.0);
}`,
  gradient: /* glsl */ `
varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;
uniform sampler2D uPressure; uniform sampler2D uVelocity;
void main() {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  vec2 velocity = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}`,
  advection: /* glsl */ `
varying vec2 vUv; uniform sampler2D uVelocity; uniform sampler2D uSource; uniform vec2 texelSize; uniform float dt; uniform float dissipation;
void main() {
  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
  gl_FragColor = dissipation * texture2D(uSource, coord);
}`,
};

/** One simulation step for every particle. The shape is a bent, lobed ring (a signed distance field). */
const SIM_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tPos; uniform sampler2D tOrigin; uniform sampler2D tVel; uniform sampler2D tDen;
uniform float time; uniform float HZ; uniform float uMouse;
uniform mat4 uViewProj; uniform mat4 uModel; uniform mat3 uCamRot;

vec3 potential(vec3 x) {
  return vec3(
    sin(x.y * 2.1 + 1.3) + sin(x.z * 3.7 + 0.4) * 0.6 + sin((x.y + x.z) * 5.3) * 0.3,
    sin(x.z * 2.3 + 2.1) + sin(x.x * 3.1 + 1.1) * 0.6 + sin((x.z + x.x) * 4.7) * 0.3,
    sin(x.x * 2.7 + 0.7) + sin(x.y * 3.3 + 2.2) * 0.6 + sin((x.x + x.y) * 5.9) * 0.3);
}
vec3 curlNoise(vec3 p) {
  const float e = 0.1;
  vec3 dx = potential(p + vec3(e, 0.0, 0.0)) - potential(p - vec3(e, 0.0, 0.0));
  vec3 dy = potential(p + vec3(0.0, e, 0.0)) - potential(p - vec3(0.0, e, 0.0));
  vec3 dz = potential(p + vec3(0.0, 0.0, e)) - potential(p - vec3(0.0, 0.0, e));
  return normalize(vec3(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x) + 1e-5);
}
float sdfShape(vec3 p) {
  if (length(p) > 0.8) return length(p) - 0.7;
  p.z += 0.09 * sin(p.x * 6.0 + 1.0);
  float a = atan(p.y, p.x);
  float R = 0.27 + 0.025 * sin(a * 3.0 + 0.5);
  vec2 q = vec2(length(p.xy) - R, p.z);
  float r = 0.075 + 0.045 * (0.5 + 0.5 * sin(a * 2.0 - 0.7));
  return (length(q) - r) * 0.7;
}
vec3 sdfNormal(vec3 p) {
  const vec2 e = vec2(0.001, 0.0);
  return normalize(vec3(
    sdfShape(p + e.xyy) - sdfShape(p - e.xyy),
    sdfShape(p + e.yxy) - sdfShape(p - e.yxy),
    sdfShape(p + e.yyx) - sdfShape(p - e.yyx)) + 1e-6);
}
void main() {
  vec3 pos = texture2D(tPos, vUv).xyz;
  vec3 origin = texture2D(tOrigin, vUv).xyz;
  if (any(isnan(pos)) || any(isinf(pos))) pos = origin;
  if (length(pos) > 0.7) pos /= 2.0;
  pos += curlNoise(pos * 0.1 + time * 0.05) * 0.0002 * HZ;
  vec3 g = sdfNormal(pos);
  float s = sdfShape(pos);
  pos += cross(normalize(pos + 1e-6), g) * 0.0005;
  pos += -g * s * 0.5;
  pos += (origin - pos) * 0.0002 * HZ;
  vec4 clip = uViewProj * uModel * vec4(pos, 1.0);
  vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
  if (suv.x > 0.0 && suv.x < 1.0 && suv.y > 0.0 && suv.y < 1.0) {
    vec3 flow = uCamRot * vec3(clamp(texture2D(tVel, suv).xy, -60.0, 60.0), 0.0);
    vec3 push = flow * 0.0001 * HZ * uMouse * texture2D(tDen, suv).r;
    // A stir displaces the cloud; it must never fling a particle out of reach of the pull back onto the surface.
    float m = length(push);
    if (m > 0.006) push *= 0.006 / m;
    pos += push;
  }
  gl_FragColor = vec4(pos, 1.0);
}`;

const POINT_VERT = /* glsl */ `
attribute vec4 aRandom;
uniform sampler2D tPos; uniform float uDPR; uniform float uSize;
varying vec4 vRandom;
varying float vScale;
void main() {
  vec3 pos = texture2D(tPos, position.xy).xyz;
  pos *= mix(1.0, 1.5, pow(aRandom.y, 150.0));
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  float dist = -mv.z;
  vScale = smoothstep(2.0, 12.0, dist) * mix(0.5, 1.0, aRandom.z);
  vRandom = aRandom;
  gl_PointSize = uSize * uDPR * vScale * (1000.0 / dist);
  gl_Position = projectionMatrix * mv;
}`;

const POINT_FRAG = /* glsl */ `
varying vec4 vRandom; varying float vScale;
uniform float time; uniform float uGain;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  if (dot(uv, uv) > 1.0 || vScale < 0.05) discard;
  vec3 col = vec3(mix(0.0, 0.2, vRandom.x));
  col = mix(col, vec3(0.6, 0.45, 1.0), pow(vRandom.z, 100.0));
  float sparkle = 0.5 + (0.4 + sin(time * 4.0 + vRandom.y * 20.0)) * pow(vRandom.z, 10.0) * 2.5;
  float a = sin(time + vRandom.z * 20.0) * 0.5 + 1.0;
  vec2 m = mat2(cos(a), -sin(a), sin(a), cos(a)) * uv;
  float shade = 0.35 + 0.65 * sqrt(max(0.0, 1.0 - dot(m, m)));
  gl_FragColor = vec4(col * shade * sparkle * uGain, 1.0);
}`;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const mapClamp = (v: number, a: number, b: number, c: number, d: number) =>
  c + (d - c) * clamp((v - a) / (b - a), 0, 1);

type Double = { read: WebGLRenderTarget; write: WebGLRenderTarget; swap(): void };

export function createCloud(canvas: HTMLCanvasElement, opts: Options): CloudHandle {
  const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 1);

  // ── fluid ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const small = opts.size <= 128;
  const SIM = small ? 128 : 256;
  const DYE = small ? 256 : 512;
  const target = (w: number, h: number, linear: boolean) =>
    new WebGLRenderTarget(w, h, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: linear ? LinearFilter : NearestFilter,
      magFilter: linear ? LinearFilter : NearestFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
  const double = (w: number, h: number): Double => {
    const d = {
      read: target(w, h, true),
      write: target(w, h, true),
      swap() {
        [d.read, d.write] = [d.write, d.read];
      },
    };
    return d;
  };
  const velocity = double(SIM, SIM);
  const density = double(DYE, DYE);
  const pressure = double(SIM, SIM);
  const divergence = target(SIM, SIM, false);
  const curlRT = target(SIM, SIM, false);

  const quadScene = new Scene();
  const quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(new PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  quadScene.add(quad);
  const material = (frag: string, uniforms: Record<string, { value: unknown }>) =>
    new ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: frag,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
  const texel = (n: number) => ({ value: new Vector2(1 / n, 1 / n) });
  const pass = (m: ShaderMaterial, to: WebGLRenderTarget | null) => {
    quad.material = m;
    renderer.setRenderTarget(to);
    renderer.render(quadScene, quadCam);
  };

  const mCopy = material(FRAG.copy, { uTexture: { value: null }, texelSize: texel(SIM) });
  const mClear = material(FRAG.clear, { uTexture: { value: null }, value: { value: 0.95 }, texelSize: texel(SIM) });
  const mSplat = material(FRAG.splat, {
    uTarget: { value: null },
    aspectRatio: { value: 1 },
    color: { value: new Vector3() },
    point: { value: new Vector2() },
    radius: { value: 0.01 },
    texelSize: texel(SIM),
  });
  const mCurl = material(FRAG.curl, { uVelocity: { value: null }, texelSize: texel(SIM) });
  const mVort = material(FRAG.vorticity, {
    uVelocity: { value: null },
    uCurl: { value: null },
    curl: { value: 30 },
    dt: { value: 1 / 60 },
    texelSize: texel(SIM),
  });
  const mDiv = material(FRAG.divergence, { uVelocity: { value: null }, texelSize: texel(SIM) });
  const mPress = material(FRAG.pressure, {
    uPressure: { value: null },
    uDivergence: { value: null },
    texelSize: texel(SIM),
  });
  const mGrad = material(FRAG.gradient, {
    uPressure: { value: null },
    uVelocity: { value: null },
    texelSize: texel(SIM),
  });
  const mAdv = material(FRAG.advection, {
    uVelocity: { value: null },
    uSource: { value: null },
    texelSize: texel(SIM),
    dt: { value: 1 / 60 },
    dissipation: { value: 0.98 },
  });

  const splat = (x: number, y: number, dx: number, dy: number, radius: number, aspect: number) => {
    mSplat.uniforms.aspectRatio.value = aspect;
    mSplat.uniforms.point.value.set(x, y);
    mSplat.uniforms.radius.value = radius;
    mSplat.uniforms.uTarget.value = velocity.read.texture;
    mSplat.uniforms.color.value.set(dx, dy, 1);
    pass(mSplat, velocity.write);
    velocity.swap();
    mSplat.uniforms.uTarget.value = density.read.texture;
    mSplat.uniforms.color.value.set(1, 1, 1);
    pass(mSplat, density.write);
    density.swap();
  };

  const stepFluid = (dt: number) => {
    mCurl.uniforms.uVelocity.value = velocity.read.texture;
    pass(mCurl, curlRT);
    mVort.uniforms.uVelocity.value = velocity.read.texture;
    mVort.uniforms.uCurl.value = curlRT.texture;
    mVort.uniforms.dt.value = dt;
    pass(mVort, velocity.write);
    velocity.swap();
    mDiv.uniforms.uVelocity.value = velocity.read.texture;
    pass(mDiv, divergence);
    mClear.uniforms.uTexture.value = pressure.read.texture;
    pass(mClear, pressure.write);
    pressure.swap();
    mPress.uniforms.uDivergence.value = divergence.texture;
    for (let i = 0; i < 5; i++) {
      mPress.uniforms.uPressure.value = pressure.read.texture;
      pass(mPress, pressure.write);
      pressure.swap();
    }
    mGrad.uniforms.uPressure.value = pressure.read.texture;
    mGrad.uniforms.uVelocity.value = velocity.read.texture;
    pass(mGrad, velocity.write);
    velocity.swap();
    mAdv.uniforms.dt.value = dt;
    mAdv.uniforms.uVelocity.value = velocity.read.texture;
    mAdv.uniforms.uSource.value = velocity.read.texture;
    mAdv.uniforms.dissipation.value = 0.98;
    pass(mAdv, velocity.write);
    velocity.swap();
    mAdv.uniforms.uVelocity.value = velocity.read.texture;
    mAdv.uniforms.uSource.value = density.read.texture;
    mAdv.uniforms.dissipation.value = 0.97;
    pass(mAdv, density.write);
    density.swap();
  };

  // ── particles ──────────────────────────────────────────────────────────────────────────────────────────────────
  const camera = new PerspectiveCamera(30, 1, 0.1, 1000);
  const base = new Vector3(-1.17, 0, 6);
  camera.position.copy(base);
  const scene = new Scene();
  const mSim = new ShaderMaterial({
    vertexShader: QUAD_VERT,
    fragmentShader: SIM_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tPos: { value: null as Texture | null },
      tOrigin: { value: null as Texture | null },
      tVel: { value: null as Texture | null },
      tDen: { value: null as Texture | null },
      time: { value: 0 },
      HZ: { value: 1 },
      uMouse: { value: 0.3 },
      uViewProj: { value: new Matrix4() },
      uModel: { value: new Matrix4() },
      uCamRot: { value: new Matrix3() },
      texelSize: { value: new Vector2(1, 1) },
    },
  });
  const mPoints = new ShaderMaterial({
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
    uniforms: {
      tPos: { value: null as Texture | null },
      time: { value: 0 },
      uDPR: { value: dpr },
      uSize: { value: 0.08 },
      uGain: { value: 3.2 },
    },
  });

  let side = opts.size;
  let posA!: WebGLRenderTarget;
  let posB!: WebGLRenderTarget;
  let originTex!: DataTexture;
  let points!: Points;
  let built = false;
  let raf = 0;
  let running = false;
  let w = 1;
  let h = 1;
  const group = {
    rotation: new Euler((-28.4 * Math.PI) / 180, (390 * Math.PI) / 180, (4.92 * Math.PI) / 180),
  };
  // The ring is sized to the free band between the text columns and centred in it with a view offset, so no layout cuts it.
  const placeCloud = () => {
    if (!points) return;
    const band = opts.band?.() ?? { left: 0, right: w };
    const avail = Math.max(120, band.right - band.left);
    const fit = clamp((0.92 * avail) / (RING_W * h), 0.45, 1);
    points.position.set(0.195, 0.05, -1);
    points.rotation.copy(group.rotation);
    points.scale.set(2.75 * fit, 2.75 * fit, 3.2 * fit);
    const keep = camera.position.clone();
    camera.clearViewOffset();
    camera.position.copy(base);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const cx = (points.position.clone().project(camera).x * 0.5 + 0.5) * w;
    camera.setViewOffset(w, h, cx - (band.left + band.right) / 2, 0, w, h);
    camera.position.copy(keep);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
  };

  const build = (n: number) => {
    side = n;
    if (built) {
      posA.dispose();
      posB.dispose();
      originTex.dispose();
      scene.remove(points);
      points.geometry.dispose();
    }
    built = true;
    const count = n * n;
    const arr = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      arr[i * 4] = Math.random() * 2 - 1;
      arr[i * 4 + 1] = Math.random() * 2 - 1;
      arr[i * 4 + 2] = Math.random() * 2 - 1;
      arr[i * 4 + 3] = 1;
    }
    originTex = new DataTexture(arr, n, n, RGBAFormat, FloatType);
    originTex.minFilter = NearestFilter;
    originTex.magFilter = NearestFilter;
    originTex.needsUpdate = true;
    const rt = () =>
      new WebGLRenderTarget(n, n, {
        type: FloatType,
        format: RGBAFormat,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      });
    posA = rt();
    posB = rt();
    mCopy.uniforms.uTexture.value = originTex;
    pass(mCopy, posA);
    pass(mCopy, posB);
    const geo = new BufferGeometry();
    const p = new Float32Array(count * 3);
    const r = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      p[i * 3] = ((i % n) + 0.5) / n;
      p[i * 3 + 1] = (Math.floor(i / n) + 0.5) / n;
      r[i * 4] = Math.random();
      r[i * 4 + 1] = Math.random();
      r[i * 4 + 2] = Math.random();
      r[i * 4 + 3] = Math.random();
    }
    geo.setAttribute("position", new BufferAttribute(p, 3));
    geo.setAttribute("aRandom", new BufferAttribute(r, 4));
    points = new Points(geo, mPoints);
    points.frustumCulled = false;
    scene.add(points);
    placeCloud();
    canvas.dataset.particles = String(count);
    mSim.uniforms.tOrigin.value = originTex;
    mSim.uniforms.texelSize.value.set(1 / n, 1 / n);
    // A larger texture has smaller sprites per point: keep the cloud's overall brightness steady.
    mPoints.uniforms.uSize.value = n >= 512 ? 0.04 : n >= 256 ? 0.06 : 0.11;
    mPoints.uniforms.uGain.value = n >= 512 ? 1.5 : n >= 256 ? 2.4 : 6;
  };
  build(side);

  // ── input and loop ─────────────────────────────────────────────────────────────────────────────────────────────
  const mouse = { x: 0.5, y: 0.5, px: -1, py: -1, last: 0, seen: false };
  const gaze = new Vector3().copy(base);
  const onMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    mouse.x = (e.clientX - r.left) / r.width;
    mouse.y = (e.clientY - r.top) / r.height;
    mouse.seen = true;
  };
  window.addEventListener("pointermove", onMove, { passive: true });
  const onLost = (e: Event) => {
    e.preventDefault();
    running = false;
    cancelAnimationFrame(raf);
    opts.onLost?.();
  };
  canvas.addEventListener("webglcontextlost", onLost);

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    w = Math.max(1, Math.round(rect.width));
    h = Math.max(1, Math.round(rect.height));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    placeCloud();
  };
  resize();

  const camRot = new Matrix3();
  let last = 0;
  let time = 0;
  let slow = 0;
  let frames = 0;
  let disposed = false;

  const tick = (now: number) => {
    if (disposed || !running) return;
    raf = requestAnimationFrame(tick);
    const dt = clamp((now - last) / 1000, 0.001, 0.05);
    const ms = now - last;
    last = now;
    time += dt;
    const HZ = dt * 60;

    // Cursor: a splat of force and dye along the movement, and a small camera drift (the gaze).
    const px = mouse.x * w;
    const py = mouse.y * h;
    if (mouse.px >= 0 && mouse.seen) {
      const dx = px - mouse.px;
      const dy = py - mouse.py;
      const len = Math.hypot(dx, dy);
      if (len > 0.01) {
        const radius = (mapClamp(len, 0, 5, 0, 60) * 0.6) / 1500 + 0.0004;
        const mult = mapClamp(len, 0, 15, 0, 10);
        const steps = Math.min(4, Math.ceil(len / 10));
        for (let i = 1; i <= steps; i++) {
          const f = i / steps;
          // The pointer's delta is capped, so a slow frame (a big jump) cannot inject a huge force.
          splat(
            (mouse.px + dx * f) / w,
            1 - (mouse.py + dy * f) / h,
            clamp(dx, -40, 40) * mult,
            -clamp(dy, -40, 40) * mult,
            radius,
            w / h,
          );
        }
      }
    }
    mouse.px = px;
    mouse.py = py;
    mouse.last = now;
    gaze.set(base.x - (mouse.x * 2 - 1) * 0.6, base.y + (mouse.y * 2 - 1) * 0.5, base.z);
    camera.position.lerp(gaze, 0.05);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    points.updateMatrixWorld();

    stepFluid(dt);

    mSim.uniforms.tPos.value = posA.texture;
    mSim.uniforms.tVel.value = velocity.read.texture;
    mSim.uniforms.tDen.value = density.read.texture;
    mSim.uniforms.time.value = time;
    mSim.uniforms.HZ.value = HZ;
    mSim.uniforms.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    mSim.uniforms.uModel.value.copy(points.matrixWorld);
    camRot.setFromMatrix4(camera.matrixWorld);
    mSim.uniforms.uCamRot.value.copy(camRot);
    pass(mSim, posB);
    [posA, posB] = [posB, posA];

    mPoints.uniforms.tPos.value = posA.texture;
    mPoints.uniforms.time.value = time;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);

    // Quality governor: a sustained frame time over about 34 ms steps the particle count down one level (after a short grace
    // for shader compilation). The new, smaller cloud is settled before it is shown, so it never flashes as a random cube.
    frames++;
    if (!opts.lock && frames > 10) {
      slow = ms > 34 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 24 && side > 128) {
        slow = 0;
        frames = 0;
        build(side / 2);
        warm();
        opts.onQuality?.(side);
      }
    }
  };

  // Settle the cloud before the first visible frame, so it does not start as a random cube.
  const warm = () => {
    for (let i = 0; i < 40; i++) {
      mSim.uniforms.tPos.value = posA.texture;
      mSim.uniforms.tVel.value = velocity.read.texture;
      mSim.uniforms.tDen.value = density.read.texture;
      mSim.uniforms.HZ.value = 1;
      mSim.uniforms.time.value = i / 60;
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      points.updateMatrixWorld();
      mSim.uniforms.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      mSim.uniforms.uModel.value.copy(points.matrixWorld);
      camRot.setFromMatrix4(camera.matrixWorld);
      mSim.uniforms.uCamRot.value.copy(camRot);
      pass(mSim, posB);
      [posA, posB] = [posB, posA];
    }
  };
  warm();

  return {
    setActive(on) {
      if (disposed || on === running) return;
      running = on;
      if (on) {
        last = performance.now();
        mouse.px = -1;
        raf = requestAnimationFrame(tick);
      } else cancelAnimationFrame(raf);
    },
    resize,
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("webglcontextlost", onLost);
      for (const t of [
        velocity.read,
        velocity.write,
        density.read,
        density.write,
        pressure.read,
        pressure.write,
        divergence,
        curlRT,
        posA,
        posB,
      ])
        t.dispose();
      originTex.dispose();
      points.geometry.dispose();
      for (const m of [mCopy, mClear, mSplat, mCurl, mVort, mDiv, mPress, mGrad, mAdv, mSim, mPoints]) m.dispose();
      quad.geometry.dispose();
      releaseRenderer(renderer);
    },
  };
}
