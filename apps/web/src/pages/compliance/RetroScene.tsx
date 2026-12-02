import { Check, Copy } from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { short } from "../../api";
import { useI18n } from "../../i18n";
import { href, replaceHash } from "../../router";
import { mediaUrl, useReleaseVideo } from "../../scene/media";
import { scrollToId, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { useScrub } from "../../scene/scrub";
import { useTypewriter } from "../../scene/typewriter";
import { Ic } from "../../ui";
import type { Tab } from "./Console";
import { CF } from "./copy";
import "./retro.css";

/** The frame where the figure faces us: the poster, and where the clip rests until the pointer moves. */
const REST_T = 0.8;

/**
 * Compliance scene, template "Mainframe": a person with a retro computer for a head, scrubbed back and forth by horizontal
 * pointer movement (a swipe on touch), over a blurred intro label, a typewriter line and white pills. The video never plays
 * by itself. Reduced motion and `?motion=off` show the poster and the whole sentence at once. The pills are links that jump
 * into the console (and pick its tab); the outline pill copies the ledger address.
 */
export function RetroScene({ ledgerAddress, recorded = false }: { ledgerAddress?: string | null; recorded?: boolean }) {
  const { lang } = useI18n();
  const c = CF[lang];
  const line = recorded ? c.typeRecorded : c.type;
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useReleaseVideo(videoRef);
  const active = useSceneActive(hostRef);
  useScrub(videoRef, { active, start: REST_T, surface: hostRef });
  const { displayed, done } = useTypewriter(line, { enabled: allowed });
  const [pills, setPills] = useState(!allowed);
  const [copied, setCopied] = useState(false);

  // The pills come in 400 ms after load, whether or not the sentence has finished typing.
  useEffect(() => {
    if (!allowed) {
      setPills(true);
      return;
    }
    const t = window.setTimeout(() => setPills(true), 400);
    return () => window.clearTimeout(t);
  }, [allowed]);

  const go = (e: MouseEvent, id: string, tab?: Tab) => {
    e.preventDefault();
    if (tab) replaceHash(`/compliance?tab=${tab}`);
    scrollToId(id);
  };
  const copy = () => {
    if (!ledgerAddress) return;
    void navigator.clipboard?.writeText(ledgerAddress).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  const base = href("/compliance");

  return (
    <Scene
      innerRef={hostRef}
      id="intro"
      label={c.sceneLabel}
      className={`rf ${pills ? "is-in" : ""} ${allowed ? "" : "is-static"}`}
    >
      <div className="rf-video" aria-hidden="true">
        <video
          ref={videoRef}
          muted
          playsInline
          preload="none"
          poster={mediaUrl("compliance", "poster.webp")}
          src={allowed ? mediaUrl("compliance", "scrub.mp4") : undefined}
          tabIndex={-1}
        />
      </div>
      <div className="rf-shade" aria-hidden="true" />
      <div className="rf-hero">
        <div className="rf-in">
          <h1 className="sr-only">{c.h1}</h1>
          <p className="rf-blur" aria-hidden="true">
            {c.blur[0]}
            <br />
            {c.blur[1]}
          </p>
          <p className="rf-type">
            <span className="rf-ghost" aria-hidden="true">
              {line}
            </span>
            <span className="rf-live" aria-hidden="true">
              {displayed}
              {!done && <i className="rf-caret" />}
            </span>
            <span className="sr-only">{line}</span>
          </p>
          <div className="rf-pills">
            {recorded ? (
              <>
                <a className="rf-pill" href={`${base}#console`} onClick={(e) => go(e, "console")}>
                  {c.goRecorded}
                </a>
                <a className="rf-pill" href={href("/proof")}>
                  {c.staticProof}
                </a>
              </>
            ) : (
              <>
                <a className="rf-pill" href={`${base}#console`} onClick={(e) => go(e, "console")}>
                  {c.goConsole}
                </a>
                <a className="rf-pill" href={`${base}#watchlist`} onClick={(e) => go(e, "watchlist")}>
                  {c.goWatch}
                </a>
                <a
                  className="rf-pill"
                  href={`${base}?tab=HARBOUR-HK#console`}
                  onClick={(e) => go(e, "console", "HARBOUR-HK")}
                >
                  {c.goFreeze}
                </a>
                <a
                  className="rf-pill"
                  href={`${base}?tab=REGULATOR#console`}
                  onClick={(e) => go(e, "console", "REGULATOR")}
                >
                  {c.goRecord}
                </a>
              </>
            )}
            {ledgerAddress ? (
              <button
                type="button"
                className="rf-pill rf-pill-ghost"
                aria-label={`${c.ledger} ${short(ledgerAddress, 4)}: ${c.copyLedger}`}
                onClick={copy}
              >
                <span>
                  {c.ledger} <u>{short(ledgerAddress, 4)}</u>
                </span>
                <Ic icon={copied ? Check : Copy} size={12} />
                <span role="status" className="sr-only">
                  {copied ? c.copied : ""}
                </span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </Scene>
  );
}
