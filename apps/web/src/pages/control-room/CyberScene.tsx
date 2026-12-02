import { type CSSProperties, useRef } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { useMotion } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { SceneVideo } from "../../scene/SceneVideo";
import { Unavailable } from "../../ui";
import { CR } from "./copy";
import "./cyber.css";

const idx = (i: number) => ({ "--i": i }) as CSSProperties;

/** The template's arrow: 21.5 x 18, 2 px stroke, butt caps. */
function Arrow({ down = false }: { down?: boolean }) {
  return (
    <svg
      viewBox="0 0 21.5 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
      style={down ? { transform: "rotate(90deg)" } : undefined}
    >
      <path d="M0 9H20.1" />
      <path d="M12.1 1L20.1 9L12.1 17" />
    </svg>
  );
}

type Props = {
  institutions?: number;
  agents?: number;
  canRun: boolean;
  busy: boolean;
  onRun: () => void;
  onConsole: () => void;
  /** `#console` deep links skip the intro. */
  skipIntro: boolean;
  /** Static (GitHub Pages) build: no live console, the primary button points at the recorded proof. */
  recorded: boolean;
  /** The node pays through HSP QA (not the sandbox's simulated rail): the run button says so. */
  live?: boolean;
};

/** Control Room template: black stage, left-locked headline, violet sharp CTAs and a looping video plate on the right. */
export function CyberScene({ institutions, agents, canRun, busy, onRun, onConsole, skipIntro, recorded, live }: Props) {
  const { lang } = useI18n();
  const c = CR[lang];
  const { allowed } = useMotion();
  const master = useRef<HTMLVideoElement>(null);
  const src = mediaUrl("control-room", "grid.mp4");
  const poster = mediaUrl("control-room", "grid-poster.webp");
  // Two of the three numbers are read from the node. The third is the protocol's rule, not a measurement: a payment waits for a
  // person before signing and again before submitting (a step-up adds one more), so its label says "per payment".
  const stats: [number | undefined, string][] = [
    [institutions, c.statInstitutions],
    [agents, c.statAgents],
    [2, c.statApprovals],
  ];
  return (
    <Scene id="intro" label={c.sceneLabel} className="cy" data-intro={allowed && !skipIntro ? "play" : undefined}>
      <div className="cy-bg" aria-hidden="true">
        <SceneVideo videoRef={master} src={src} poster={poster} />
      </div>
      <div className="cy-bg2" aria-hidden="true">
        <SceneVideo follow={master} src={src} poster={poster} />
      </div>
      <div className="cy-scrim" aria-hidden="true" />
      <div className="cy-fade" aria-hidden="true" />
      <div className="cy-stage">
        <div className="cy-frame">
          <div className="cy-room" aria-hidden="true" />
          <div className="cy-sp cy-sp-a" aria-hidden="true" />
          <div className="cy-hero">
            <h1 className="cy-h1">
              {c.h1.map((line, i) => (
                <span key={line} className="cy-ln" style={idx(i)}>
                  <span className="cy-ln-in">{line}</span>
                </span>
              ))}
            </h1>
            <p className="cy-sub">
              {c.sub.map((line) => (
                <span key={line} className="cy-sub-l">
                  {line}
                </span>
              ))}
            </p>
            <div className="cy-cta">
              {recorded ? (
                <a className="cy-btn" style={idx(0)} href={href("/proof")}>
                  <span className="cy-btn-l">{c.recorded}</span>
                  <Arrow />
                </a>
              ) : (
                <button type="button" className="cy-btn" style={idx(0)} disabled={!canRun || busy} onClick={onRun}>
                  <span className="cy-btn-l">{busy ? c.running : live ? c.runLive : c.run}</span>
                  <Arrow />
                </button>
              )}
              <a
                className="cy-btn cy-btn-ghost cy-btn-down"
                style={idx(1)}
                href={`${href("/app")}#console`}
                onClick={(e) => {
                  e.preventDefault();
                  onConsole();
                }}
              >
                <span className="cy-btn-l">{c.console}</span>
                <Arrow down />
              </a>
            </div>
          </div>
          <div className="cy-sp cy-sp-b" aria-hidden="true" />
          <ul className="cy-stats">
            {stats.map(([n, label], i) => (
              <li key={label} className="cy-stat" style={idx(i)}>
                <span className="cy-num tp-num">{n ?? <Unavailable />}</span>
                <span className="cy-lab">{label}</span>
              </li>
            ))}
          </ul>
          <div className="cy-sp cy-sp-c" aria-hidden="true" />
        </div>
      </div>
    </Scene>
  );
}
