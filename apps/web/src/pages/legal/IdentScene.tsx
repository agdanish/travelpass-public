import { type MouseEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useMotion } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { SceneVideo } from "../../scene/SceneVideo";
import { LG } from "./copy";
import "./ident.css";

/**
 * Disclaimer and privacy scene, template "Signal ID": a full-bleed cinematic video (a glass eye lit by one ring of light on
 * black, re-coloured to the brand violet, self-hosted) with a right-aligned panel over its empty half: a sharp chip, one light
 * headline, a mono tagline, a statement set like the template's input line, a ghost and a solid button, a small link, and a
 * legal line with two white underlined links at the foot. The template's navigation is the shared shell; its sign-up form
 * becomes this page's own three jumps (disclaimer, privacy, credits). Dark in both themes, no entrance animation.
 */
export function IdentScene() {
  const { lang } = useI18n();
  const c = LG[lang];
  const { allowed } = useMotion();
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const still = mediaUrl("legal", "poster.webp");
  const base = href("/legal");

  // The video fades in over the poster once it is really playing; the poster is its first frame, so nothing jumps.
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
      className="lg"
      data-theme="dark"
      data-ready={ready && allowed ? "" : undefined}
    >
      <div className="lg-plate" aria-hidden="true">
        <img className="lg-still" src={still} alt="" decoding="async" />
        <SceneVideo videoRef={video} className="lg-video" src={mediaUrl("legal", "bg.mp4")} poster={still} />
      </div>
      <div className="lg-scrim" aria-hidden="true" />

      <div className="lg-grid">
        <div className="lg-body">
          <div className="lg-panel">
            <p className="lg-chip">
              <span aria-hidden="true">[ </span>
              {c.chip}
              <span aria-hidden="true"> ]</span>
            </p>
            <h1 className="lg-h1">
              <span className="lg-l">{c.h1[0]}</span> <span className="lg-l">{c.h1[1]}</span>
            </h1>
            <p className="lg-tag">{c.tagline}</p>
            <div className="lg-form">
              <p className="lg-field">{c.field}</p>
              <a className="lg-btn lg-btn-ghost" href={`${base}#disclaimer`} onClick={go("disclaimer")}>
                {c.ghost}
              </a>
              <a className="lg-btn lg-btn-solid" href={`${base}#privacy`} onClick={go("privacy")}>
                {c.solid}
              </a>
            </div>
            <a className="lg-ref" href={`${base}#credits`} onClick={go("credits")}>
              {c.ref}
            </a>
          </div>
        </div>

        <p className="lg-legal">
          {c.legal.before}
          <a href={`${base}#disclaimer`} onClick={go("disclaimer")}>
            {c.legal.d}
          </a>
          {c.legal.mid}
          <a href={`${base}#privacy`} onClick={go("privacy")}>
            {c.legal.p}
          </a>
          {c.legal.after}
        </p>
      </div>
    </Scene>
  );
}
