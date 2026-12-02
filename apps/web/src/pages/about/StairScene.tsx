import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { STATIC } from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { useMotion } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { SceneVideo } from "../../scene/SceneVideo";
import { AB, type Stairs } from "./copy";
import "./stair.css";

/** A headline of short lines in a staircase; the text between the lines is a space, so it reads as one sentence. */
function Lines({ s }: { s: Stairs }) {
  return (
    <>
      {s.lines.map((line, i) => (
        <Fragment key={line}>
          {i > 0 ? " " : null}
          <span className={`ab-l${i >= s.from ? " ab-in" : ""}${i === s.accent ? " ab-acc" : ""}`}>{line}</span>
        </Fragment>
      ))}
    </>
  );
}

/** The template's chamfered button, as a link. The face is clipped to its corners; the focus ring is drawn behind it so the clip never cuts it. */
function Cta({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a className="ab-btn" href={href(to)}>
      <span className="ab-face">
        {children}
        <span className="ab-dash" aria-hidden="true" />
      </span>
    </a>
  );
}

/**
 * About scene, template "Targo Hero + About": two light sections in full. The hero is a staircase headline over a
 * cinematic render (a maze sphere on a split light and dark ground) that bleeds off the right edge, with the template's scrim
 * on the left; the about block is a staircase heading, a paragraph and a button beside a second render tinted to the brand
 * violet with a `hue` blend. The template's navbar and footer are the shared shell. Light in both themes.
 * Both renders are decoration: self-hosted, lazy, muted, and only the one that leads on screen plays.
 */
export function StairScene() {
  const { lang, t } = useI18n();
  const c = AB[lang];
  const { allowed } = useMotion();
  const heroEl = useRef<HTMLElement>(null);
  const aboutEl = useRef<HTMLElement>(null);
  const heroVideo = useRef<HTMLVideoElement>(null);
  const aboutVideo = useRef<HTMLVideoElement>(null);
  const [heroReady, setHeroReady] = useState(false);
  const [aboutReady, setAboutReady] = useState(false);
  const [lead, setLead] = useState<"hero" | "about">("hero");

  // Each video fades in over its poster once it is really playing; the poster is its first frame, so nothing jumps.
  useEffect(() => {
    const pairs: [HTMLVideoElement | null, (v: boolean) => void][] = [
      [heroVideo.current, setHeroReady],
      [aboutVideo.current, setAboutReady],
    ];
    const offs: (() => void)[] = [];
    for (const [v, set] of pairs) {
      if (!v || !allowed) {
        set(false);
        continue;
      }
      const on = () => set(true);
      v.addEventListener("playing", on);
      offs.push(() => v.removeEventListener("playing", on));
    }
    return () => {
      for (const off of offs) off();
    };
  }, [allowed]);

  // Only the section with more of itself on screen plays (the hero on a tie); each video also pauses off screen on its own.
  useEffect(() => {
    const hero = heroEl.current;
    const about = aboutEl.current;
    if (!hero || !about || typeof IntersectionObserver === "undefined") return;
    const shown = new Map<Element, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) shown.set(e.target, e.isIntersecting ? e.intersectionRect.height : 0);
        setLead((shown.get(about) ?? 0) > (shown.get(hero) ?? 0) ? "about" : "hero");
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    );
    io.observe(hero);
    io.observe(about);
    return () => io.disconnect();
  }, []);

  const heroStill = mediaUrl("about", "hero-poster.webp");
  const aboutStill = mediaUrl("about", "about-poster.webp");

  return (
    <>
      <Scene
        innerRef={heroEl}
        id="intro"
        label={c.sceneLabel}
        className="ab-hero"
        data-ready={heroReady && allowed ? "" : undefined}
      >
        <div className="ab-media" aria-hidden="true">
          <img className="ab-still" src={heroStill} alt="" width={1600} height={900} decoding="async" />
          <SceneVideo
            videoRef={heroVideo}
            hold={lead !== "hero"}
            className="ab-video"
            src={mediaUrl("about", "hero.mp4")}
            poster={heroStill}
          />
        </div>
        <div className="ab-scrim" aria-hidden="true" />
        <div className="ab-body">
          <h1 className="ab-h1">
            <Lines s={c.hero} />
          </h1>
          <p className="ab-cta-row">
            {/* The static site cannot run the sandbox: the button then says it opens the recorded snapshot. */}
            <Cta to="/app">{STATIC ? t("runRecorded") : c.hero.cta}</Cta>
          </p>
        </div>
      </Scene>

      <section
        ref={aboutEl}
        id="about"
        aria-labelledby="ab-about-h"
        className="ab-about"
        data-ready={aboutReady && allowed ? "" : undefined}
      >
        <div className="ab-copy">
          <h2 id="ab-about-h" className="ab-h2">
            <Lines s={c.about} />
          </h2>
          <p className="ab-p">{c.about.text}</p>
          <Cta to="/proof">{c.about.cta}</Cta>
        </div>
        <div className="ab-side">
          <div className="ab-frame" aria-hidden="true">
            <img
              className="ab-still"
              src={aboutStill}
              alt=""
              width={1288}
              height={1288}
              decoding="async"
              loading="lazy"
            />
            <SceneVideo
              videoRef={aboutVideo}
              hold={lead !== "about"}
              className="ab-video"
              src={mediaUrl("about", "about.mp4")}
              poster={aboutStill}
            />
            <div className="ab-tint" />
          </div>
        </div>
      </section>
    </>
  );
}
