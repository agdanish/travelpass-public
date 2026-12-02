import {
  BackSide,
  type BufferGeometry,
  CanvasTexture,
  Euler,
  FrontSide,
  Group,
  HalfFloatType,
  type IUniform,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { releaseRenderer } from "../../scene/motion";

/**
 * How it works scene engine (template "Design World"): a rotatable glass cuboid in front of a huge headline that is drawn on a
 * 2D canvas, so the glass can refract it with six-band chromatic dispersion. Two passes (back faces, then front faces) read
 * half-float render targets that hold the headline. Drag to rotate with inertia and a slow idle drift; the arrows and dots turn
 * the cube a quarter turn per step. In `still` mode (reduced motion) it draws on demand only: no loop, no inertia, no drift.
 */
export type CubeHandle = {
  /** Turn the cube by this many quarter turns about the vertical axis (negative turns the other way). */
  turn(quarters: number): void;
  /** Run or pause the loop (still mode renders on demand and ignores this). */
  setActive(on: boolean): void;
  resize(): void;
  dispose(): void;
};

type Options = {
  modelUrl: string;
  lines: [string, string, string];
  still: boolean;
  onReady: () => void;
};

const VERT = /* glsl */ `
varying vec3 vNormal;
varying vec3 vEye;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec4 mvPos = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPos;
  vNormal = normalize(normalMatrix * normal);
  vEye = normalize(mvPos.xyz);
}`;

const FRAG = /* glsl */ `
uniform sampler2D uTexture;
uniform vec2 uResolution;
uniform float uBackside;
uniform float uIorR; uniform float uIorY; uniform float uIorG; uniform float uIorC; uniform float uIorB; uniform float uIorP;
uniform float uRefractPower; uniform float uChromatic; uniform float uSaturation;
uniform float uShininess; uniform float uDiffuseness; uniform float uFresnelPower;
uniform vec3 uLight;
varying vec3 vNormal;
varying vec3 vEye;
const int LOOP = 16;

float specular(vec3 light, float shininess, float diffuseness, vec3 n, vec3 eye) {
  vec3 lightVec = normalize(-light);
  vec3 halfVec = normalize(lightVec + (-eye));
  return pow(max(dot(n, halfVec), 0.0), shininess) + max(0.0, dot(n, lightVec)) * diffuseness;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec3 n = normalize(vNormal);
  if (uBackside > 0.5) n = -n;
  vec3 eye = normalize(vEye);
  vec3 color = vec3(0.0);
  for (int i = 0; i < LOOP; i++) {
    float slide = float(i) / float(LOOP) * 0.045;
    vec3 rR = refract(eye, n, 1.0 / uIorR);
    vec3 rY = refract(eye, n, 1.0 / uIorY);
    vec3 rG = refract(eye, n, 1.0 / uIorG);
    vec3 rC = refract(eye, n, 1.0 / uIorC);
    vec3 rB = refract(eye, n, 1.0 / uIorB);
    vec3 rP = refract(eye, n, 1.0 / uIorP);
    float r = texture2D(uTexture, uv + rR.xy * (uRefractPower + slide * 1.0) * uChromatic).x * 0.5;
    vec3 tY = texture2D(uTexture, uv + rY.xy * (uRefractPower + slide * 1.0) * uChromatic).xyz;
    float y = (tY.x * 2.0 + tY.y * 2.0 - tY.z) / 6.0;
    float g = texture2D(uTexture, uv + rG.xy * (uRefractPower + slide * 2.0) * uChromatic).y * 0.5;
    vec3 tC = texture2D(uTexture, uv + rC.xy * (uRefractPower + slide * 2.5) * uChromatic).xyz;
    float c = (tC.y * 2.0 + tC.z * 2.0 - tC.x) / 6.0;
    float b = texture2D(uTexture, uv + rB.xy * (uRefractPower + slide * 3.0) * uChromatic).z * 0.5;
    vec3 tP = texture2D(uTexture, uv + rP.xy * (uRefractPower + slide * 1.0) * uChromatic).xyz;
    float p = (tP.z * 2.0 + tP.x * 2.0 - tP.y) / 6.0;
    float R = r + (2.0 * p + 2.0 * y - c) / 3.0;
    float G = g + (2.0 * y + 2.0 * c - p) / 3.0;
    float B = b + (2.0 * c + 2.0 * p - y) / 3.0;
    color += vec3(R, G, B);
  }
  color /= float(LOOP);
  float luma = dot(color, vec3(0.2125, 0.7154, 0.0721));
  color = mix(vec3(luma), color, uSaturation);
  float s = specular(uLight, uShininess, uDiffuseness, n, eye)
    + 0.6 * specular(vec3(1.0, 1.0, -1.0), uShininess * 0.6, uDiffuseness * 0.5, n, eye);
  color += s * (uBackside > 0.5 ? 0.35 : 1.0);
  float f = pow(1.0 + dot(eye, n), uFresnelPower);
  color = mix(color, vec3(1.0), f * (uBackside > 0.5 ? 0.25 : 0.55));
  color += vec3(0.004, 0.005, 0.007);
  gl_FragColor = vec4(color, 1.0);
#include <colorspace_fragment>
}`;

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const QUAD_FRAG = /* glsl */ `
uniform sampler2D uTex;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(uTex, vUv);
#include <colorspace_fragment>
}`;

const FOV = 30;
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);

function glassUniforms(back: boolean): Record<string, IUniform> {
  return {
    uTexture: { value: null },
    uResolution: { value: new Vector2(1, 1) },
    uBackside: { value: back ? 1 : 0 },
    uIorR: { value: 1.15 },
    uIorY: { value: 1.16 },
    uIorG: { value: 1.18 },
    uIorC: { value: 1.22 },
    uIorB: { value: 1.22 },
    uIorP: { value: 1.22 },
    uRefractPower: { value: back ? 0.22 : 0.3 },
    uChromatic: { value: 0.5 },
    uSaturation: { value: 1.08 },
    uShininess: { value: 90 },
    uDiffuseness: { value: 0.02 },
    uFresnelPower: { value: 5 },
    uLight: { value: new Vector3(-1, 1, 1) },
  };
}

/** The template's model, prepared as it does: uv, colour and tangent dropped, vertices merged, normals recomputed. */
async function loadCube(url: string): Promise<BufferGeometry> {
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const parts: BufferGeometry[] = [];
  gltf.scene.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    let g = m.geometry.clone();
    g.deleteAttribute("uv");
    g.deleteAttribute("color");
    g.deleteAttribute("tangent");
    g = mergeVertices(g, 1e-4);
    g.computeVertexNormals();
    g.applyMatrix4(m.matrixWorld);
    parts.push(g);
  });
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error("empty model");
  return merged;
}

/** Centred on its bounding box, largest dimension scaled to 1. */
function normalise(g: BufferGeometry): BufferGeometry {
  g.computeBoundingBox();
  const box = g.boundingBox;
  if (box) {
    const c = box.getCenter(new Vector3());
    const s = box.getSize(new Vector3());
    g.translate(-c.x, -c.y, -c.z);
    const k = 1 / Math.max(s.x, s.y, s.z);
    g.scale(k, k, k);
  }
  return g;
}

export function createCube(canvas: HTMLCanvasElement, opts: Options): CubeHandle {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);

  // Background: the headline canvas on a full-screen quad, in its own scene.
  const text = document.createElement("canvas");
  const tex = new CanvasTexture(text);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  const bgScene = new Scene();
  const bgMat = new ShaderMaterial({
    uniforms: { uTex: { value: tex } },
    vertexShader: QUAD_VERT,
    fragmentShader: QUAD_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), bgMat);
  quad.frustumCulled = false;
  bgScene.add(quad);
  const bgCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const scene = new Scene();
  const pivot = new Group();
  const spinner = new Group();
  spinner.quaternion.setFromEuler(new Euler(-0.42, 0.62, 0.18));
  pivot.add(spinner);
  scene.add(pivot);

  const backMat = new ShaderMaterial({
    uniforms: glassUniforms(true),
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: BackSide,
  });
  const frontMat = new ShaderMaterial({
    uniforms: glassUniforms(false),
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: FrontSide,
  });
  const rtBack = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const rtFront = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  backMat.uniforms.uTexture.value = rtBack.texture;
  frontMat.uniforms.uTexture.value = rtFront.texture;
  let cube: Mesh | null = null;

  let W = 1;
  let H = 1;
  let mobile = false;

  function drawHeadline() {
    const dpr = renderer.getPixelRatio();
    text.width = Math.max(1, Math.round(W * dpr));
    text.height = Math.max(1, Math.round(H * dpr));
    const g = text.getContext("2d") as CanvasRenderingContext2D;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
    let fs = Math.min(H * 0.21, W * (mobile ? 0.21 : 0.118));
    g.font = `800 ${fs}px Poppins, sans-serif`;
    const widest = Math.max(...opts.lines.map((l) => g.measureText(l).width));
    const limit = W * (mobile ? 0.9 : 0.5);
    if (widest > limit) fs *= limit / widest;
    g.font = `800 ${fs}px Poppins, sans-serif`;
    g.fillStyle = "#e9e9e9";
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    const cx = W * (mobile ? 0.5 : 0.505);
    const cy = H * (mobile ? 0.45 : 0.468);
    const gap = fs * 1.07;
    const cap = fs * 0.7;
    opts.lines.forEach((l, i) => {
      g.fillText(l, cx, cy + cap / 2 + (i - 1) * gap);
    });
    tex.needsUpdate = true;
  }

  function layout() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    mobile = W < 768 || W / H < 1;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const buf = renderer.getDrawingBufferSize(new Vector2());
    rtBack.setSize(buf.x, buf.y);
    rtFront.setSize(buf.x, buf.y);
    backMat.uniforms.uResolution.value.copy(buf);
    frontMat.uniforms.uResolution.value.copy(buf);
    drawHeadline();
    const visH = 2 * Math.tan((FOV * Math.PI) / 360) * 10;
    const visW = visH * (W / H);
    const sx = mobile ? 0.5 : 0.517;
    const sy = mobile ? 0.45 : 0.488;
    pivot.position.set((sx - 0.5) * visW, (0.5 - sy) * visH, 0);
    const px = Math.min(H * 0.44, W * (mobile ? 0.45 : 0.29));
    pivot.scale.setScalar((px / H) * visH);
  }

  function render() {
    renderer.autoClear = true;
    if (!cube) {
      renderer.setRenderTarget(null);
      renderer.render(bgScene, bgCamera);
      return;
    }
    renderer.setRenderTarget(rtBack);
    renderer.render(bgScene, bgCamera);
    renderer.setRenderTarget(rtFront);
    renderer.render(bgScene, bgCamera);
    renderer.autoClear = false;
    cube.material = backMat;
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.autoClear = true;
    renderer.render(bgScene, bgCamera);
    renderer.autoClear = false;
    renderer.clearDepth();
    cube.material = frontMat;
    renderer.render(scene, camera);
    renderer.autoClear = true;
  }

  // Interaction state.
  const q = new Quaternion();
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let vx = 0;
  let vy = 0;
  let releasedAt = -1e9;
  let spin = 0;
  let drift = 0;
  let raf = 0;
  let prev = 0;
  let active = false;
  let disposed = false;

  const rotate = (dx: number, dy: number) => {
    if (dx) spinner.quaternion.premultiply(q.setFromAxisAngle(AXIS_Y, dx));
    if (dy) spinner.quaternion.premultiply(q.setFromAxisAngle(AXIS_X, dy));
  };

  function tick(now: number) {
    raf = 0;
    if (disposed || !active) return;
    const f = Math.min(0.05, (now - prev) / 1000) * 60;
    prev = now;
    if (!dragging) {
      if (spin !== 0) {
        const step = spin * Math.min(1, 0.09 * f);
        rotate(step, 0);
        spin -= step;
        if (Math.abs(spin) < 0.0005) spin = 0;
        vx = 0;
        vy = 0;
      } else {
        rotate(vx * f, vy * f);
        const damp = 0.94 ** f;
        vx *= damp;
        vy *= damp;
      }
      // Idle drift: from load, and 0.6 s after a release, blended in over about a second.
      const target = (now - releasedAt) / 1000 > 0.6 ? 1 : 0;
      drift += (target - drift) * Math.min(1, f * 0.06);
      rotate(0.0035 * drift * f, 0.0012 * drift * f);
    }
    render();
    raf = requestAnimationFrame(tick);
  }

  const onDown = (e: PointerEvent) => {
    dragging = true;
    spin = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = e.timeStamp;
    vx = 0;
    vy = 0;
    canvas.classList.add("dragging");
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = (e.clientX - lastX) * 0.008;
    const dy = (e.clientY - lastY) * 0.008;
    const frames = Math.max(0.25, (e.timeStamp - lastT) / 16.67);
    vx = dx / frames;
    vy = dy / frames;
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = e.timeStamp;
    rotate(dx, dy);
    if (opts.still) render();
  };
  const onUp = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    releasedAt = performance.now();
    canvas.classList.remove("dragging");
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (opts.still) {
      vx = 0;
      vy = 0;
    }
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);

  const redrawText = () => {
    if (disposed) return;
    drawHeadline();
    if (!active || opts.still) render();
  };
  document.fonts.addEventListener("loadingdone", redrawText);

  // Fonts first (at most 2.5 s), then layout, the model, and the first frame.
  void Promise.race([
    Promise.all([document.fonts.load("800 100px Poppins"), document.fonts.ready]),
    new Promise((res) => setTimeout(res, 2500)),
  ]).then(async () => {
    if (disposed) return;
    layout();
    render();
    let geo: BufferGeometry;
    try {
      geo = normalise(await loadCube(opts.modelUrl));
    } catch {
      geo = new RoundedBoxGeometry(1, 1, 1, 8, 0.12);
    }
    if (disposed) {
      geo.dispose();
      return;
    }
    cube = new Mesh(geo, frontMat);
    spinner.add(cube);
    layout();
    render();
    opts.onReady();
  });

  return {
    turn(quarters) {
      if (opts.still) {
        rotate((quarters * Math.PI) / 2, 0);
        render();
      } else {
        spin += (quarters * Math.PI) / 2;
        vx = 0;
        vy = 0;
      }
    },
    setActive(on) {
      if (opts.still || disposed) return;
      active = on;
      if (on && !raf) {
        prev = performance.now();
        raf = requestAnimationFrame(tick);
      } else if (!on && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    resize() {
      if (disposed) return;
      layout();
      render();
    },
    dispose() {
      disposed = true;
      active = false;
      cancelAnimationFrame(raf);
      document.fonts.removeEventListener("loadingdone", redrawText);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      cube?.geometry.dispose();
      rtBack.dispose();
      rtFront.dispose();
      tex.dispose();
      backMat.dispose();
      frontMat.dispose();
      bgMat.dispose();
      quad.geometry.dispose();
      releaseRenderer(renderer);
    },
  };
}
