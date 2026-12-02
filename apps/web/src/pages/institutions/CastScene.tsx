import { type CSSProperties, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl, useReleaseVideo } from "../../scene/media";
import { scrollToId, useInView, useMotion, usePageVisible } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { useTheme } from "../../theme-provider";
import { IN } from "./copy";
import type { InstRow } from "./data";
import { createScrollScene, type ScrollScene } from "./scroll";
import "./cast.css";

const poster = (i: number) => mediaUrl("institutions", `poster-${i + 1}.webp`);

/** The picture behind the words: the clip (or one still of it when the panels are stacked), a tint in dark, a light wash. */
function Backdrop({ children }: { children: React.ReactNode }) {
  return (
    <div className="ci-bd" aria-hidden="true">
      <div className="ci-media">{children}</div>
      <div className="ci-tint" />
      <div className="ci-veil" />
    </div>
  );
}

/**
 * Institutions scene, template "Cast and Render": a full-screen clip that the page scroll scrubs frame by frame (the page never
 * moves for it: the stage is sticky inside a tall track) with three panels cross-fading over it, one for each institution of the
 * demo world and the regulator. With reduced motion, `?motion=off`, or once the keyboard has moved focus into the scene, the
 * panels are stacked one under the other, each over its own still, and nothing is scrubbed.
 */
export function CastScene({ rows }: { rows: InstRow[] }) {
  const { lang } = useI18n();
  const c = IN[lang];
  const { theme } = useTheme();
  const { allowed } = useMotion();
  const [kb, setKb] = useState(false);
  const stacked = !allowed || kb;
  const host = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  useReleaseVideo(video);
  const panelEls = useRef<(HTMLElement | null)[]>([]);
  const dotEls = useRef<(HTMLButtonElement | null)[]>([]);
  const focused = useRef<HTMLElement | null>(null);
  const near = useInView(host, "50% 0px");
  const inView = useInView(host);
  const visible = usePageVisible();
  const [loaded, setLoaded] = useState(false);
  const [engine, setEngine] = useState<ScrollScene | null>(null);

  const institutions = rows.filter((r) => r.kind === "institution").slice(0, 2);
  const regulator = rows.find((r) => r.kind === "regulator");
  const panels = regulator ? [...institutions, regulator] : institutions;

  useEffect(() => {
    if (near) setLoaded(true);
  }, [near]);

  useEffect(() => {
    if (stacked) return;
    const h = host.current;
    const s = stage.current;
    if (!h || !s) return;
    const scene = createScrollScene({
      host: h,
      stage: s,
      video: video.current,
      panels: panelEls.current.filter((el): el is HTMLElement => Boolean(el)),
      dots: dotEls.current.filter((el): el is HTMLButtonElement => Boolean(el)),
    });
    setEngine(scene);
    return () => {
      scene.destroy();
      setEngine(null);
    };
  }, [stacked]);

  useEffect(() => {
    engine?.setActive(!stacked && visible && inView);
  }, [engine, stacked, visible, inView]);

  // The first focus that comes from the keyboard stacks the panels, so every link is on screen where focus is.
  useEffect(() => {
    const s = stage.current;
    if (!s || stacked) return;
    const on = (e: Event) => {
      const el = e.target as HTMLElement;
      if (!el.matches(":focus-visible")) return;
      focused.current = el;
      setKb(true);
    };
    s.addEventListener("focusin", on);
    return () => s.removeEventListener("focusin", on);
  }, [stacked]);
  useLayoutEffect(() => {
    if (!kb || !focused.current) return;
    focused.current.scrollIntoView({ block: "center" });
    focused.current = null;
  }, [kb]);

  const go = (e: MouseEvent, slug: string) => {
    e.preventDefault();
    scrollToId(slug);
  };
  const place = (r: InstRow) => [r.town, r.jurisdiction].filter(Boolean).join(", ");

  return (
    <Scene
      innerRef={host}
      id="intro"
      label={c.sceneLabel}
      className="ci"
      data-ci-theme={theme}
      data-stack={stacked ? "1" : undefined}
    >
      <h1 className="sr-only">{c.h1}</h1>
      <div ref={stage} className="ci-stage">
        {stacked ? null : (
          <Backdrop>
            <video
              ref={video}
              muted
              playsInline
              preload="auto"
              poster={poster(0)}
              src={allowed && loaded ? mediaUrl("institutions", "scrub.mp4") : undefined}
              tabIndex={-1}
            />
          </Backdrop>
        )}
        <div className="ci-panels">
          {panels.map((r, i) => (
            <article
              key={r.id}
              ref={(el) => {
                panelEls.current[i] = el;
              }}
              className="ci-panel"
              data-i={i}
              data-live={i === 0 ? "" : undefined}
            >
              {stacked ? (
                <Backdrop>
                  <img src={poster(i)} alt="" />
                </Backdrop>
              ) : null}
              <div className="ci-in" style={{ "--ci-i": i } as CSSProperties}>
                <p className="ci-eyebrow">
                  <span>{c.panels[i]?.tag}</span>
                  {place(r) ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{place(r)}</span>
                    </>
                  ) : null}
                  <span className="ci-fic">{c.fictional}</span>
                </p>
                <h2 className="ci-h">{r.display}</h2>
                <p className="ci-sub">{c.panels[i]?.sub}</p>
                <div className="ci-cta">
                  <a className="ci-pill" href={`${href("/institutions")}#${r.slug}`} onClick={(e) => go(e, r.slug)}>
                    {c.cta}
                    <span className="sr-only">: {r.display}</span>
                  </a>
                </div>
              </div>
            </article>
          ))}
        </div>
        {stacked ? null : (
          <div className="ci-rail" aria-hidden="true">
            {panels.map((r, i) => (
              <button
                key={r.id}
                ref={(el) => {
                  dotEls.current[i] = el;
                }}
                type="button"
                tabIndex={-1}
                className="ci-dot"
                data-on={i === 0 ? "" : undefined}
                aria-label={c.dots(i + 1, panels.length)}
                onClick={() => engine?.show(i, true)}
              />
            ))}
          </div>
        )}
        <p className="ci-foot">{c.foot}</p>
      </div>
    </Scene>
  );
}
