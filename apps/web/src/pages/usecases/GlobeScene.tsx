import { ArrowDown, CircleCheck, CircleX, Hourglass, type LucideIcon, ShieldCheck, Snowflake } from "lucide-react";
import { type CSSProperties, Fragment, type MouseEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useMotion } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { SceneVideo } from "../../scene/SceneVideo";
import { Ic } from "../../ui";
import { type StatusId, UC } from "./copy";
import "./globe.css";

const idx = (i: number) => ({ "--i": i }) as CSSProperties;

/** The four statuses that ride the light lines of the plate. Positions are percentages of the plate (the picture's own box). */
const CHIPS: { id: StatusId; icon: LucideIcon; x: number; y: number }[] = [
  { id: "cleared", icon: CircleCheck, x: 12.7, y: 43.9 },
  { id: "refused", icon: CircleX, x: 26.3, y: 22.6 },
  { id: "pending", icon: Hourglass, x: 92, y: 44.9 },
  { id: "frozen", icon: Snowflake, x: 89.3, y: 59.5 },
];

/**
 * Statuses and use cases scene, template "Vaultra": a black night with a dotted globe rising from the bottom (a self-hosted
 * picture with a looping video over it), thin light lines, small glass chips riding the lines, a light gradient headline and
 * one pill CTA. The chips are the statuses and each opens its row in the legend below. Dark in both themes.
 */
export function GlobeScene() {
  const { lang } = useI18n();
  const c = UC[lang];
  const { allowed } = useMotion();
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const still = mediaUrl("use-cases", "globe.webp");

  // The video fades in over the picture once it is really playing; it has the picture's own geometry.
  useEffect(() => {
    const v = video.current;
    if (!v || !allowed) {
      setReady(false);
      return;
    }
    const on = () => setReady(true);
    v.addEventListener("playing", on);
    return () => v.removeEventListener("playing", on);
  }, [allowed]);

  const go = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    scrollToId(id);
  };

  return (
    <Scene
      id="intro"
      label={c.sceneLabel}
      className="gl"
      data-theme="dark"
      data-intro={allowed ? "play" : undefined}
      data-ready={ready && allowed ? "" : undefined}
    >
      <div className="gl-plate" aria-hidden="true">
        <img className="gl-still" src={still} alt="" decoding="async" />
        <SceneVideo videoRef={video} className="gl-video" src={mediaUrl("use-cases", "globe.mp4")} poster={still} />
      </div>
      <div className="gl-fade" aria-hidden="true" />
      <nav className="gl-rail" aria-label={c.chipsLabel}>
        <ul>
          {CHIPS.map((chip, i) => {
            const s = c.statuses.find((x) => x.id === chip.id);
            if (!s) return null;
            return (
              <li
                key={chip.id}
                style={{ "--i": i + 6, "--x": `${chip.x}%`, "--y": `${chip.y}%` } as CSSProperties}
                className="gl-chip-li gl-r"
              >
                <a
                  className="gl-chip"
                  data-tone={chip.id}
                  data-label={s.label}
                  href={`${href("/use-cases")}#status-${chip.id}`}
                  aria-label={s.label}
                  onClick={go(`status-${chip.id}`)}
                >
                  <Ic icon={chip.icon} size={20} />
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="gl-in">
        <div className="gl-scrim" aria-hidden="true" />
        <p className="gl-pill gl-r" style={idx(0)}>
          <Ic icon={ShieldCheck} size={16} />
          {c.pill}
        </p>
        <h1 className="gl-h1">
          {c.h1.map((line, i) => (
            <Fragment key={line}>
              {i > 0 ? " " : null}
              <span className="gl-ln gl-r" style={idx(i + 1)}>
                {line}
              </span>
            </Fragment>
          ))}
        </h1>
        <p className="gl-sub gl-r" style={idx(3)}>
          {c.sub.map((line) => (
            <span key={line} className="gl-sub-l">
              {line}
            </span>
          ))}
        </p>
        <a className="gl-cta gl-r" style={idx(4)} href={`${href("/use-cases")}#legend`} onClick={go("legend")}>
          {c.cta}
          <Ic icon={ArrowDown} size={16} />
        </a>
      </div>
      <div className="gl-scroll gl-r" style={idx(8)} aria-hidden="true">
        <svg className="gl-arcs" viewBox="0 0 300 64" aria-hidden="true" focusable="false">
          <defs>
            <path id="gl-arc-a" d="M6 60 Q 36 6 108 6" />
            <path id="gl-arc-b" d="M192 6 Q 264 6 294 60" />
          </defs>
          <text>
            <textPath href="#gl-arc-a" startOffset="2%">
              {c.scrollA}
            </textPath>
          </text>
          <text textAnchor="end">
            <textPath href="#gl-arc-b" startOffset="98%">
              {c.scrollB}
            </textPath>
          </text>
        </svg>
        <span className="gl-mouse">
          <span className="gl-wheel" />
        </span>
      </div>
    </Scene>
  );
}
