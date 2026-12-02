import { ArrowRight } from "lucide-react";
import { type FormEvent, useEffect, useRef } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl, useReleaseVideo } from "../../scene/media";
import { scrollToId, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { useTheme } from "../../theme-provider";
import { Ic } from "../../ui";
import { AG } from "./copy";
import "./registry.css";

/**
 * Agent registry scene, template "IntelligentX": a pale page, a looping black humanoid head under a soft top fade, a two-tone
 * headline with a small "eye" lozenge, a white search capsule with a round arrow, and quiet text anchors at the edges. The
 * capsule really filters the roster below; the arrow (or Enter) jumps to it. The clip plays only while the scene is on
 * screen and the tab is visible; reduced motion and `?motion=off` show the poster. The scene follows the theme: the page
 * ground `#edeef5` in light, a lit stage behind the head in dark.
 */
export function RegistryScene({
  query,
  onQuery,
  registryLabel,
  recorded,
}: {
  query: string;
  onQuery: (q: string) => void;
  /** The chain the registry lives on, e.g. "HSK Chain (testnet)"; null until the node has answered. */
  registryLabel: string | null;
  recorded: boolean;
}) {
  const { lang, setLang } = useI18n();
  const { theme } = useTheme();
  const c = AG[lang];
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useReleaseVideo(videoRef);
  const active = useSceneActive(hostRef);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active) {
      v.preload = "auto";
      void v.play().catch(() => undefined);
    } else v.pause();
  }, [active]);

  const go = (e?: FormEvent) => {
    e?.preventDefault();
    scrollToId("console");
  };

  return (
    <Scene
      innerRef={hostRef}
      id="intro"
      label={c.sceneLabel}
      className={`ag ${allowed ? "" : "is-static"}`}
      data-ag-theme={theme}
    >
      <div className="ag-video" aria-hidden="true">
        <video
          ref={videoRef}
          muted
          loop
          playsInline
          preload="none"
          poster={mediaUrl("agents", "poster.webp")}
          src={allowed ? mediaUrl("agents", "registry.mp4") : undefined}
          tabIndex={-1}
        />
        <div className="ag-fade-t" />
        <div className="ag-fade-b" />
      </div>
      <div className="ag-hero">
        <div className="ag-text">
          <h1 className="ag-h1">
            <span className="ag-dark">{c.headA}</span> <span className="ag-grey">{c.headB}</span>{" "}
            <span className="ag-grey">
              {c.headC}{" "}
              <i className="ag-eye" aria-hidden="true">
                <b />
              </i>{" "}
              {c.headD}
            </span>
          </h1>
          {recorded ? (
            <div className="ag-links">
              <a className="ag-btn" href={`${href("/agents")}#console`} onClick={go}>
                {c.holdsEyebrow}
                <Ic icon={ArrowRight} size={14} />
              </a>
              <a className="ag-btn ag-btn-ghost" href={href("/proof")}>
                {c.proofLink}
              </a>
            </div>
          ) : (
            <search className="ag-searchbox">
              <form className="ag-search" onSubmit={go}>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => onQuery(e.target.value)}
                  placeholder={c.searchPlaceholder}
                  aria-label={c.searchLabel}
                  autoComplete="off"
                />
                <button type="submit" className="ag-go" aria-label={c.searchGo}>
                  <Ic icon={ArrowRight} size={16} />
                </button>
              </form>
            </search>
          )}
        </div>
      </div>
      <button
        type="button"
        className="ag-lang"
        aria-label={`${c.langPill}: ${c.langSwitch}`}
        onClick={() => setLang(lang === "en" ? "ko" : "en")}
      >
        {c.langPill}
      </button>
      <span className="ag-edge ag-edge-l">
        {recorded ? c.edgeRecorded : registryLabel ? c.edgeRegistry(registryLabel) : c.edgeFictional}
      </span>
      <span className="ag-edge ag-edge-r">{c.edgeFictional}</span>
    </Scene>
  );
}
