import { Check, Copy, FileSignature, IdCard, type LucideIcon, PlugZap, SquareTerminal } from "lucide-react";
import { type CSSProperties, Fragment, type MouseEvent, type RefObject, useEffect, useRef, useState } from "react";
import { STATIC } from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { CopyButton, Ic, Rich } from "../../ui";
import { DV } from "./copy";
import { CALM_TIME, drawVoice, type Grid, gridFor } from "./voice";
import "./voice.css";

const idx = (i: number) => ({ "--i": i }) as CSSProperties;

/** The three sections the second card jumps to (the ids are the Continuation's). */
const JUMPS: { id: string; icon: LucideIcon }[] = [
  { id: "agent-card", icon: IdCard },
  { id: "mcp", icon: PlugZap },
  { id: "mandate", icon: FileSignature },
];

/**
 * Draws the equaliser into `canvas`: one frame whenever the canvas is resized (the calm frame when motion is not allowed), and a
 * loop of about 30 frames a second while the scene is active (on screen, tab visible, motion allowed). The loop keeps its own
 * clock, so it carries on where it stopped. Each frame also tells `pulse` how loud the voice is (a CSS variable).
 */
function useEqualiser(
  canvas: RefObject<HTMLCanvasElement | null>,
  pulse: RefObject<HTMLElement | null>,
  active: boolean,
  allowed: boolean,
) {
  const clock = useRef(CALM_TIME);
  const paint = useRef<() => void>(() => {});

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g) return;
    let grid: Grid | null = null;
    let dpr = 1;
    const draw = () => {
      if (!grid) return;
      const level = drawVoice(g, grid, allowed ? clock.current : CALM_TIME, dpr);
      pulse.current?.style.setProperty("--dv-voice", level.toFixed(2));
    };
    const fit = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(r.width * dpr);
      el.height = Math.round(r.height * dpr);
      grid = gridFor(r.width, r.height);
      draw();
    };
    paint.current = draw;
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [canvas, pulse, allowed]);

  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (last && now - last < 32) return;
      clock.current += last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      paint.current();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}

/**
 * Developers scene, template "Vocari": a night sky glowing into a teal horizon, a dot-matrix equaliser that "talks" behind a dark
 * silhouette rising from the floor, two small floating cards, a light headline and two buttons (one cream, one dark glass). The
 * equaliser is decoration (no audio, nothing is measured). The cards are real: the first copies the quickstart command, the second
 * walks through the four messages of the institution protocol and jumps to the sections below. Dark in both themes.
 */
export function VoiceScene() {
  const { lang, t } = useI18n();
  const c = DV[lang];
  const { allowed } = useMotion();
  const scene = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pulse = useRef<HTMLSpanElement>(null);
  const active = useSceneActive(scene);
  const [msg, setMsg] = useState(0);
  useEqualiser(canvas, pulse, active, allowed);

  const go = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    scrollToId(id);
  };
  const base = href("/developers");

  return (
    <Scene
      id="intro"
      label={c.sceneLabel}
      className="dv"
      innerRef={scene}
      data-theme="dark"
      data-intro={allowed ? "play" : undefined}
    >
      <div className="dv-sky" aria-hidden="true">
        <img className="dv-horizon" src={mediaUrl("developers", "sky.webp")} alt="" decoding="async" />
      </div>
      <div className="dv-in">
        <div className="dv-copy">
          <h1 className="dv-h1">
            {c.h1.map((line, i) => (
              <Fragment key={line}>
                {i > 0 ? " " : null}
                <span className="dv-ln dv-r" style={idx(i)}>
                  {line}
                </span>
              </Fragment>
            ))}
          </h1>
          <p className="dv-sub dv-r" style={idx(2)}>
            {c.sub}
          </p>
          <div className="dv-ctas dv-r" style={idx(3)}>
            <a className="dv-cta dv-cta-main" href={`${base}#quickstart`} onClick={go("quickstart")}>
              {c.ctaPrimary}
            </a>
            <a className="dv-cta dv-cta-glass" href={href("/app")}>
              {STATIC ? t("runRecorded") : c.ctaSecondary}
            </a>
          </div>
        </div>

        <div className="dv-stage">
          <div className="dv-eq" aria-hidden="true">
            <canvas ref={canvas} />
          </div>
          <img
            className="dv-figure dv-rise"
            src={mediaUrl("developers", "figure.webp")}
            width={900}
            height={1134}
            alt=""
            decoding="async"
          />
          <div className="dv-fade" aria-hidden="true" />

          <article className="dv-card dv-card-a dv-r" style={idx(5)} aria-labelledby="dv-a-t">
            <header className="dv-card-h">
              <img src={`${import.meta.env.BASE_URL}brand/travelpass-mark.svg`} width={28} height={28} alt="" />
              <div>
                <p id="dv-a-t" className="dv-card-t">
                  {c.cardA.title}
                </p>
                <p className="dv-card-s">{c.cardA.line}</p>
              </div>
            </header>
            <div className="dv-field">
              <Ic icon={SquareTerminal} size={16} />
              <code>{c.cardA.command}</code>
              <CopyButton text={c.cardA.command} label={c.cardA.command} className="dv-cp">
                {(copied) => <Ic icon={copied ? Check : Copy} size={16} />}
              </CopyButton>
            </div>
            <p className="dv-card-n">{c.cardA.needs}</p>
          </article>

          <article className="dv-card dv-card-b dv-r" style={idx(6)} aria-labelledby="dv-b-t">
            <header className="dv-card-h">
              <p id="dv-b-t" className="dv-card-t">
                {c.cardB.title}
              </p>
              <span ref={pulse} className="dv-pulse" aria-hidden="true" />
            </header>
            <ul className="dv-jump" aria-label={c.cardB.tools}>
              {JUMPS.map((j) => (
                <li key={j.id}>
                  <a href={`${base}#${j.id}`} onClick={go(j.id)}>
                    <Ic icon={j.icon} size={20} />
                    {c.sections.find((s) => s.id === j.id)?.label}
                  </a>
                </li>
              ))}
            </ul>
            <p className="dv-bubble" aria-live="polite">
              <Rich text={c.cardB.bubbles[msg]} />
            </p>
            <fieldset className="dv-steps">
              <legend className="sr-only">{c.cardB.stepsLabel}</legend>
              {c.cardB.steps.map((s, i) => (
                <button key={s} type="button" aria-pressed={i === msg} onClick={() => setMsg(i)}>
                  {s}
                </button>
              ))}
            </fieldset>
          </article>
        </div>
      </div>
    </Scene>
  );
}
