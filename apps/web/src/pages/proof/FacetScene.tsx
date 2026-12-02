import { type CSSProperties, type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import {
  claimScene,
  scrollToId,
  useAfterTransition,
  useMedia,
  useMotion,
  useSceneActive,
  webglAvailable,
} from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { PR } from "./copy";
import type { FacetHandle, FacetView } from "./facet/engine";
import { CELLS, livePoints } from "./facet/pattern";
import "./facet.css";

const BASE = import.meta.env.BASE_URL;

const stackHeight = () => document.querySelector(".tp-stack")?.getBoundingClientRect().height ?? 96;

/** Static shards: the same cut pattern as CSS/SVG, used for reduced motion, `?motion=off`, no WebGL and the first paint. */
function StaticShards({ portrait }: { portrait: boolean }) {
  const pts = livePoints(0, null, portrait);
  const cells = CELLS.map((keys) =>
    keys.map((k) => (pts[k] as [number, number]).map((v) => v * 100).join(",")).join(" "),
  );
  return (
    <div className="fc-shards" aria-hidden="true">
      <div className="fc-shard-nav" />
      <svg
        className="fc-shard-panel"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        focusable="false"
        aria-hidden="true"
      >
        {cells.map((p) => (
          <polygon key={`r-${p}`} className="fc-rim" points={p} />
        ))}
        {cells.map((p) => (
          <polygon key={`g-${p}`} className="fc-glass" points={p} />
        ))}
      </svg>
    </div>
  );
}

type Props = {
  /** Right-hand label of the nav slab: the proof's own mode text, or undefined while it loads. */
  modeLabel?: string;
};

/**
 * Proofs template "Facet": a slab of smoked-glass shards with the page printed on it (WebGL, three.js, loaded on demand).
 * The DOM layer is real text and real controls; the printed copy is a canvas drawn from it. Without WebGL, with reduced
 * motion or `?motion=off` the same composition is drawn with CSS and SVG.
 */
export function FacetScene({ modeLabel }: Props) {
  const { lang } = useI18n();
  const c = PR[lang];
  const { allowed } = useMotion();
  const portrait = useMedia("(max-aspect-ratio: 20/21)");
  const hostRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const termsRef = useRef<HTMLButtonElement>(null);
  const defsRef = useRef<HTMLHeadingElement>(null);
  const engineRef = useRef<FacetHandle | null>(null);
  const [view, setView] = useState<FacetView>("page");
  const viewRef = useRef(view);
  viewRef.current = view;
  const [gl, setGl] = useState(false);
  const active = useSceneActive(hostRef);
  // The engine chunk, the GPU start-up and the first frames wait until the page transition has finished.
  const booted = useAfterTransition();

  // The WebGL engine loads on demand (three.js is a separate chunk) and only when motion is allowed. Portrait screens (phones,
  // tablets upright) keep the static composition: the seams would cut through the body copy there, and it spares the battery.
  useEffect(() => {
    if (!allowed || portrait || !booted || !webglAvailable()) return;
    let cancelled = false;
    let release: () => void = () => undefined;
    void import("./facet/engine").then(({ createFacet }) => {
      const host = hostRef.current;
      const canvas = canvasRef.current;
      const block = blockRef.current;
      if (cancelled || !host || !canvas || !block) return;
      try {
        const engine = createFacet({ host, canvas, block }, { stackH: stackHeight });
        engineRef.current = engine;
        engine.setView(viewRef.current);
        release = claimScene(() => engine.setActive(false));
        setGl(true);
      } catch {
        setGl(false);
      }
    });
    return () => {
      cancelled = true;
      release();
      engineRef.current?.dispose();
      engineRef.current = null;
      setGl(false);
    };
  }, [allowed, portrait, booted]);

  useEffect(() => engineRef.current?.setActive(active), [active]);
  useEffect(() => engineRef.current?.setView(view), [view]);

  // Printed copy follows the DOM layer: redraw after fonts, language and layout changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: lang and portrait change the printed text
  useEffect(() => {
    if (!gl) return;
    let alive = true;
    const redraw = () => alive && engineRef.current?.refreshPrint();
    const again = window.setTimeout(redraw, 350);
    void document.fonts.ready.then(() => requestAnimationFrame(redraw));
    return () => {
      alive = false;
      window.clearTimeout(again);
    };
  }, [gl, lang, portrait]);

  // Hover states are printed too: mark the control under the pointer and redraw.
  useEffect(() => {
    const block = blockRef.current;
    if (!block || !gl) return;
    const target = (e: Event) =>
      (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-print][href], button[data-print]");
    const over = (e: Event) => {
      const t = target(e);
      if (!t) return;
      t.dataset.hover = "1";
      engineRef.current?.refreshPrint();
    };
    const out = (e: Event) => {
      const t = target(e);
      if (!t?.dataset.hover) return;
      delete t.dataset.hover;
      engineRef.current?.refreshPrint();
    };
    block.addEventListener("pointerover", over);
    block.addEventListener("pointerout", out);
    return () => {
      block.removeEventListener("pointerover", over);
      block.removeEventListener("pointerout", out);
    };
  }, [gl]);

  const openTerms = useCallback(() => {
    setView("defs");
    window.setTimeout(() => defsRef.current?.focus({ preventScroll: true }), 420);
  }, []);
  const closeTerms = useCallback(() => {
    setView("page");
    window.setTimeout(() => termsRef.current?.focus({ preventScroll: true }), 120);
  }, []);
  useEffect(() => {
    if (view !== "defs") return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeTerms();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [view, closeTerms]);

  const go = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    scrollToId(id);
  };
  const sub = c.sub;
  const modeText = modeLabel ?? c.unavailable;

  return (
    <Scene
      innerRef={hostRef}
      id="intro"
      label={c.sceneLabel}
      className="fc"
      data-gl={gl ? "1" : undefined}
      data-view={view}
    >
      <div className="fc-canvas" aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>
      {!gl && <StaticShards portrait={portrait} />}
      <div ref={blockRef} className="fc-block" inert={view === "defs"} aria-hidden={view === "defs" || undefined}>
        <div className="fc-nav">
          <img
            className="fc-mark"
            data-print="img"
            src={`${BASE}brand/travelpass-mark.svg`}
            alt=""
            width={28}
            height={28}
          />
          <span className="fc-brand" data-print="text">
            TravelPass
          </span>
          <nav className="fc-links" aria-label={c.judgeEyebrow}>
            {(
              [
                ["counters", c.slabCounters],
                ["payments", c.slabPayments],
                ["contracts", c.slabContracts],
              ] as const
            ).map(([id, label]) => (
              <a key={id} className="fc-link" data-print="text" href={`${href("/proof")}#${id}`} onClick={go(id)}>
                {label}
              </a>
            ))}
          </nav>
          <span className="fc-mode" data-print="text">
            {modeText}
          </span>
        </div>
        <div className="fc-panel">
          <div className="fc-copy">
            <p className="fc-eyebrow" data-print="text">
              {c.eyebrow}
            </p>
            <h1 className="fc-h1">
              {c.h1.map((line) => (
                <span key={line} data-print="text" data-grad="1">
                  {line}
                </span>
              ))}
            </h1>
            <p className="fc-sub">
              {sub.map((line) => (
                <span key={line} data-print="text">
                  {line}
                </span>
              ))}
            </p>
            <div className="fc-actions">
              <a className="fc-pill" data-print="pill" href={`${href("/proof")}#counters`} onClick={go("counters")}>
                {c.cta}
              </a>
              <button
                ref={termsRef}
                type="button"
                className="fc-terms"
                data-print="text"
                data-underline="1"
                onClick={openTerms}
              >
                {c.terms} →
              </button>
            </div>
          </div>
          <p className="fc-foot fc-foot-l" data-print="text">
            {c.footLeft}
          </p>
          <p className="fc-foot fc-foot-r" data-print="text">
            {c.footRight}
          </p>
        </div>
      </div>
      <section
        className="fc-defs"
        aria-label={c.defsTitle}
        inert={view === "page"}
        aria-hidden={view === "page" || undefined}
      >
        <h2 ref={defsRef} tabIndex={-1} className="fc-defs-title">
          {c.defsTitle}
        </h2>
        <dl>
          {c.defs.map(([term, text]) => (
            <div key={term} className="fc-def">
              <dt>{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>
      <button
        type="button"
        className="fc-back"
        inert={view === "page"}
        aria-hidden={view === "page" || undefined}
        onClick={closeTerms}
      >
        <span className="fc-back-shape" aria-hidden="true" />
        <span className="fc-back-label">← {c.back}</span>
      </button>
    </Scene>
  );
}

export const SCENE_VARS = { "--scene-h": "100svh" } as CSSProperties;
