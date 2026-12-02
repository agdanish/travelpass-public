import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { STATIC } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { scrollToId, useAfterTransition, useMotion, useSceneActive, webglAvailable } from "../scene/motion";
import { useFrames, useReveal, useStrip, useTyping } from "./landing/behaviour";
import { LP } from "./landing/copy";
import "./landing/landing.css";
import { type Robot, startRobot } from "./landing/robot";

const BASE = import.meta.env.BASE_URL;
const DOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const RAIL_TOP = ["0%", "31%", "62%"];

/**
 * The landing page: the old standalone page, now a page of the shared Shell (same top bar, theme, language and footer). A 3D
 * robot sits behind three full-screen sections (intro, product, the six Know-Your-Agent questions). The robot starts after
 * the page transition, pauses while the tab is hidden, and is replaced by the logo mark when motion is off or reduced or
 * WebGL is missing.
 */
export default function LandingPage() {
  const { lang, t } = useI18n();
  const c = LP[lang];
  const { allowed } = useMotion();
  const still = !allowed;
  const root = useRef<HTMLDivElement>(null);
  const typed = useRef<HTMLSpanElement>(null);
  const next = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const [active, setActive] = useState(0);
  const [qi, setQi] = useState(0);
  const [out, setOut] = useState(false);
  const here = href("/landing");
  const caps = c.product.caps;
  // The strip's last tab repeats the first, so it can jump back unseen.
  const tabs = [...caps, caps[0] ?? ""];
  const total = c.questions.qa.length;
  const qa = c.questions.qa[qi] ?? c.questions.qa[0];
  const after = c.questions.qa[(qi + 1) % total];

  const onActive = useCallback((i: number) => setActive(i), []);
  useReveal(root, still, onActive);
  useTyping(typed, next, c.intro.prompts, still);
  useStrip(strip, tabs.length, still);
  useFrames(root, `${lang}`);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const step = (d: number) => {
    const move = () => {
      setQi((v) => (v + d + total) % total);
      setOut(false);
    };
    if (still) return move();
    setOut(true);
    timer.current = window.setTimeout(move, 450);
  };
  const jump = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    scrollToId(id);
  };

  return (
    <div className={`lp${still ? " still" : ""}`} ref={root}>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="lp-g-cut" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#9f6ffd" />
            <stop offset="1" stopColor="#8248f3" />
          </linearGradient>
          <linearGradient id="lp-g-full" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#9f6ffd" />
            <stop offset=".55" stopColor="#8248f3" />
            <stop offset="1" stopColor="#2dd4bf" />
          </linearGradient>
        </defs>
      </svg>

      <div className="layer" aria-hidden="true">
        <div className="guides">
          <i />
          <i />
          <i />
        </div>
        <Stage />
        <div className="rail mono">
          <div className="dots">
            {DOTS.map((d) => (
              <i key={d} />
            ))}
          </div>
          <div className="label" style={{ top: RAIL_TOP[active] ?? "0%" }}>
            <span className="dial" />
            <span className="txt">{c.rail[active]}</span>
          </div>
        </div>
      </div>

      <section className="intro" id="lp-intro" aria-labelledby="lp-h-intro">
        <div className="prompt rv d1">
          <div className="tab" aria-hidden="true">
            “
          </div>
          <div className="box brk mono" aria-hidden="true">
            <span ref={typed} className="typed" />
            <span className="caret" />
          </div>
          <div ref={next} className="next mono" aria-hidden="true" />
          <p className="sr-only">{c.intro.promptNote}</p>
        </div>
        <div className="hrule top" aria-hidden="true" />
        <ul className="feats mono rv d2">
          {c.intro.feats.map((f, i) => (
            <li key={f} className={i === 3 ? "dim" : undefined}>
              {f}
            </li>
          ))}
        </ul>
        <div className="hero rv d3">
          <p className="kick mono">{c.intro.kicker}</p>
          <h1 className="h-xl" id="lp-h-intro">
            <span className="frame" data-frame="cut">
              {c.intro.frames[0]}
            </span>
            <span className="frame" data-frame="full">
              {c.intro.frames[1]}
            </span>
          </h1>
        </div>
        <p className="sub rv d4">{c.intro.sub}</p>
        <a className="scroll brk mono" href={`${here}#lp-product`} onClick={jump("lp-product")}>
          {c.intro.scroll}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 5v14" />
            <path d="m19 12-7 7-7-7" />
          </svg>
        </a>
        <div className="hrule bottom" aria-hidden="true" />
      </section>

      <section className="product" id="lp-product" aria-labelledby="lp-h-product">
        <div className="tabs rv d1" aria-hidden="true">
          <div ref={strip} className="strip">
            {tabs.map((t, i) => (
              <div className="tabc" key={`${t}-${i === tabs.length - 1 ? "again" : "tab"}`}>
                <div className="inner">
                  <span className="n mono">{String((i % 9) + 1).padStart(2, "0")}</span>
                  <span className="t">{t}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <ol className="sr-only">
          {caps.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
        <div className="hero rv d2">
          <p className="kick mono" aria-hidden="true">
            ··
          </p>
          <h2 className="h-l" id="lp-h-product">
            <span className="box1">{c.product.h2[0]}</span>
            <br />
            {c.product.h2[1]}
          </h2>
        </div>
        <p className="lede rv d3">{c.product.lede}</p>
      </section>

      <section className="questions" id="lp-questions" aria-labelledby="lp-h-questions">
        <h2 className="sr-only" id="lp-h-questions">
          {c.questions.h2}
        </h2>
        <div className="qhead mono rv d1">
          <span>
            KYA <span className="num brk">{String(qi + 1).padStart(2, "0")}</span>
          </span>
          <span className="avatar" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M10 18v-7" />
              <path d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z" />
              <path d="M14 18v-7" />
              <path d="M18 18v-7" />
              <path d="M3 22h18" />
              <path d="M6 18v-7" />
            </svg>
          </span>
          <span className={`who swap${out ? " out" : ""}`}>
            <i aria-hidden="true" />
            <span className="where">{STATIC ? (qa?.where ?? "") : c.questions.tryIt(qa?.where ?? "")}</span>
          </span>
          <span className={`role swap${out ? " out" : ""}`}>{c.questions.role(qi + 1)}</span>
        </div>
        <div className="quote rv d2" aria-live="polite">
          <blockquote className={`swap${out ? " out" : ""}`}>{qa?.q}</blockquote>
          <p className={`ans swap${out ? " out" : ""}`}>{qa?.a}</p>
          <a className="try mono" href={href("/app")}>
            {/* The static site cannot run a scenario: its link says it opens the recorded snapshot. */}
            {STATIC ? `${t("runRecorded")} ↗` : c.questions.tryApp}
          </a>
        </div>
        <p className="ghost" aria-hidden="true">
          {after?.q}
        </p>
        <div className="arrows rv d3">
          <button type="button" aria-label={c.questions.prev} onClick={() => step(-1)}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              width="16"
              height="16"
            >
              <path d="m12 19-7-7 7-7" />
              <path d="M19 12H5" />
            </svg>
          </button>
          <button type="button" aria-label={c.questions.next} onClick={() => step(1)}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              width="16"
              height="16"
            >
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
          </button>
        </div>
      </section>
    </div>
  );
}

/** The 3D layer: the canvas always exists (so the visibility observer has an element); the logo mark stands in when 3D cannot run. */
function Stage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const robot = useRef<Robot | null>(null);
  const ready = useAfterTransition();
  const { allowed } = useMotion();
  const live = useSceneActive(canvas);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!ready || !allowed || !el) return;
    if (!webglAvailable()) {
      setFailed(true);
      return;
    }
    let r: Robot;
    try {
      r = startRobot(el);
    } catch {
      setFailed(true);
      return;
    }
    robot.current = r;
    return () => {
      r.destroy();
      robot.current = null;
    };
  }, [ready, allowed]);

  // Runs after the effect above on the same commit (it creates the robot), and again when the page hides or comes back.
  useEffect(() => {
    robot.current?.run(ready && allowed && !failed && live);
  }, [live, ready, allowed, failed]);

  const stand = failed || !allowed;
  return (
    <>
      <canvas ref={canvas} className="stage" hidden={stand} />
      {stand ? <img className="fallback-mark" src={`${BASE}brand/travelpass-mark.svg`} alt="" /> : null}
    </>
  );
}
