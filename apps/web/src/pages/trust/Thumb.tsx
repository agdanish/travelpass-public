import { useEffect, useRef } from "react";
import { CARD_DRAWS, type Ink } from "./thumbs";

const STILL_T = 1.4;

/** One card thumbnail: a small 2D canvas that animates at about 30 fps while `play` is true and otherwise shows a still frame. */
export function Thumb({ kind, play }: { kind: number; play: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const draw = CARD_DRAWS[kind];
    if (!draw) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const css = getComputedStyle(canvas);
    const ink: Ink = {
      ink: css.getPropertyValue("--tc-ink").trim() || "#ffffff",
      dim: css.getPropertyValue("--tc-dim").trim() || "#8a8a8a",
      accent: css.getPropertyValue("--tc-accent").trim() || "#aa88ff",
    };
    let w = 0;
    let h = 0;
    const size = () => {
      const r = canvas.getBoundingClientRect();
      w = Math.max(1, r.width);
      h = Math.max(1, r.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const frame = (t: number) => {
      g.clearRect(0, 0, w, h);
      draw(g, w, h, t, ink);
    };
    size();
    const ro = new ResizeObserver(() => {
      size();
      if (!play) frame(STILL_T);
    });
    ro.observe(canvas);
    let raf = 0;
    if (play) {
      const t0 = performance.now();
      let prev = 0;
      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        if (now - prev < 33) return;
        prev = now;
        frame((now - t0) / 1000);
      };
      raf = requestAnimationFrame(loop);
    } else frame(STILL_T);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [kind, play]);
  return <canvas ref={ref} className="tc-thumb-canvas" />;
}
