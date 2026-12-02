import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { claimScene, useInView, useMedia, useMotion, usePageVisible, webglAvailable } from "../../scene/motion";
import { useTheme } from "../../theme-provider";
import { useAfterBuild } from "./defer";
import { ST } from "./story-copy";

/**
 * The reviewer path's opening illustration: a plain payment instruction (the "paper") that tears open where the visitor
 * moves, showing what TravelPass adds underneath (both institutions' consents, the policy checks, the owner approvals and
 * the HSK mainnet record). Decorative: the same facts are in text next to it, and the canvas is aria-hidden.
 *
 * WebGL2 path: one fragment shader composites two textures drawn on 2D canvases from the theme tokens, with a hole
 * field (opening base hole + up to 18 bounded cursor tears, smooth union, three octaves of edge noise), a fibrous paper
 * rim, a lifted lip and a shadow into the opening. It renders only while on screen, the tab visible and motion allowed,
 * and idles when nothing moves. Reduced motion, no accelerated WebGL or a lost context: a static 2D torn composition.
 * Start-up (painting both layers, compiling the shaders, uploading the textures) waits until the page is built and its
 * transition has ended (`useAfterBuild`); until then the frame shows its themed surface.
 */
export type HeroFacts = { pairs: [string, string][]; anchor: string };

const MAX_TEARS = 18;
const VERT = `#version 300 es
in vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uPaper; uniform sampler2D uReveal;
uniform vec2 uRes; uniform float uTime; uniform float uOpen; uniform vec2 uShift;
uniform vec3 uTears[${MAX_TEARS}]; uniform int uCount; uniform vec3 uCore; uniform float uDark;
out vec4 o;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), u.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 4; k++) { s += a * n(p); p *= 2.03; a *= 0.5; } return s; }
float smax(float a, float b, float k){ float t = clamp(0.5 + 0.5*(a-b)/k, 0.0, 1.0); return mix(b, a, t) + k*t*(1.0-t); }
void main(){
  vec2 frag = gl_FragCoord.xy; vec2 uv = frag / uRes; uv.y = 1.0 - uv.y;
  vec2 p = (frag - 0.5*uRes) / uRes.y; p.y = -p.y;
  // hole field: positive where the paper is torn away
  vec2 c = vec2(0.0, 0.02); vec2 d = p - c; d.x *= 0.86;
  float base = 0.27 * uOpen + (fbm(p*3.0 + 7.0) - 0.5) * 0.16 * uOpen - length(d);
  if (uOpen <= 0.001) base = -1.0;
  float f = base;
  for (int i = 0; i < ${MAX_TEARS}; i++) { if (i >= uCount) break; vec3 t = uTears[i];
    f = smax(f, t.z - length(p - t.xy), 0.045); }
  f += (n(p*13.0) - 0.5)*0.05 + (n(p*42.0) - 0.5)*0.022 + (n(p*120.0) - 0.5)*0.006;
  vec2 paperUv = uv + uShift*0.006; vec2 revealUv = (uv - 0.5) * 0.92 + 0.5 - uShift*0.016;
  vec3 paper = texture(uPaper, paperUv).rgb; vec3 reveal = texture(uReveal, revealUv).rgb;
  float core = mix(0.007, 0.023, n(p*9.0 + 3.0));
  vec3 col;
  if (f > 0.0) {
    float shade = mix(0.42, 1.0, smoothstep(0.0, 0.075, f));
    col = reveal * shade;
  } else if (f > -core) {
    float fib = n(p*260.0) * 0.06 + n(p*90.0) * 0.04;
    col = uCore - fib - smoothstep(-core, 0.0, f) * 0.06;
  } else {
    float lip = 1.0 - (1.0 - smoothstep(-core - 0.05, -core, f)) * 0.0;
    float dark = smoothstep(-core - 0.05, -core, f) * (0.13 + 0.07 * uDark);
    col = paper * (1.0 - dark) * lip;
    col += smoothstep(-core - 0.006, -core, f) * 0.05;
  }
  col += (h(frag + uTime) - 0.5) * 0.012;
  o = vec4(col, 1.0);
}`;

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";

/** Draws the two layers on 2D canvases from the current theme tokens (rebuilt when the theme, language or size change). */
function drawLayers(w: number, h: number, dark: boolean, copy: (typeof ST)["en"]["hero"], facts: HeroFacts) {
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return [c, c.getContext("2d") as CanvasRenderingContext2D] as const;
  };
  const s = h / 600;
  const mono = `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
  const sans = `"Inter", "Pretendard Variable", system-ui, sans-serif`;

  // The paper: a bare payment instruction on a ruled sheet.
  const [paper, p] = mk();
  p.fillStyle = dark ? token("--tp-surface-raised") : "#fbfbfa";
  p.fillRect(0, 0, w, h);
  // Paper grain: random specks at random faint alphas. The alphas are drawn in 8 levels with one fill per level (one
  // colour parse and one fill call each instead of one per speck); below 3% opacity the steps are invisible.
  const LEVELS = 8;
  const grain = Array.from({ length: LEVELS }, () => new Path2D());
  for (let i = 0; i < 9000 * (w / 1200); i++)
    grain[Math.floor(Math.random() * LEVELS)]?.rect(Math.random() * w, Math.random() * h, 1.2 * s, 1.2 * s);
  grain.forEach((g, k) => {
    const a = ((k + 0.5) / LEVELS) * (dark ? 0.025 : 0.03);
    p.fillStyle = dark ? `rgba(255,255,255,${a})` : `rgba(20,20,30,${a})`;
    p.fill(g);
  });
  p.strokeStyle = dark ? "rgba(255,255,255,0.06)" : "rgba(20,20,40,0.07)";
  p.lineWidth = 1;
  for (let y = 30 * s; y < h; y += 34 * s) {
    p.beginPath();
    p.moveTo(0, y);
    p.lineTo(w, y);
    p.stroke();
  }
  p.fillStyle = dark ? token("--tp-text-subtle") : "#6b6b76";
  p.font = `600 ${15 * s}px ${mono}`;
  const keys = copy.layers.surface;
  const vals = [facts.pairs.find(([k]) => k === "pay_to")?.[1] ?? "0x…", ...copy.layers.surfaceValues];
  const cols = Math.max(1, Math.round(w / (430 * s)));
  for (let col = 0; col < cols; col++) {
    const x0 = (col + 0.08) * (w / cols);
    let y = 100 * s;
    p.fillStyle = dark ? token("--tp-text-muted") : "#3f3f46";
    p.fillText("POST /agent/payments", x0, y);
    y += 34 * s * 1.4;
    for (let r = 0; y < h - 20 * s; r++) {
      const k = keys[r % keys.length] ?? "";
      const v = vals[r % vals.length] ?? "";
      p.fillStyle = dark ? token("--tp-text-subtle") : "#8a8a95";
      p.fillText(`${k}:`, x0, y);
      p.fillStyle = dark ? token("--tp-text-muted") : "#2a2a33";
      p.fillText(v, x0 + 110 * s, y);
      y += 34 * s;
    }
  }

  // The trust layer: what both institutions and the signer bound to that payment, and where it is recorded.
  const [reveal, r] = mk();
  const g = r.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, dark ? "#120d22" : "#1b1338");
  g.addColorStop(1, dark ? "#07131a" : "#0d2430");
  r.fillStyle = g;
  r.fillRect(0, 0, w, h);
  const verified = token("--tp-verified");
  const primaryText = dark ? token("--tp-primary-text") : "#c4a6ff";
  r.strokeStyle = "rgba(196,166,255,0.10)";
  for (let x = 0; x < w; x += 28 * s) {
    r.beginPath();
    r.moveTo(x, 0);
    r.lineTo(x, h);
    r.stroke();
  }
  for (let y = 0; y < h; y += 28 * s) {
    r.beginPath();
    r.moveTo(0, y);
    r.lineTo(w, y);
    r.stroke();
  }
  // a hash rain of the real mainnet transaction, faint
  r.font = `500 ${11 * s}px ${mono}`;
  r.fillStyle = "rgba(113,222,205,0.10)";
  for (let y = 18 * s; y < h; y += 22 * s) r.fillText(facts.anchor.repeat(6), -((y * 7) % (200 * s)), y);
  // the approvals, as seals: every approval tiled faintly (any tear shows one), the four that decide in the centre,
  // sized to the opening (about 0.54 h tall, 0.62 h wide) so none is cut at its first reveal
  const items = copy.layers.reveal;
  const seal = (label: string, x: number, y: number, cw: number, ch: number, strong: boolean, alpha: number) => {
    r.globalAlpha = alpha;
    r.fillStyle = strong ? "rgba(11,17,32,0.88)" : "rgba(255,255,255,0.05)";
    r.strokeStyle = strong ? verified : "rgba(196,166,255,0.35)";
    r.lineWidth = (strong ? 1.6 : 1) * (ch / 44);
    r.beginPath();
    r.roundRect(x, y, cw, ch, ch * 0.2);
    r.fill();
    r.stroke();
    const cx = x + ch * 0.5;
    const cy = y + ch / 2;
    const k = ch / 44;
    r.fillStyle = verified;
    r.beginPath();
    r.arc(cx, cy, 9 * k, 0, Math.PI * 2);
    r.fill();
    r.strokeStyle = "#0b1a1a";
    r.lineWidth = 2.2 * k;
    r.beginPath();
    r.moveTo(cx - 4.5 * k, cy);
    r.lineTo(cx - 1 * k, cy + 3.5 * k);
    r.lineTo(cx + 5 * k, cy - 4 * k);
    r.stroke();
    r.fillStyle = "#f4f1ff";
    r.font = `600 ${Math.round(ch * 0.33)}px ${sans}`;
    r.textAlign = "left";
    r.fillText(label, x + ch * 0.95, cy + ch * 0.12, cw - ch * 1.15);
    r.globalAlpha = 1;
  };
  const tw = Math.max(200 * s, w / 4.2);
  const th = 40 * s;
  for (let row = 0, y = 14 * s; y < h; row++, y += th + 18 * s)
    for (let x = -((row * 97 * s) % tw); x < w; x += tw + 16 * s)
      seal(items[(row * 3 + Math.round(x / tw) + 8) % items.length] ?? "", x, y, tw, th, false, 0.42);
  const key = [items[0], items[1], items[3], items[items.length - 1]];
  const cw = 0.46 * h;
  const ch = 0.066 * h;
  const gap = 0.016 * h;
  const top = h / 2 - (key.length * ch + (key.length - 1) * gap + 0.05 * h) / 2;
  r.fillStyle = "rgba(8,10,22,0.55)";
  r.beginPath();
  r.ellipse(w / 2, h / 2, 0.36 * h, 0.3 * h, 0, 0, Math.PI * 2);
  r.fill();
  key.forEach((label, i) => {
    seal(label ?? "", w / 2 - cw / 2, top + i * (ch + gap), cw, ch, true, 1);
  });
  r.font = `500 ${Math.round(0.022 * h)}px ${mono}`;
  r.fillStyle = primaryText;
  r.textAlign = "center";
  r.fillText(facts.anchor.trim(), w / 2, top + key.length * (ch + gap) + 0.03 * h);
  return { paper, reveal };
}

type Tear = { x: number; y: number; born: number; life: number; r: number };

export function TearHero({ facts }: { facts: HeroFacts }) {
  const { lang } = useI18n();
  const copy = ST[lang].hero;
  const { theme } = useTheme();
  const dark = theme === "dark";
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { allowed } = useMotion();
  const visible = usePageVisible();
  const inView = useInView(box, "80px");
  const coarse = useMedia("(pointer: coarse)");
  // null until the renderer is chosen, after the page transition: nothing is painted twice.
  const [mode, setMode] = useState<"gl" | "still" | null>(null);
  const booted = useAfterBuild();
  const [touched, setTouched] = useState(false);
  const st = useRef({
    tears: [] as Tear[],
    open: 0,
    openStart: 0,
    pointer: null as null | { x: number; y: number },
    last: null as null | { x: number; y: number },
    shift: [0, 0],
    dirty: true,
  });

  // Choose the renderer once motion preferences are known and the page transition has ended.
  useEffect(() => {
    if (booted) setMode(allowed && webglAvailable() ? "gl" : "still");
  }, [allowed, booted]);

  // Static composition (also the reduced-motion and no-WebGL path).
  useEffect(() => {
    if (mode !== "still") return;
    const el = canvas.current;
    const b = box.current;
    if (!el || !b) return;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(b.clientWidth * dpr));
      const h = Math.max(1, Math.round(b.clientHeight * dpr));
      el.width = w;
      el.height = h;
      const { paper, reveal } = drawLayers(w, h, dark, copy, facts);
      const ctx = el.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(paper, 0, 0);
      const path = new Path2D();
      const R = 0.3 * h;
      for (let i = 0; i <= 180; i++) {
        const a = (i / 180) * Math.PI * 2;
        const wob =
          Math.sin(a * 3 + 1.3) * 0.05 +
          Math.sin(a * 7 + 0.4) * 0.03 +
          Math.sin(a * 23) * 0.012 +
          Math.sin(a * 61 + 2) * 0.006;
        const rr = R * (1 + wob);
        const x = w / 2 + Math.cos(a) * rr * 1.16;
        const y = h / 2 + Math.sin(a) * rr;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.35)";
      ctx.shadowBlur = 24 * dpr;
      ctx.fillStyle = "#000";
      ctx.fill(path);
      ctx.restore();
      ctx.save();
      ctx.clip(path);
      ctx.drawImage(reveal, 0, 0);
      ctx.restore();
      ctx.lineWidth = 7 * dpr;
      ctx.strokeStyle = dark ? "#d9d5e4" : "#ffffff";
      ctx.stroke(path);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(b);
    return () => ro.disconnect();
  }, [mode, dark, copy, facts]);

  // WebGL composition.
  useEffect(() => {
    if (mode !== "gl" || !(allowed && visible && inView)) return;
    const el = canvas.current;
    const b = box.current;
    if (!el || !b) return;
    const gl = el.getContext("webgl2", { antialias: false, premultipliedAlpha: false });
    if (!gl) {
      setMode("still");
      return;
    }
    const sh = (type: number, src: string) => {
      const x = gl.createShader(type) as WebGLShader;
      gl.shaderSource(x, src);
      gl.compileShader(x);
      return x;
    };
    const prog = gl.createProgram() as WebGLProgram;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setMode("still");
      return;
    }
    // (bound under another name: the WebGL method is not a React hook)
    const activate = gl.useProgram.bind(gl);
    activate(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uni = (n: string) => gl.getUniformLocation(prog, n);
    const texs = [gl.createTexture(), gl.createTexture()];
    const upload = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.min(2200, Math.round(b.clientWidth * dpr)));
      const h = Math.max(1, Math.round((w / Math.max(1, b.clientWidth)) * b.clientHeight));
      el.width = w;
      el.height = h;
      gl.viewport(0, 0, w, h);
      const { paper, reveal } = drawLayers(w, h, dark, copy, facts);
      [paper, reveal].forEach((src, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, texs[i] as WebGLTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      });
      gl.uniform1i(uni("uPaper"), 0);
      gl.uniform1i(uni("uReveal"), 1);
      gl.uniform2f(uni("uRes"), w, h);
      const core = dark ? [0.84, 0.82, 0.88] : [0.985, 0.98, 0.965];
      gl.uniform3f(uni("uCore"), core[0] as number, core[1] as number, core[2] as number);
      gl.uniform1f(uni("uDark"), dark ? 1 : 0);
      st.current.dirty = true;
    };
    upload();
    const s = st.current;
    if (!s.openStart) s.openStart = performance.now() + 350;
    const tearsBuf = new Float32Array(MAX_TEARS * 3);
    let raf = 0;
    let lost = false;
    const frame = (now: number) => {
      raf = 0;
      if (lost) return;
      const t = Math.max(0, (now - s.openStart) / 1500);
      const ease = t >= 1 ? 1 : 1 - (1 - t) ** 4 + Math.sin(Math.min(1, t) * Math.PI) * 0.04;
      s.open = now < s.openStart ? 0 : ease;
      s.tears = s.tears.filter((x) => now - x.born < x.life);
      let n = 0;
      for (const x of s.tears.slice(-MAX_TEARS + 1)) {
        const age = (now - x.born) / x.life;
        const grow = Math.min(1, age / 0.07);
        const shrink = 1 - (age < 0.5 ? 0 : (age - 0.5) / 0.5) ** 2 * (3 - 2 * ((age - 0.5) / 0.5));
        tearsBuf.set([x.x, x.y, x.r * grow * Math.max(0, shrink)], n++ * 3);
      }
      if (s.pointer && n < MAX_TEARS) tearsBuf.set([s.pointer.x, s.pointer.y, 0.075], n++ * 3);
      gl.uniform3fv(uni("uTears"), tearsBuf);
      gl.uniform1i(uni("uCount"), n);
      gl.uniform1f(uni("uOpen"), s.open);
      gl.uniform1f(uni("uTime"), now % 1000);
      gl.uniform2f(uni("uShift"), s.shift[0] as number, s.shift[1] as number);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      s.dirty = false;
      // Keep animating only while something moves.
      if (t < 1 || s.tears.length || s.pointer) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf && !lost) raf = requestAnimationFrame(frame);
    };
    const toP = (e: PointerEvent) => {
      const rc = el.getBoundingClientRect();
      return {
        x: (e.clientX - rc.left - rc.width / 2) / rc.height,
        y: (e.clientY - rc.top - rc.height / 2) / rc.height,
      };
    };
    const move = (e: PointerEvent) => {
      const q = toP(e);
      s.pointer = q;
      s.shift = [q.x, q.y];
      setTouched(true);
      if (!s.last || Math.hypot(q.x - s.last.x, q.y - s.last.y) > 0.055) {
        s.tears.push({ ...q, born: performance.now(), life: 2800, r: 0.085 + Math.random() * 0.03 });
        if (s.tears.length > MAX_TEARS) s.tears.shift();
        s.last = q;
      }
      kick();
    };
    const leave = () => {
      s.pointer = null;
      kick();
    };
    const down = (e: PointerEvent) => {
      const q = toP(e);
      s.tears.push({ ...q, born: performance.now(), life: 4200, r: 0.17 });
      if (s.tears.length > MAX_TEARS) s.tears.shift();
      setTouched(true);
      kick();
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const onRestored = () => setMode("still");
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointercancel", leave);
    el.addEventListener("pointerdown", down);
    el.addEventListener("webglcontextlost", onLost);
    el.addEventListener("webglcontextrestored", onRestored);
    let rt = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = window.setTimeout(() => {
        upload();
        kick();
      }, 120);
    });
    ro.observe(b);
    const release = claimScene(() => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    });
    kick();
    return () => {
      release();
      ro.disconnect();
      clearTimeout(rt);
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointercancel", leave);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("webglcontextlost", onLost);
      el.removeEventListener("webglcontextrestored", onRestored);
      for (const t of texs) gl.deleteTexture(t);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    };
  }, [mode, allowed, visible, inView, dark, copy, facts]);

  const shown = mode ?? "still";
  return (
    <div
      ref={box}
      className="tp-tear relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-line bg-surface-raised shadow-sm max-sm:aspect-[5/4]"
      data-testid="tear-hero"
      data-renderer={shown}
    >
      <div aria-hidden="true" className="absolute inset-0">
        <canvas
          key={shown}
          ref={canvas}
          className={`absolute inset-0 size-full ${shown === "gl" ? "cursor-crosshair touch-pan-y" : ""}`}
        />
      </div>
      <p className="sr-only">{copy.canvasAlt}</p>
      <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-surface/85 px-2 py-1 text-caption text-fg-muted backdrop-blur-sm">
        {copy.surfaceLabel}
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-md bg-primary-subtle/90 px-2 py-1 text-caption font-medium text-primary-text backdrop-blur-sm">
        {copy.revealLabel}
      </span>
      {shown === "gl" ? (
        <span
          className={`pointer-events-none absolute inset-x-3 bottom-3 mx-auto w-fit max-w-[calc(100%-1.5rem)] text-balance text-center rounded-full bg-surface/85 px-3 py-1 text-overline uppercase text-fg-muted backdrop-blur-sm transition-opacity duration-500 ${touched ? "opacity-0" : "opacity-100"}`}
        >
          {coarse ? copy.hintTouch : copy.hintPointer}
        </span>
      ) : (
        <span className="pointer-events-none absolute inset-x-3 bottom-3 mx-auto w-fit max-w-[calc(100%-1.5rem)] text-balance text-center rounded-full bg-surface/85 px-3 py-1 text-caption text-fg-subtle backdrop-blur-sm">
          {copy.still}
        </span>
      )}
    </div>
  );
}
