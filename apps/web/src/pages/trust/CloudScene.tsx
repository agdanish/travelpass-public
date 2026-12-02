import { type MouseEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useAfterTransition, useMedia, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { type CloudHandle, cloudSupported, createCloud } from "./cloud/engine";
import { Thumb } from "./Thumb";
import "./cloud.css";
import { TC } from "./copy";

export type TrustCounts = { real: number; chain: number; threats: number; limits: number };

/** Where each chip and card goes: the section ids on the page. */
const CHIP_TARGETS = ["console", "real", "chain", "threats", "limits"];
const CARD_TARGETS = ["real", "chain", "threats", "limits"];

/** `?particles=128|256|512` pins the particle count (tests, still-image renders); otherwise a phone or a touch screen gets 128. */
function pickSize(): { size: number; lock: boolean } {
  const q = Number(new URLSearchParams(window.location.search).get("particles"));
  if (q === 128 || q === 256 || q === 512) return { size: q, lock: true };
  const coarse = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 760;
  return { size: coarse ? 128 : 512, lock: false };
}

/** The free band between the text columns on a wide screen (the same numbers as cloud.css); the whole width when stacked. */
function freeBand(w: number): { left: number; right: number } {
  if (w < 1000) return { left: 0, right: w };
  return { left: 344, right: w - (w > 1100 ? 470 : 344) };
}

/**
 * Trust and limits scene, template "Axon": a pure black page with a GPU particle cloud (a twisted ring) that the cursor
 * stirs, and a thin monospace layer on top: the title, a round counter, section chips, a column of cards and a text column.
 * The cards are code-drawn animations (the template's are third-party screen recordings) and, like the chips, open the
 * sections below. Reduced motion, `?motion=off` and no WebGL show a still image of the cloud; the layer is the same.
 * The cloud pauses when the scene is off screen or the tab is hidden, and steps its particle count down on a slow GPU.
 * Below 1000 px the cards go and the scene stacks (title, cloud, text); below 760 px the chips go too, as in the template.
 */
export function CloudScene({ counts }: { counts: TrustCounts }) {
  const { lang } = useI18n();
  const c = TC[lang];
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cloudRef = useRef<CloudHandle | null>(null);
  const [gl] = useState(() => cloudSupported());
  const [broken, setBroken] = useState(false);
  const [ready, setReady] = useState(false);
  const live = gl && allowed && !broken;
  const active = useSceneActive(hostRef);
  // The GPU start-up (context, shaders, 262,144 particles) waits until the page transition has finished.
  const booted = useAfterTransition();
  const chips = useMedia("(min-width: 761px)");
  const cards = useMedia("(min-width: 1000px)");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!live || !booted || !canvas) return;
    let cloud: CloudHandle;
    try {
      cloud = createCloud(canvas, {
        ...pickSize(),
        onLost: () => setBroken(true),
        band: () => freeBand(canvas.clientWidth),
      });
    } catch {
      setBroken(true);
      return;
    }
    cloudRef.current = cloud;
    setReady(true);
    const ro = new ResizeObserver(() => cloud.resize());
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      cloud.dispose();
      cloudRef.current = null;
      setReady(false);
    };
  }, [live, booted]);

  useEffect(() => {
    cloudRef.current?.setActive(active && ready);
  }, [active, ready]);

  const go = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    scrollToId(id);
  };
  const base = href("/trust");
  const meta = [counts.real, counts.chain, counts.threats, counts.limits];

  return (
    <Scene innerRef={hostRef} id="intro" label={c.sceneLabel} className={`tc ${live ? "" : "is-still"}`}>
      <div className="tc-canvas-wrap" aria-hidden="true">
        {live ? (
          <canvas ref={canvasRef} className="tc-canvas" />
        ) : (
          <div className="tc-still" style={{ backgroundImage: `url(${mediaUrl("trust", "cloud.webp")})` }} />
        )}
      </div>
      <div className="tc-ui">
        <header className="tc-brand">
          <h1 className="tc-name">{c.title}</h1>
          <p className="tc-sub">{c.subtitle}</p>
        </header>
        <div className="tc-counter" role="img" aria-label={c.counterLabel(counts.limits)}>
          {String(counts.limits).padStart(2, "0")}
        </div>
        {chips ? (
          <nav className="tc-tags" aria-label={c.chipsLabel}>
            {c.chips.map((label, i) => {
              const id = CHIP_TARGETS[i] as string;
              return (
                <a
                  key={label}
                  className="tc-chip"
                  href={`${base}#${id}`}
                  onClick={go(id)}
                  aria-current={i === 0 ? "true" : undefined}
                >
                  {label}
                </a>
              );
            })}
          </nav>
        ) : null}
        {cards ? (
          <ul className="tc-list" aria-label={c.cardsLabel}>
            {c.cards.map(([title, line], i) => {
              const id = CARD_TARGETS[i] as string;
              const metaFn = c.cardMeta[i];
              const [kind, count] = metaFn ? metaFn(meta[i] as number) : ["", ""];
              return (
                <li key={title}>
                  <a className="tc-card" href={`${base}#${id}`} onClick={go(id)}>
                    <div className="tc-thumb" aria-hidden="true">
                      <Thumb kind={i} play={allowed && active} />
                    </div>
                    <div className="tc-meta">
                      <span>{`${title}\n${line}`}</span>
                      <span>{`${kind}\n${count}`}</span>
                    </div>
                  </a>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="tc-about">
          <h2>{c.infoHead}</h2>
          <p>{c.info}</p>
          <h2>{c.aimsHead}</h2>
          {c.aims.map((p) => (
            <p key={p}>{p}</p>
          ))}
          <h2>{c.exploringHead}</h2>
          <ul>
            {c.exploring.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <h2>{c.connectHead}</h2>
          {c.connect.map(([label, path]) => (
            <a key={path} href={href(path)}>
              {label}
            </a>
          ))}
        </div>
      </div>
    </Scene>
  );
}
