import { Anchor, FileSignature, type LucideIcon, ScanSearch } from "lucide-react";
import { type MouseEvent, useEffect, useRef } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { mediaUrl } from "../../scene/media";
import { scrollToId, useAfterTransition, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { useTheme } from "../../theme-provider";
import { Ic } from "../../ui";
import { RC } from "./copy";
import { createHands, type HandsHandle } from "./hands";
import "./hands.css";

/** A frame of the loop where both hands are in the first pose and well apart from the copy: the still for reduced motion. */
const STILL_T = 1.2;

type Props = {
  /** Small line above the headline: the flow this receipt belongs to, when known. */
  flowLine?: string;
  /** Route to scroll to / open for the CTA. */
  routePath: string;
  /** Where this receipt's records live. Sandbox receipts (local anvil or the browser replay) never claim HSK. */
  anchoredOn?: "hsk" | "sandbox";
};

/**
 * Receipt template "Kindred": two hands (two institutions) reach toward each other, drawn live as a halftone of dots on a
 * canvas from a self-hosted photo sheet. Reduced motion or `?motion=off` draws one still frame instead; the loop pauses when
 * the tab is hidden or the scene is off screen.
 */
export function HandsScene({ flowLine, routePath, anchoredOn = "hsk" }: Props) {
  const { lang, t } = useI18n();
  const c = RC[lang];
  const { theme } = useTheme();
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handsRef = useRef<HandsHandle | null>(null);
  const active = useSceneActive(hostRef);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  // The sheet's decode and the first frames wait until the page transition has finished.
  const booted = useAfterTransition();

  // Load the sheet once and build the engine.
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host || !booted) return;
    let cancelled = false;
    const img = new Image();
    img.src = mediaUrl("payment-receipt", "hands-sheet.webp");
    const portrait = window.matchMedia("(max-aspect-ratio: 1/1)");
    void img.decode().then(() => {
      if (cancelled) return;
      const hands = createHands(canvas, img, { portrait: () => portrait.matches });
      hands.setInk(getComputedStyle(host).color);
      handsRef.current = hands;
      hands.draw(STILL_T);
      if (allowedRef.current) hands.start();
    });
    const ro = new ResizeObserver(() => {
      const h = handsRef.current;
      if (!h) return;
      h.resize();
      if (!allowedRef.current) h.draw(STILL_T);
    });
    ro.observe(host);
    return () => {
      cancelled = true;
      ro.disconnect();
      handsRef.current?.dispose();
      handsRef.current = null;
    };
  }, [booted]);

  // Dots follow the theme.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme changes the computed ink colour
  useEffect(() => {
    const hands = handsRef.current;
    const host = hostRef.current;
    if (!hands || !host) return;
    hands.setInk(getComputedStyle(host).color);
    if (!allowedRef.current) hands.draw(STILL_T);
  }, [theme]);

  // Run only while allowed, visible and on screen.
  useEffect(() => {
    const hands = handsRef.current;
    if (!hands) return;
    if (allowed && active) hands.start();
    else {
      hands.stop();
      if (!allowed) hands.draw(STILL_T);
    }
  }, [allowed, active]);

  const trust: [LucideIcon, string][] = [
    [ScanSearch, t("trustScreened")],
    [FileSignature, t("trustCosigned")],
    [Anchor, t(anchoredOn === "sandbox" ? "trustAnchoredSandbox" : "trustAnchored")],
  ];
  const go = (e: MouseEvent) => {
    e.preventDefault();
    scrollToId("receipt");
  };
  return (
    <Scene innerRef={hostRef} id="intro" label={c.sceneLabel} className="kd">
      <div className="kd-canvas" aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>
      <div className="kd-copy">
        <p className="kd-eyebrow">{flowLine ?? c.eyebrow}</p>
        <h1 className="kd-h1">
          <span className="kd-grey">{c.h1[0]}</span>
          <span>{c.h1[1]}</span>
        </h1>
        <p className="kd-sub">{c.sub}</p>
        <div className="kd-cta">
          <a className="kd-pill" href={`${href(routePath)}#receipt`} onClick={go}>
            {c.cta}
          </a>
        </div>
      </div>
      <ul className="kd-trust">
        {trust.map(([icon, label]) => (
          <li key={label}>
            <Ic icon={icon} size={16} />
            {label}
          </li>
        ))}
      </ul>
    </Scene>
  );
}
