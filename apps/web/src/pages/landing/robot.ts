import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { releaseRenderer } from "../../scene/motion";

export type Robot = {
  /** Starts or pauses the frame loop (the page pauses it while hidden or off screen). */
  run(active: boolean): void;
  /** Stops for good and frees the renderer, its GL context, every geometry, material and texture. */
  destroy(): void;
};

type Look = { z: number; y: number; look: number; yaw: number; hy: number; hp: number; hr: number };

/**
 * The landing page's agent robot, built from three.js primitives and bundled with the app (the standalone page loaded three.js
 * from a CDN). The camera and the head follow the scroll (intro, then product and questions) and the pointer; the face is a
 * canvas texture (eyes that blink, a question mark in the last section). Transparent canvas: the page shows through, in
 * either theme.
 */
export function startRobot(canvas: HTMLCanvasElement): Robot {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envTarget = pmrem.fromScene(room, 0.04);
  room.dispose();
  scene.environment = envTarget.texture;
  const ENV = 0.9;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(0xfaf6ff, 0xd9d5e2, 0.7));
  const key = new THREE.DirectionalLight(0xfff6f0, 1.7);
  key.position.set(-3, 5, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 6;
  key.shadow.bias = -0.0005;
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 20 });
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xf4f0ff, 1.2);
  rim.position.set(4, 2, -4);
  scene.add(rim);
  const fill = new THREE.PointLight(0xb084fe, 2.2, 6);
  fill.position.set(-3.2, 1.2, 0.6);
  scene.add(fill);

  const phys = (o: THREE.MeshPhysicalMaterialParameters) =>
    new THREE.MeshPhysicalMaterial({ envMapIntensity: ENV, ...o });
  const shell = phys({ color: 0xecebf1, roughness: 0.38, clearcoat: 0.45, clearcoatRoughness: 0.3 });
  const shellLight = phys({ color: 0xf7f6fb, roughness: 0.34, clearcoat: 0.45, clearcoatRoughness: 0.3 });
  const dark = phys({ color: 0x1b1b1f, roughness: 0.55, metalness: 0.3 });
  const deep = phys({ color: 0x0f0f12, roughness: 0.6, metalness: 0.2 });
  const pedestalMat = phys({ color: 0x25252b, roughness: 0.9 });

  // The violet to teal ring texture (the brand gradient).
  const rc = document.createElement("canvas");
  rc.width = rc.height = 512;
  const rx = rc.getContext("2d") as CanvasRenderingContext2D;
  const cg =
    typeof rx.createConicGradient === "function"
      ? rx.createConicGradient(-Math.PI / 2, 256, 256)
      : rx.createLinearGradient(0, 0, 512, 512);
  for (const [o, c] of [
    [0, "#8248f3"],
    [0.25, "#9f6ffd"],
    [0.5, "#2dd4bf"],
    [0.75, "#9f6ffd"],
    [1, "#8248f3"],
  ] as const)
    cg.addColorStop(o, c);
  rx.fillStyle = cg;
  rx.fillRect(0, 0, 512, 512);
  const ringTex = new THREE.CanvasTexture(rc);
  ringTex.colorSpace = THREE.SRGBColorSpace;
  const ringMat = phys({
    map: ringTex,
    emissiveMap: ringTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.22,
    roughness: 0.5,
    clearcoat: 0.35,
  });

  // The face screen: eyes, or a question mark.
  const fc = document.createElement("canvas");
  fc.width = fc.height = 512;
  const fx = fc.getContext("2d") as CanvasRenderingContext2D;
  const faceTex = new THREE.CanvasTexture(fc);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  let mode: "eyes" | "quote" = "eyes";
  let alpha = 1;
  let blinkAt = 3;
  let blinkT = -1;
  let dirty = false;
  const drawFace = (squash = 1) => {
    fx.globalAlpha = 1;
    fx.shadowBlur = 0;
    fx.fillStyle = "#000";
    fx.fillRect(0, 0, 512, 512);
    fx.globalAlpha = alpha;
    fx.fillStyle = "#fff";
    fx.shadowColor = "#fff";
    fx.shadowBlur = 18;
    if (mode === "eyes") {
      for (const [x, y] of [
        [196, 262],
        [316, 252],
      ] as const) {
        fx.beginPath();
        fx.ellipse(x, y, 30, 38 * squash, 0, 0, Math.PI * 2);
        fx.fill();
      }
    } else {
      fx.font = '900 420px "Arial Black", Arial, sans-serif';
      fx.textAlign = "center";
      fx.textBaseline = "alphabetic";
      const m = fx.measureText("?");
      const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      fx.fillText("?", 256, 256 + h / 2 - m.actualBoundingBoxDescent);
    }
    faceTex.needsUpdate = true;
  };
  drawFace();

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const rbox = (w: number, h: number, d: number, r: number, mat: THREE.Material) =>
    mesh(new RoundedBoxGeometry(w, h, d, 4, r), mat);
  const ball = (r: number, mat: THREE.Material) => mesh(new THREE.SphereGeometry(r, 24, 16), mat);
  const rr = <T extends THREE.Path>(P: new () => T, w: number, h: number, r: number): T => {
    const p = new P();
    const x = -w / 2;
    const y = -h / 2;
    p.moveTo(x + r, y);
    p.lineTo(x + w - r, y);
    p.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
    p.lineTo(x + w, y + h - r);
    p.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
    p.lineTo(x + r, y + h);
    p.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
    p.lineTo(x, y + r);
    p.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
    return p;
  };
  const remapUV = <G extends THREE.BufferGeometry>(g: G): G => {
    g.computeBoundingBox();
    const b = g.boundingBox as THREE.Box3;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (pos.getX(i) - b.min.x) / (b.max.x - b.min.x), (pos.getY(i) - b.min.y) / (b.max.y - b.min.y));
    uv.needsUpdate = true;
    return g;
  };
  const frame = (
    ow: number,
    oh: number,
    or: number,
    iw: number,
    ih: number,
    ir: number,
    depth: number,
    bevel: number,
  ) => {
    const s = rr(THREE.Shape, ow, oh, or);
    s.holes.push(rr(THREE.Path, iw, ih, ir));
    return remapUV(
      new THREE.ExtrudeGeometry(s, {
        depth,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 16,
      }),
    );
  };
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  // The robot.
  const robot = new THREE.Group();
  scene.add(robot);
  const body = new THREE.Group();
  robot.add(body);

  const head = new THREE.Group();
  head.position.y = 0.78;
  body.add(head);
  const skull = rbox(1.5, 1.42, 1.3, 0.2, shell);
  skull.position.y = 0.78;
  head.add(skull);
  const back = rbox(1.28, 1.14, 0.9, 0.14, deep);
  back.position.set(0, 0.78, -0.42);
  head.add(back);
  for (let i = 0; i < 26; i++) {
    const top = i % 3 === 0;
    const bar = mesh(new THREE.BoxGeometry(0.04 + rand() * 0.22, 0.025, 0.025), dark);
    if (top) bar.position.set((rand() - 0.5) * 1.0, 0.78 + 0.585, -0.42 + (rand() - 0.5) * 0.7);
    else bar.position.set((rand() - 0.5) * 1.05, 0.78 + (rand() - 0.5) * 0.95, -0.885);
    if (rand() > 0.5) bar.rotation.y = (Math.PI / 2) * (top ? 1 : 0);
    if (!top && rand() > 0.6) bar.rotation.z = Math.PI / 2;
    head.add(bar);
  }
  const ring = mesh(frame(1.5, 1.44, 0.3, 1.08, 1.02, 0.2, 0.1, 0.03), ringMat);
  ring.position.set(0, 0.78, 0.6);
  head.add(ring);
  const bezel = mesh(frame(1.08, 1.02, 0.2, 0.96, 0.9, 0.16, 0.05, 0), shellLight);
  bezel.position.set(0, 0.78, 0.62);
  head.add(bezel);
  const screenGeo = remapUV(new THREE.ShapeGeometry(rr(THREE.Shape, 0.9, 0.84, 0.13), 16));
  const screen = new THREE.Mesh(
    screenGeo,
    phys({
      color: 0x050507,
      roughness: 0.15,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      emissive: 0xffffff,
      emissiveMap: faceTex,
      emissiveIntensity: 1.6,
    }),
  );
  screen.position.set(0, 0.78, 0.665);
  head.add(screen);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 32), shellLight);
    ear.rotation.z = Math.PI / 2;
    ear.position.set(s * 0.8, 0.78, 0);
    head.add(ear);
    const cap = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.06, 32), dark);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(s * 0.9, 0.78, 0);
    head.add(cap);
  }
  const cable = mesh(new THREE.TorusGeometry(0.22, 0.032, 10, 32, Math.PI), dark);
  cable.position.set(0.9, 0.56, -0.26);
  cable.rotation.set(0, Math.PI / 2, Math.PI);
  head.add(cable);

  const neck = mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.36, 24), dark);
  neck.position.y = 0.72;
  body.add(neck);
  body.add(rbox(1.22, 1.12, 0.92, 0.24, shell));
  const chestTop = rbox(1.02, 0.16, 0.74, 0.07, shellLight);
  chestTop.position.y = 0.52;
  body.add(chestTop);
  [0x9f6ffd, 0x8248f3, 0x2dd4bf].forEach((c, i) => {
    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 12),
      new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.2 }),
    );
    led.position.set((i - 1) * 0.16, 0.22, 0.465);
    body.add(led);
  });
  for (const s of [-1, 1]) {
    const slot = mesh(new THREE.BoxGeometry(0.09, 0.32, 0.04), deep);
    slot.position.set(s * 0.3, -0.14, 0.46);
    body.add(slot);
    const lip = mesh(new THREE.TorusGeometry(0.06, 0.018, 8, 16, Math.PI), dark);
    lip.position.set(s * 0.3, 0.04, 0.47);
    body.add(lip);
  }
  const pelvis = rbox(0.92, 0.22, 0.72, 0.08, dark);
  pelvis.position.y = -0.62;
  body.add(pelvis);

  const arms: { shoulder: THREE.Group; fore: THREE.Group; s: number }[] = [];
  for (const s of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(s * 0.76, 0.34, 0);
    shoulder.rotation.z = s * 0.16;
    body.add(shoulder);
    shoulder.add(ball(0.14, dark));
    const upper = rbox(0.26, 0.48, 0.3, 0.1, shell);
    upper.position.y = -0.3;
    shoulder.add(upper);
    const elbow = ball(0.11, dark);
    elbow.position.y = -0.58;
    shoulder.add(elbow);
    const fore = new THREE.Group();
    fore.position.y = -0.58;
    fore.rotation.x = -0.35;
    shoulder.add(fore);
    const hand = rbox(0.3, 0.34, 0.32, 0.1, shellLight);
    hand.position.y = -0.26;
    fore.add(hand);
    const thumb = rbox(0.08, 0.16, 0.1, 0.035, shellLight);
    thumb.position.set(-s * 0.17, -0.2, 0.06);
    fore.add(thumb);
    arms.push({ shoulder, fore, s });
  }
  for (const s of [-1, 1]) {
    const hip = ball(0.13, dark);
    hip.position.set(s * 0.3, -0.76, 0);
    body.add(hip);
    const leg = rbox(0.4, 0.4, 0.46, 0.1, shell);
    leg.position.set(s * 0.3, -1.0, 0);
    body.add(leg);
    const ankle = ball(0.09, dark);
    ankle.position.set(s * 0.3, -1.24, 0);
    body.add(ankle);
    const foot = rbox(0.46, 0.16, 0.62, 0.06, shellLight);
    foot.position.set(s * 0.3, -1.34, 0.06);
    body.add(foot);
  }
  const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.6, 1.7), pedestalMat);
  pedestal.position.y = -2.22;
  pedestal.receiveShadow = true;
  scene.add(pedestal);

  // Camera states: the intro, then the product (the questions reuse it).
  const A: Look = { z: 11.6, y: 1.1, look: 0.55, yaw: -0.42, hy: -0.6, hp: 0.16, hr: 0.22 };
  const B: Look = { z: 6.9, y: 1.95, look: 1.72, yaw: -0.2, hy: -0.06, hp: 0.04, hr: 0 };
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  let p = 0;
  let mx = 0;
  let my = 0;
  let tx = 0;
  let ty = 0;
  const onMove = (e: PointerEvent) => {
    tx = (e.clientX / window.innerWidth) * 2 - 1;
    ty = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener("pointermove", onMove, { passive: true });

  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  const clock = new THREE.Clock();
  const frameLoop = () => {
    const t = clock.getElapsedTime();
    const target = Math.min(2, Math.max(0, window.scrollY / window.innerHeight));
    p += (target - p) * 0.08;
    mx += (tx - mx) * 0.06;
    my += (ty - my) * 0.06;
    const k = ease(Math.min(1, p));
    const zMul = window.innerWidth < 900 ? 1.25 : 1;
    camera.position.set(mx * 0.25, lerp(A.y, B.y, k) - my * 0.1, lerp(A.z, B.z, k) * zMul);
    camera.lookAt(0, lerp(A.look, B.look, k), 0);
    robot.rotation.y = lerp(A.yaw, B.yaw, k) + mx * 0.12;
    body.position.y = Math.sin(t * 1.4) * 0.02;
    head.rotation.set(
      lerp(A.hp, B.hp, k) + my * 0.18 + Math.sin(t * 0.9) * 0.02,
      lerp(A.hy, B.hy, k) + mx * 0.45,
      lerp(A.hr, B.hr, k) + Math.sin(t * 0.7) * 0.02,
    );
    for (const { shoulder, fore, s } of arms) {
      shoulder.rotation.x = Math.sin(t * 1.4 + s) * 0.05;
      fore.rotation.x = -0.35 + Math.sin(t * 1.4 + s) * 0.06;
    }

    // The face: eyes until the questions section, then a question mark.
    const want = p > 1.55 ? "quote" : "eyes";
    if (want !== mode) {
      mode = want;
      alpha = 0;
    }
    let squash = 1;
    if (mode === "eyes") {
      if (t > blinkAt && blinkT < 0) blinkT = t;
      if (blinkT >= 0) {
        const u = (t - blinkT) / 0.18;
        if (u >= 1) {
          blinkT = -1;
          dirty = true;
          blinkAt = t + 2.5 + Math.random() * 3;
        } else squash = 1 - 0.9 * Math.sin(Math.PI * u);
      }
    }
    if (alpha < 1 || squash !== 1 || blinkT >= 0 || dirty) {
      dirty = false;
      alpha = Math.min(1, alpha + 0.05);
      drawFace(squash);
    }
    renderer.render(scene, camera);
  };

  let running = false;
  let disposed = false;
  let compiled = false;
  const free = () => {
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const x of mats) x.dispose();
    });
    ringTex.dispose();
    faceTex.dispose();
    envTarget.dispose();
    pmrem.dispose();
    releaseRenderer(renderer);
  };
  // The first render would otherwise wait synchronously for all physical-material shaders, freezing navigation.
  // Keep shader compilation off the animation loop; a visit that ends before it finishes must never restart the renderer.
  const compilation = renderer.compileAsync(scene, camera).then(() => {
    compiled = true;
    if (!disposed && running) renderer.setAnimationLoop(frameLoop);
  });
  return {
    run(active) {
      if (disposed) return;
      if (active === running) return;
      running = active;
      renderer.setAnimationLoop(active && compiled ? frameLoop : null);
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      running = false;
      renderer.setAnimationLoop(null);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      // compileAsync polls the renderer's material properties: keep them valid until that polling ends.
      if (compiled) free();
      else void compilation.then(free, free);
    },
  };
}
