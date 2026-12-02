import { ArrowRight, Check } from "lucide-react";
import { type MouseEvent, useEffect, useRef } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl, useReleaseVideo } from "../../scene/media";
import { scrollToId, useMedia, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { useScrub } from "../../scene/scrub";
import { useTypewriter } from "../../scene/typewriter";
import { useTheme } from "../../theme-provider";
import { Ic } from "../../ui";
import { AP, type Kind } from "./copy";
import "./inbox.css";

export const KINDS: Kind[] = ["pre-sign", "pre-submit", "step-up"];

/** The frame with the iridescent face: the poster, and where the clip rests until the pointer moves. */
const REST_T = 1.5;

export type InboxStatus = "live" | "checking" | "offline" | "recorded";

/**
 * Approval inbox scene, template "Contact Cybernetic": a glossy figure on a pale ground, scrubbed back and forth by
 * horizontal pointer movement on a wide screen (it plays once on a phone, under the text), a typewriter headline, a short
 * description and multi-select pills. The pills filter the queue below by kind; the banner says what is shown and how many
 * requests wait. The scene follows the theme: white in light, dark with a lit stage behind the figure in dark.
 * Reduced motion and `?motion=off` show the poster and the whole headline at once.
 */
export function InboxScene({
  kinds,
  onKinds,
  counts,
  status,
}: {
  kinds: Kind[];
  onKinds: (k: Kind[]) => void;
  /** Waiting requests per kind; null until the node has answered. */
  counts: Record<Kind, number> | null;
  status: InboxStatus;
}) {
  const { lang } = useI18n();
  const { theme } = useTheme();
  const c = AP[lang];
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useReleaseVideo(videoRef);
  const active = useSceneActive(hostRef);
  const wide = useMedia("(min-width: 1024px)");
  useScrub(videoRef, { active: active && wide, start: REST_T, surface: hostRef });
  const { displayed, done } = useTypewriter(c.headline, { enabled: allowed });

  // Below 1024 px the template plays the clip instead of scrubbing it: once, from the start, while the scene is on screen.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || wide || !active) return;
    v.preload = "auto";
    void v.play().catch(() => undefined);
    return () => v.pause();
  }, [active, wide]);

  const recorded = status === "recorded";
  const total = counts ? KINDS.reduce((n, k) => n + counts[k], 0) : null;
  const chip = recorded
    ? c.recordedChip
    : status === "offline"
      ? c.offline
      : total === null
        ? c.checking
        : total > 0
          ? c.waiting(total)
          : c.none;
  const shown = kinds.length ? kinds.reduce((n, k) => n + (counts?.[k] ?? 0), 0) : total;
  const banner = `${kinds.length ? `${c.showing}: ${kinds.map((k) => c.kinds[k]).join(", ")}` : c.showingAll}${
    shown !== null && status !== "offline" ? ` · ${c.waitingShort(shown)}` : ""
  }`;
  const toggle = (k: Kind) => onKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]);
  const goConsole = (e: MouseEvent) => {
    e.preventDefault();
    scrollToId("console");
  };
  const base = href("/approvals");

  return (
    <Scene
      innerRef={hostRef}
      id="intro"
      label={c.sceneLabel}
      className={`ix ${allowed ? "" : "is-static"}`}
      data-ix-theme={theme}
    >
      <div className="ix-video" aria-hidden="true">
        <video
          ref={videoRef}
          muted
          playsInline
          preload="none"
          poster={mediaUrl("approvals", "poster.webp")}
          src={allowed ? mediaUrl("approvals", "inbox.mp4") : undefined}
          tabIndex={-1}
        />
      </div>
      <div className="ix-shade" aria-hidden="true" />
      <div className="ix-hero">
        <div className="ix-in">
          <p className="ix-chip" role="status">
            <i className="ix-dot" data-s={status === "live" && total ? "wait" : status} aria-hidden="true" />
            {chip}
          </p>
          <h1 className="ix-h1">
            <span className="sr-only">{c.h1}</span>
            <span className="ix-ghost" aria-hidden="true">
              {c.headline}
            </span>
            <span className="ix-live" aria-hidden="true">
              {displayed}
              {!done && <i className="ix-caret" />}
            </span>
          </h1>
          <p className="ix-lead">{c.lead}</p>
          {recorded ? (
            <div className="ix-pills">
              <a className="ix-pill" href={`${base}#console`} onClick={goConsole}>
                {c.howLink}
              </a>
              <a className="ix-pill" href={href("/proof")}>
                {c.proofLink}
              </a>
            </div>
          ) : (
            <fieldset className="ix-filter">
              <legend className="ix-ft">{c.filterTitle}</legend>
              <p className="ix-fh">{c.filterHint}</p>
              <div className="ix-pills">
                {KINDS.map((k) => {
                  const on = kinds.includes(k);
                  return (
                    <button key={k} type="button" className="ix-pill" aria-pressed={on} onClick={() => toggle(k)}>
                      {on ? (
                        <span className="ix-check">
                          <Ic icon={Check} size={16} />
                        </span>
                      ) : null}
                      {c.kinds[k]}
                      {counts ? (
                        <>
                          <span className="ix-count" aria-hidden="true">
                            {counts[k]}
                          </span>
                          <span className="sr-only">{c.waitingShort(counts[k])}</span>
                        </>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <div className="ix-banner">
                <p aria-live="polite">{banner}</p>
                <a className="ix-go" href={`${base}#console`} onClick={goConsole}>
                  {c.review}
                  <Ic icon={ArrowRight} size={14} />
                </a>
              </div>
            </fieldset>
          )}
        </div>
      </div>
    </Scene>
  );
}
