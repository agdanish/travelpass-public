import { useEffect, useRef } from "react";

/*
 * The FAQ scene's halftone field (template "Halftone"): a fixed grid of round dots that swell and shrink at their own pace,
 * thin and ragged at the top, dense and pale lower down, with the dots near the pointer swelling. The ramp is the brand violet
 * (violet 600, 400, 200) where the template's runs amber to peach. Drawn with a 2D canvas; the loop only runs while the scene
 * is on screen and motion is allowed. In "calm" mode (reduced motion, ?motion=off) the field is drawn once, at a fixed size.
 */
const C0 = [130, 72, 243] as const;
const C1 = [176, 132, 254] as const;
const C2 = [212, 191, 254] as const;

const hash = (i: number, j: number) => {
  const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return h - Math.floor(h);
};
const mix = (a: readonly number[], b: readonly number[], t: number) =>
  `rgb(${[0, 1, 2].map((k) => Math.round((a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * t)).join(",")})`;

export function DotField({ running, calm }: { running: boolean; calm: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    let W = 0;
    let H = 0;
    let step = 0;
    let cols = 0;
    let rows = 0;
    let seed = new Float32Array(0);
    let px = -9999;
    let py = -9999;
    let mx = -9999;
    let my = -9999;
    let lastT = 0;
    let raf = 0;

    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.clientWidth;
      H = cv.clientHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      step = Math.max(14, Math.min(W / 1600, H / 940) * 20.5);
      cols = Math.ceil(W / step) + 1;
      rows = Math.ceil(H / step) + 1;
      seed = new Float32Array(cols * rows * 3);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const k = (j * cols + i) * 3;
          seed[k] = hash(i, j);
          seed[k + 1] = hash(i + 71, j + 13);
          seed[k + 2] = hash(i + 9, j + 97);
        }
      }
    };

    const draw = (t: number) => {
      lastT = t;
      ctx.clearRect(0, 0, W, H);
      // The pointer is eased at 12 % per frame; a pointer that just arrived starts where it is, not from far away.
      const r = cv.getBoundingClientRect();
      const tx = px < -9000 ? -9999 : px - r.left;
      const ty = py < -9000 ? -9999 : py - r.top;
      if (tx < -9000) {
        mx = my = -9999;
      } else if (mx < -9000) {
        mx = tx;
        my = ty;
      } else {
        mx += (tx - mx) * 0.12;
        my += (ty - my) * 0.12;
      }
      const top = H * 0.1;
      const full = H * 0.36;
      const R = step * 0.37;
      for (let j = 0; j < rows; j++) {
        const y = j * step + step * 0.5;
        if (y < top - step * 2) continue;
        // v is 0 at the ragged top and 1 lower down
        const v = Math.min(1, Math.max(0, (y - top) / (full - top)));
        ctx.fillStyle =
          v < 0.55
            ? mix(C0, C1, v / 0.55)
            : mix(C1, C2, ((v - 0.55) / 0.45) * 0.85 + Math.max(0, (y - H * 0.9) / (H * 0.1)) * 0.15);
        for (let i = 0; i < cols; i++) {
          const k = (j * cols + i) * 3;
          const a = seed[k] ?? 0;
          const b = seed[k + 1] ?? 0;
          const c = seed[k + 2] ?? 0;
          const x = i * step + step * 0.5;
          // each dot breathes at its own speed; the top rows are mostly empty with a few survivors
          const wave = calm
            ? 0.7
            : 0.5 + 0.5 * Math.sin(t * (1.6 + b * 2.6) + a * 6.283 + Math.sin(t * 0.7 + i * 0.21 + j * 0.13) * 1.4);
          const keep = Math.min(1, v * 1.6 + 0.12) - a * 0.6;
          if (keep <= 0 && c > 0.08) continue;
          let s = (0.42 + 0.58 * wave ** 1.3) * Math.min(1, 0.5 + v * 0.6) * (keep > 0 ? 1 : 0.8);
          const dx = x - mx;
          const dy = y - my;
          s = Math.min(1.05, s + Math.exp(-(dx * dx + dy * dy) / (step * step * 22)) * 0.7);
          const rad = R * s;
          if (rad < 0.6) continue;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, 6.2832);
          ctx.fill();
        }
      }
    };

    const frame = (ms: number) => {
      draw(ms / 1000);
      raf = requestAnimationFrame(frame);
    };
    const onMove = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
    };
    const onLeave = () => {
      px = py = -9999;
    };

    size();
    draw(lastT);
    const ro = new ResizeObserver(() => {
      size();
      draw(lastT);
    });
    ro.observe(cv);
    if (running && !calm) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerleave", onLeave);
      raf = requestAnimationFrame(frame);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [running, calm]);

  return <canvas ref={ref} className="hf-canvas" />;
}
