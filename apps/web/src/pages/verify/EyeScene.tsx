import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { scrollToId, useAfterTransition, useMotion } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { VF } from "./copy";
import { createEye, type EyeHandle, type Tint } from "./eye/engine";
import "./eye.css";

const LETTERS = ["V", "E", "R", "I", "F", "Y"];
const SEEN = "travelpass.verify.intro";

export type Pill = { text: string; tint: Tint; id?: string };

/** Fits the wordmark: cap height and cap top from the design (364 and 79 of 1440), every letter stretched onto its own box. */
function fit(root: HTMLElement, word: HTMLElement, ready: boolean) {
  const W = root.clientWidth;
  const H = root.clientHeight;
  const portrait = W <= 819 && H >= W;
  const u = portrait ? (W - 32) / 1360 : W / 1440;
  const stack = document.querySelector<HTMLElement>(".tp-stack")?.offsetHeight ?? 96;
  const g = document.createElement("canvas").getContext("2d");
  if (!g) return;
  g.font = "800 100px Poppins, sans-serif";
  const cap = g.measureText("H").actualBoundingBoxAscent / 100;
  const m = g.measureText("VERIFY");
  const asc = m.fontBoundingBoxAscent / 100;
  const desc = m.fontBoundingBoxDescent / 100;
  const capH = portrait ? ((W - 32) * 364) / 1360 : 364 * u;
  const capTop = portrait ? Math.max(70, stack + 10) : Math.max(79 * u, stack + 10);
  const fs = capH / cap;
  const inside = (fs - (asc + desc) * fs) / 2 + asc * fs - cap * fs;
  word.style.fontSize = `${fs}px`;
  word.style.top = `${capTop - inside}px`;
  const spans = [...word.children] as HTMLElement[];
  // Natural letter widths from canvas metrics, not from the DOM: under ?motion=off every property change starts a 0.01 ms
  // transition, so a layout read right after a write still sees the old size.
  g.font = `800 ${fs}px Poppins, sans-serif`;
  const widths = LETTERS.map((ch) => g.measureText(ch).width);
  const gap = portrait ? 14 : 22 * u;
  const sx = ((portrait ? W - 32 : 1358 * u) - gap * (spans.length - 1)) / widths.reduce((a, b) => a + b, 0);
  let x = portrait ? 16 : 45 * u;
  spans.forEach((s, i) => {
    s.style.left = `${x}px`;
    s.style.transform = `scaleX(${sx})`;
    x += (widths[i] as number) * sx + gap;
  });
  root.style.setProperty("--u", `${u}px`);
  root.style.setProperty("--covers-top", `${capTop + capH * 0.82}px`);
  if (portrait) root.setAttribute("data-portrait", "");
  else root.removeAttribute("data-portrait");
  if (ready) word.setAttribute("data-fit", "");
}

const ART: ReactNode[] = [
  // Ledger: three records, each with a seal and two lines.
  <g key="l" fill="none" stroke="#2b2748" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {[8, 32, 56].map((y, i) => (
      <g key={y}>
        <rect x="6" y={y} width="88" height="18" rx="4" />
        <circle cx="17" cy={y + 9} r="4.2" fill="#6b30e0" stroke="none" />
        <path d={`M14.8 ${y + 9} l1.6 1.7 l3.2-3.6`} stroke="#fff" strokeWidth="1.5" />
        <path d={`M28 ${y + 6.5} h${[52, 44, 58][i]}`} />
        <path d={`M28 ${y + 12} h${[30, 36, 24][i]}`} opacity=".55" />
      </g>
    ))}
  </g>,
  // Attest: two institutions (two rings) and one record (the star where they meet).
  <g key="a" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
    <circle cx="36" cy="42" r="27" opacity=".92" />
    <circle cx="64" cy="42" r="27" opacity=".92" />
    <path
      d="M50 24 C51.4 36 52.4 40.6 64 42 C52.4 43.4 51.4 48 50 60 C48.6 48 47.6 43.4 36 42 C47.6 40.6 48.6 36 50 24Z"
      fill="#fff"
      stroke="none"
    />
  </g>,
  // Settle: paid and checked.
  <g key="s" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="50" cy="42" r="36" stroke="#2dd4bf" strokeWidth="1.4" opacity=".25" />
    <circle cx="50" cy="42" r="26" stroke="#2dd4bf" strokeWidth="1.4" opacity=".5" />
    <circle cx="50" cy="42" r="15" stroke="#2dd4bf" strokeWidth="2.4" fill="#2dd4bf" fillOpacity=".16" />
    <path d="M43 42.5 l5.2 5.2 l9.4-10.6" stroke="#e9fffb" strokeWidth="3.2" />
  </g>,
];
// Copy order is Ledger, Attest, Settle; the CSS slots are left, right, centre.
const SLOT = [0, 2, 1];

type Props = {
  query: string;
  setQuery: (q: string) => void;
  /** A lookup is running: the eye wakes up and keeps looking around. */
  busy: boolean;
  /** Set when the lookup has finished: the star takes this colour. */
  tint: Tint | null;
  /** The route carried a query, so the lookup starts at once and the intro is skipped. */
  skipIntro: boolean;
  pill: Pill | null;
  onSubmit: (q: string) => void;
  /** The eye has finished and the scene is fully visible again. */
  onRevealed?: () => void;
};

/**
 * Verify scene, template "UNIT/0": an ASCII robot eye plays over the scene (once per session on arrival, and again as the
 * waiting time of every lookup), then dissolves into pixels to show a giant wordmark over three tilted cards. The form on
 * the cards is the real input. Reduced motion and `?motion=off` show the finished composition and no canvas.
 */
export function EyeScene({ query, setQuery, busy, tint, skipIntro, pill, onSubmit, onRevealed }: Props) {
  const { lang } = useI18n();
  const c = VF[lang];
  const { allowed } = useMotion();
  const revealed = useRef(onRevealed);
  revealed.current = onRevealed;
  const verifying = useRef(false);
  const rootRef = useRef<HTMLElement>(null);
  const wordRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const eyeRef = useRef<EyeHandle | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [loaded, setLoaded] = useState(!allowed);
  // The engine paints a full-screen canvas: it starts once the page transition has finished.
  const booted = useAfterTransition();

  // Wordmark fit, again after the font loads and on every resize (hidden until then, so no fallback face shows).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the banner changes height with the language, so refit then
  useLayoutEffect(() => {
    const root = rootRef.current;
    const word = wordRef.current;
    if (!root || !word) return;
    let ready = document.fonts.check("800 100px Poppins");
    const run = () => fit(root, word, ready);
    run();
    if (!ready) {
      void document.fonts.load("800 100px Poppins").then(() => {
        ready = true;
        run();
      });
    }
    const ro = new ResizeObserver(run);
    ro.observe(root);
    return () => ro.disconnect();
  }, [lang]);

  // The engine: the intro once per session (not when a query came with the route), then verify runs on demand. A returning
  // visitor sees the page at once; the engine itself starts after the page transition (it paints a full-screen canvas).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!allowed || !canvas) {
      setLoaded(true);
      return;
    }
    let seen = false;
    try {
      seen = sessionStorage.getItem(SEEN) === "1";
    } catch {
      /* storage unavailable: play it */
    }
    const quiet = skipIntro || seen;
    if (quiet) setLoaded(true);
    if (!booted) return;
    const eye = createEye(canvas, {
      onLoaded: () => {
        setLoaded(true);
        try {
          sessionStorage.setItem(SEEN, "1");
        } catch {
          /* storage unavailable */
        }
      },
      onDone: () => {
        setOverlay(false);
        // The overlay made the form inert, which drops focus: give it back after a lookup, not after the intro.
        if (verifying.current && document.activeElement === document.body) {
          document.getElementById("vf-q")?.focus({ preventScroll: true });
        }
        revealed.current?.();
      },
    });
    eyeRef.current = eye;
    if (!quiet) {
      setOverlay(true);
      eye.intro();
    }
    const ro = new ResizeObserver(() => eye.resize());
    ro.observe(canvas);
    const skip = () => eye.skip();
    window.addEventListener("pointerdown", skip, true);
    window.addEventListener("keydown", skip, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("pointerdown", skip, true);
      window.removeEventListener("keydown", skip, true);
      eye.dispose();
      eyeRef.current = null;
    };
  }, [allowed, skipIntro, booted]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a lookup already running when the page arrives starts once the engine exists (`booted`)
  useEffect(() => {
    const eye = eyeRef.current;
    if (!busy || !eye) return;
    verifying.current = true;
    setLoaded(true);
    setOverlay(true);
    eye.verify();
  }, [busy, booted]);

  useEffect(() => {
    if (tint) eyeRef.current?.finish(tint);
  }, [tint]);

  return (
    <Scene
      innerRef={rootRef}
      id="intro"
      label={c.sceneLabel}
      className={`vf ${loaded ? "is-loaded" : ""} ${allowed ? "" : "is-static"}`}
    >
      <div className="vf-ui" inert={overlay}>
        <h1 ref={wordRef} className="vf-word" aria-label={c.h1Label}>
          {LETTERS.map((ch) => (
            <span key={ch} aria-hidden="true">
              {ch}
            </span>
          ))}
        </h1>
        <div className="vf-covers">
          {c.covers.map((cv, i) => {
            const slot = SLOT[i] as number;
            return (
              <div key={cv.title} className={`vf-cover vf-cover-${slot}`} role="img" aria-label={cv.label}>
                <span className="vf-ctitle" aria-hidden="true">
                  {cv.title}
                </span>
                <svg className="vf-cart" viewBox="0 0 100 84" aria-hidden="true">
                  {ART[i]}
                </svg>
                <span className="vf-clines" aria-hidden="true">
                  {cv.lines.map((l) => (
                    <span key={l}>{l}</span>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
        {pill && (
          <div className="vf-pillwrap" aria-live="polite">
            <a
              className="vf-pill"
              data-tone={pill.tint}
              href={`${href("/verify")}#result`}
              onClick={(e) => {
                e.preventDefault();
                scrollToId("result");
              }}
            >
              <strong>{pill.text}</strong>
              {pill.id && <small>{pill.id}</small>}
              <small>{c.pillOpen}</small>
            </a>
          </div>
        )}
        <form
          className="vf-bar"
          aria-busy={busy}
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) onSubmit(query);
          }}
        >
          <label className="vf-bar-label" htmlFor="vf-q">
            {c.barLabel}
          </label>
          <div className="vf-bar-row">
            <input
              id="vf-q"
              className="vf-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={c.placeholder}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <button type="submit" className="vf-go" disabled={!query.trim()}>
              {busy ? c.checking : c.verify}
            </button>
          </div>
        </form>
      </div>
      <div className="vf-eyewrap" aria-hidden="true">
        <canvas ref={canvasRef} className={`vf-eye ${overlay ? "is-on" : ""}`} />
      </div>
    </Scene>
  );
}
