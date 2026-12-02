import { ArrowLeft, ArrowRight } from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useAfterTransition, useMotion, useSceneActive, webglAvailable } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { HW } from "./copy";
import { type CubeHandle, createCube } from "./cube";
import "./how.css";

const LINES = HW.en.lines;
const N = 6;

/**
 * How it works scene, template "Design World": a rotatable glass cuboid refracts a huge "Know Your Agent" headline drawn in
 * WebGL. The six dots are the six Know-Your-Agent questions; the arrows and dots turn the cube a quarter turn per step.
 * Reduced motion draws still frames only (instant turns, no inertia, no drift); without WebGL the headline is plain text
 * behind a CSS glass square. The headline is also the page's visually hidden h1.
 */
export function CubeScene() {
  const { lang } = useI18n();
  const c = HW[lang];
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cubeRef = useRef<CubeHandle | null>(null);
  const [gl] = useState(() => webglAvailable());
  const [ready, setReady] = useState(false);
  const [index, setIndex] = useState(0);
  const active = useSceneActive(hostRef);
  // The WebGL start-up (context, shaders, textures) waits until the page transition has finished.
  const booted = useAfterTransition();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!gl || !booted || !canvas) return;
    const cube = createCube(canvas, {
      modelUrl: mediaUrl("how-it-works", "cube.glb"),
      lines: LINES,
      still: !allowed,
      onReady: () => setReady(true),
    });
    cubeRef.current = cube;
    const ro = new ResizeObserver(() => cube.resize());
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      cube.dispose();
      cubeRef.current = null;
      setReady(false);
    };
  }, [gl, allowed, booted]);

  useEffect(() => {
    cubeRef.current?.setActive(active && ready);
  }, [active, ready]);

  const go = (to: number, quarters: number) => {
    cubeRef.current?.turn(quarters);
    setIndex(to);
  };
  const question = c.questions[index] as [string, string, string];
  const onCta = (e: MouseEvent) => {
    e.preventDefault();
    scrollToId("flow");
  };

  return (
    <Scene
      innerRef={hostRef}
      id="intro"
      label={c.sceneLabel}
      className="hw"
      style={{ "--hw-i": index } as React.CSSProperties}
    >
      {gl ? (
        <canvas ref={canvasRef} className="hw-canvas" aria-label={c.canvasLabel} />
      ) : (
        <div className="hw-fallback" aria-hidden="true">
          <div className="hw-fb-text">
            {LINES.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </div>
          <div className="hw-fb-glass" />
        </div>
      )}
      <div className="hw-ui">
        <h1 className="sr-only">{c.h1Label}</h1>
        <div className="hw-arrows">
          <button type="button" className="hw-arrow" aria-label={c.prev} onClick={() => go((index + N - 1) % N, -1)}>
            <ArrowLeft aria-hidden="true" />
          </button>
          <button type="button" className="hw-arrow" aria-label={c.next} onClick={() => go((index + 1) % N, 1)}>
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
        <nav className="hw-dots" aria-label={c.qEyebrow}>
          {c.questions.map((q, i) => (
            <button
              key={q[0]}
              type="button"
              className={`hw-dot ${i === index ? "is-active" : ""}`}
              aria-label={`${c.dotLabel} ${i + 1} ${c.of} ${N}`}
              aria-current={i === index ? "true" : undefined}
              onClick={() => go(i, i - index)}
            />
          ))}
        </nav>
        <div className="hw-tag">
          <p className="hw-q" aria-live="polite">
            <span>
              {index + 1} {c.of} {N}
            </span>
            {question[0]}
          </p>
          <p className="hw-tagline">
            {c.tagline[0]}
            <br />
            {c.tagline[1]}
            <strong>{c.taglineStrong}</strong>
          </p>
        </div>
        <div className="hw-cta-row">
          <a className="hw-cta" href={`${href("/how-it-works")}#flow`} onClick={onCta}>
            {c.cta}
          </a>
          <span className="hw-cta-line" />
          <span className="hw-count" aria-hidden="true">
            {c.count}
          </span>
        </div>
        {gl && !ready && <div className="hw-loader">{c.loading}</div>}
      </div>
    </Scene>
  );
}
