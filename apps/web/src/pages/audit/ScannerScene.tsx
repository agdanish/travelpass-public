import { Pause, Play } from "lucide-react";
import { Fragment, type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { scrollToId, useInView, useMotion, usePageVisible } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { useTheme } from "../../theme-provider";
import { Ic, stateTone } from "../../ui";
import { type Belt, createBelt } from "./belt";
import { AU } from "./copy";
import type { BeltCard } from "./data";
import "./scanner.css";

const when = (at: string, lang: "en" | "ko") =>
  at ? new Date(at).toLocaleString(lang === "ko" ? "ko-KR" : "en-GB", { dateStyle: "short", timeStyle: "medium" }) : "";

/**
 * Audit-log scene, template "Scanner Comparison": two lines of headline and a short paragraph above a belt of cards. The cards
 * are the latest events of the log, drifting left past a glowing line: right of it an event is the readable entry, at it the
 * card dissolves into particles, left of it the same area is that event's exact JSON. A badge on the line counts the bytes
 * and fields of the entry being scanned. Hover slows the belt, a drag scrubs it with inertia. The belt is decoration (hidden
 * from assistive technology, with a pause control); the log below is the content. The scene follows the theme.
 */
export function ScannerScene({ cards }: { cards: BeltCard[] }) {
  const { lang } = useI18n();
  const c = AU[lang];
  const { theme } = useTheme();
  const { allowed } = useMotion();
  const scene = useRef<HTMLElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const belt = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bytesEl = useRef<HTMLSpanElement>(null);
  const fieldsEl = useRef<HTMLSpanElement>(null);
  const [engine, setEngine] = useState<Belt | null>(null);
  const visible = usePageVisible();
  const inView = useInView(scene, "80px");
  const active = visible && inView;
  const [paused, setPaused] = useState(false);
  const base = href("/audit");
  const key = cards.map((k) => k.key).join("|");
  // The belt is rebuilt only when the set of cards changes, so a refresh of the same log never makes it jump.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the cards
  const info = useMemo(() => cards.map((k) => ({ bytes: k.bytes, fields: k.fields })), [key]);

  // The belt sits below the hero whatever its height (a long Korean line, a narrow phone): the hero's bottom edge, plus room for
  // the badge, becomes the least the belt's top may be (--ad-need, in the scene's own pixels).
  useLayoutEffect(() => {
    const s = scene.current;
    const h = hero.current;
    if (!s || !h) return;
    const fit = () => {
      const need = h.getBoundingClientRect().bottom - s.getBoundingClientRect().top + 92;
      s.style.setProperty("--ad-need", `${Math.ceil(need)}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(h, { box: "border-box" });
    ro.observe(s);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = belt.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const b = createBelt(el, cv, info, {
      allowed,
      onInfo: (i) => {
        if (bytesEl.current) bytesEl.current.textContent = c.badge.bytes(i.bytes);
        if (fieldsEl.current) fieldsEl.current.textContent = c.badge.fields(i.fields);
      },
    });
    setEngine(b);
    const ro = new ResizeObserver(() => b.refresh());
    ro.observe(el);
    return () => {
      ro.disconnect();
      b.destroy();
      setEngine(null);
    };
  }, [info, allowed, c]);
  useEffect(() => engine?.setActive(active), [engine, active]);
  useEffect(() => engine?.setPaused(paused), [engine, paused]);
  // The belt reads its colours from CSS variables, which change with the theme.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh when the theme changes
  useEffect(() => engine?.refresh(), [engine, theme]);

  const go = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    scrollToId(id);
  };

  return (
    <Scene
      id="intro"
      label={c.sceneLabel}
      className="ad"
      innerRef={scene}
      data-ad-theme={theme}
      data-intro={allowed ? "play" : undefined}
    >
      <div ref={hero} className="ad-hero">
        <div className="ad-hero-l">
          <p className="ad-eyebrow ad-r">{c.eyebrow}</p>
          <h1 className="ad-h1">
            {c.h1.map((line, i) => (
              <Fragment key={line}>
                {i > 0 ? " " : null}
                <span className={`ad-ln ad-ln-${i + 1} ad-r`}>{line}</span>
              </Fragment>
            ))}
          </h1>
        </div>
        <div className="ad-hero-r ad-r">
          <p className="ad-lead">{c.lead}</p>
          <a className="ad-cta" href={`${base}#events`} onClick={go("events")}>
            {c.cta}
          </a>
        </div>
      </div>

      <div ref={belt} className="ad-belt ad-r" aria-hidden="true">
        <div className="ad-codes">
          {cards.map((k) => (
            <div key={k.key} className="ad-code">
              <pre className="ad-json">{k.json}</pre>
              <pre className="ad-meta">{`// bytes: ${k.bytes}\n// fields: ${k.fields}${k.event ? `\n// ${k.event.flowId}` : ""}`}</pre>
            </div>
          ))}
        </div>
        <div className="ad-cards">
          {cards.map((k) => {
            const e = k.event;
            return (
              <article key={k.key} className="ad-card" data-tone={e ? stateTone(e.state) : "neutral"}>
                <div className="ad-k">
                  <header className="ad-k-top">
                    <span className="ad-k-time">{e ? when(e.at, lang) : ""}</span>
                    <span className="ad-k-state">{e ? e.state : ""}</span>
                  </header>
                  <p className="ad-k-kick">{e ? `${e.scenario} · ${e.actor}` : c.eyebrow}</p>
                  <h3 className="ad-k-title">{e ? e.title[lang] : c.emptyTitle}</h3>
                  <p className="ad-k-detail">{e ? e.detail : c.emptyDetail}</p>
                  <p className="ad-k-foot">{e ? e.flowId : ""}</p>
                </div>
              </article>
            );
          })}
        </div>
        <canvas ref={canvas} className="ad-fx" />
      </div>

      <div className="ad-scan" aria-hidden="true">
        <i />
        <b />
      </div>
      <div className="ad-badge" aria-hidden="true">
        <span className="ad-badge-l">{c.badge.label}</span>
        <span className="ad-pill">
          <span ref={bytesEl} className="ad-pill-n" />
          <span ref={fieldsEl} className="ad-pill-p" />
        </span>
      </div>
      <button type="button" className="ad-pause" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
        <Ic icon={paused ? Play : Pause} size={14} />
        {paused ? c.play : c.pause}
      </button>
    </Scene>
  );
}
