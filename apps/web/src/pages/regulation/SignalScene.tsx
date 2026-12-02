import { ArrowRight, CircleCheck, Hourglass } from "lucide-react";
import { type CSSProperties, Fragment, type MouseEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useMotion } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { SceneVideo } from "../../scene/SceneVideo";
import { Ic } from "../../ui";
import { RG } from "./copy";
import "./signal.css";

const idx = (i: number) => ({ "--i": i }) as CSSProperties;

/**
 * Regulation map scene, template "Data Signal": a full-bleed cinematic video (a mosaic flower on black, re-coloured violet and
 * teal), a headline in two tones squeezed to a narrow face, three lines of copy and a white CTA at the bottom left, and glass
 * cards at the bottom right. The cards are the jurisdictions: each says where its rule stands and opens its section below. The
 * template's header (brand, nav, timezone, sign-up) is the shared shell; its timezone panel becomes the date the sources were
 * checked. Dark in both themes.
 */
export function SignalScene() {
  const { lang } = useI18n();
  const c = RG[lang];
  const { allowed } = useMotion();
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const still = mediaUrl("regulation", "poster.webp");
  const base = href("/regulation");

  // The video fades in over the poster once it is really playing; both have the same geometry.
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
      className="rg"
      data-theme="dark"
      data-intro={allowed ? "play" : undefined}
      data-ready={ready && allowed ? "" : undefined}
    >
      <div className="rg-plate" aria-hidden="true">
        <img className="rg-still" src={still} alt="" decoding="async" />
        <SceneVideo videoRef={video} className="rg-video" src={mediaUrl("regulation", "bg.mp4")} poster={still} />
      </div>
      <div className="rg-veil" aria-hidden="true" />

      <div className="rg-time rg-r">
        <p className="rg-time-l">{c.panel.label}</p>
        <p className="rg-time-v">{c.panel.value}</p>
      </div>

      <div className="rg-hero">
        <h1 className="rg-h1">
          {c.h1.map((line, i) => (
            <Fragment key={line}>
              {i > 0 ? " " : null}
              <span className={`rg-line rg-line-${i + 1}`}>
                <span className="rg-reveal" style={idx(i)}>
                  {line}
                </span>
              </span>
            </Fragment>
          ))}
        </h1>
        <p className="rg-copy rg-r">
          {c.copy.map((line) => (
            <span key={line} className="rg-copy-l">
              {line}{" "}
            </span>
          ))}
        </p>
        <a className="rg-cta rg-r" href={`${base}#rules`} onClick={go("rules")}>
          {c.cta}
          <span className="rg-arrow" aria-hidden="true">
            <Ic icon={ArrowRight} size={14} />
          </span>
        </a>
      </div>

      <nav className="rg-cards rg-card-in" aria-label={c.cardsLabel}>
        <ul>
          {c.cards.map((card) => (
            <li key={card.id}>
              <article className="rg-card" aria-labelledby={`rg-c-${card.id}`}>
                <div className="rg-inner">
                  <div className="rg-visual" data-j={card.id}>
                    <p id={`rg-c-${card.id}`} className="rg-vname">
                      {card.name}
                    </p>
                    <span className="rg-vicon" aria-hidden="true">
                      <Ic icon={card.id === "korea" ? Hourglass : CircleCheck} size={20} />
                    </span>
                    <p className="rg-vcode" aria-hidden="true">
                      {card.code}
                    </p>
                    <p className="rg-vsub">{card.subject}</p>
                    <p className="rg-vstatus">
                      <span className="rg-dot" aria-hidden="true" />
                      {card.status}
                    </p>
                  </div>
                  <a className="rg-btn" href={`${base}#${card.id}`} onClick={go(card.id)}>
                    {card.button}
                  </a>
                </div>
              </article>
            </li>
          ))}
        </ul>
      </nav>
    </Scene>
  );
}
