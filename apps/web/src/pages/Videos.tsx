import {
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { useMotion, usePageVisible } from "../scene/motion";
import "./videos/videos.css";
import {
  CHAPTERS,
  cutA,
  cutB,
  embedUrl,
  FEATURED,
  mmss,
  REPO_URL,
  type RecordItem,
  SHELF,
  VIDEOS,
  watchUrl,
} from "./videos/videos";

/**
 * Videos (`#/videos`): the "Record Wall". A photograph of a white room on a fixed 1600 x 893 canvas, cover-scaled into the
 * area under the site header; a wall interface, a cover row of twelve featured records and a shelf of chapter spines.
 * Pulling a record unfolds its sleeve, slides the vinyl out and shows the tonearm; play swings the arm, spins the disc and
 * projects the YouTube video onto the wall. No iframe exists before the first play; an empty video id shows a note.
 */
const BASE = import.meta.env.BASE_URL;
const CW = 1600;
const CH = 893;
const WALL = { x0: 240, x1: 1265, y0: 62, y1: 640 };
const LEDGE = { x0: 420, x1: 1226, foot: 669 };
const PITCH = 18.3;
const SPINE_W = 17.4;
const EASE = "cubic-bezier(.2, .8, .2, 1)";

const COPY = {
  en: {
    name: "TravelPass",
    back: "← Reviewer Path",
    videos: "2 Videos",
    videosSub: "9:04 Recommended · 3:00 Short",
    browse: "Browse",
    watch: "Watch",
    hint: "Pull a chapter from the shelf",
    honesty:
      "Every frame is labelled: live evidence (2 Dec 2026), in-browser replay, or diagram. Fictional institutions.",
    cut: (c: string) => `Cut ${c}`,
    starts: (c: string, t: string) => `Cut ${c} · starts ${t}`,
    spineLabel: (title: string, c: string, t: string) => `${title}, Cut ${c} at ${t}`,
    metaB: "RECOMMENDED · EN · 9:04 · 2026",
    metaA: "SHORT · EN · 3:00 · 2026",
    metaCh: (c: string, t: string) => `CUT ${c} · FROM ${t} · 2026`,
    play: "Play video",
    pause: "Pause video",
    putBack: "Put the video back",
    prev: "Previous chapter",
    next: "Next chapter",
    open: "Open on YouTube ↗",
    soon: "Video link coming soon",
    github: "TravelPass on GitHub",
    listTitle: "Demo videos",
    locale: "en-GB",
  },
  ko: {
    name: "TravelPass",
    back: "← 심사자 경로",
    videos: "영상 2편",
    videosSub: "9:04 권장 · 3:00 요약",
    browse: "둘러보기",
    watch: "보기",
    hint: "선반에서 챕터를 꺼내 보세요",
    honesty:
      "모든 장면에 표시가 있습니다: 실증 기록(2026년 12월 2일), 브라우저 재생, 또는 도식. 기관은 모두 가상입니다.",
    cut: (c: string) => `Cut ${c}`,
    starts: (c: string, t: string) => `Cut ${c} · ${t}부터`,
    spineLabel: (title: string, c: string, t: string) => `${title}, Cut ${c} ${t}부터`,
    metaB: "권장 · EN · 9:04 · 2026",
    metaA: "요약 · EN · 3:00 · 2026",
    metaCh: (c: string, t: string) => `CUT ${c} · ${t}부터 · 2026`,
    play: "영상 재생",
    pause: "영상 일시 정지",
    putBack: "영상 되돌려 놓기",
    prev: "이전 챕터",
    next: "다음 챕터",
    open: "YouTube에서 열기 ↗",
    soon: "영상 링크가 곧 공개됩니다",
    github: "GitHub의 TravelPass",
    listTitle: "데모 영상",
    locale: "ko-KR",
  },
} as const;

const luminance = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
};
/** Cream or ink, whichever contrasts more with the spine colour (WCAG contrast, not a fixed luminance cut). */
const ink = (hex: string) => {
  const l = luminance(hex);
  if ((l + 0.05) / 0.0601 >= 0.9105 / (l + 0.05)) return "#17181c";
  // Cream as specified; pure white where cream would fall under 4.5:1 (the brand violet #8248F3).
  return 0.9105 / (l + 0.05) >= 4.5 ? "#f6f3ec" : "#ffffff";
};
const shade = (hex: string, k: number) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return `rgb(${f((n >> 16) & 255)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
};
/** Deterministic spine height (101 to 111 px) and lean (within ±0.85°). */
const spineH = (i: number) => 101 + ((i * 37 + 5) % 11);
const spineLean = (i: number) => ((((i * 53 + 7) % 17) - 8) / 8) * 0.85;

const STRIPES = Array.from({ length: 9 }, (_, i) => -10 + i * 14);
const DOTS = Array.from({ length: 25 }, (_, i) => ({
  k: `d${i}`,
  cx: 22 + (i % 5) * 14,
  cy: 22 + Math.floor(i / 5) * 12,
  r: 1.2 + ((i * 7) % 5) * 0.7,
}));
const BARS = Array.from({ length: 9 }, (_, i) => ({ x: 18 + i * 7.4, h: 8 + ((i * 29) % 23) }));

/** Drawn square sleeve for a plain record: wordmark, cut and start, title, one of five motifs. */
function Sleeve({ r, lang }: { r: RecordItem; lang: "en" | "ko" }) {
  const fg = ink(r.color);
  const tone = luminance(r.color) > 0.36 ? shade(r.color, -0.18) : shade(r.color, 0.22);
  const words = r.title[lang].split(" ");
  const lines: string[] = [""];
  for (const w of words) {
    const last = lines[lines.length - 1] as string;
    if ((last + w).length > 16 && last) lines.push(w);
    else lines[lines.length - 1] = last ? `${last} ${w}` : w;
  }
  const motif = (() => {
    switch (r.motif) {
      case 0:
        return [34, 26, 18, 10].map((rr) => (
          <circle key={rr} cx="50" cy="50" r={rr} fill="none" stroke={tone} strokeWidth="2.4" />
        ));
      case 1:
        return STRIPES.map((x) => <line key={x} x1={x} y1="80" x2={x + 30} y2="22" stroke={tone} strokeWidth="4" />);
      case 2:
        return (
          <>
            <circle cx="50" cy="50" r="17" fill={tone} />
            <rect x="0" y="56" width="100" height="14" fill={tone} opacity="0.7" />
          </>
        );
      case 3:
        return DOTS.map((d) => <circle key={d.k} cx={d.cx} cy={d.cy} r={d.r} fill={tone} />);
      default:
        return BARS.map((b) => (
          <rect key={b.x} x={b.x} y={50 - b.h / 2} width="4.2" height={b.h} rx="2.1" fill={tone} />
        ));
    }
  })();
  return (
    <svg viewBox="0 0 100 100" className="rw-drawn" aria-hidden="true">
      <rect width="100" height="100" fill={r.color} />
      {motif}
      <text x="6" y="10" fill={fg} fontFamily="Manrope" fontWeight="800" fontSize="5.4" letterSpacing="0.4">
        TRAVELPASS
      </text>
      <text x="94" y="10" fill={fg} fontFamily="JetBrains Mono" fontSize="4.6" textAnchor="end">
        CUT {r.cut} {mmss(r.start)}
      </text>
      {lines.slice(0, 3).map((l, i) => (
        <text
          key={l}
          x="6"
          y={94 - (Math.min(lines.length, 3) - 1 - i) * 7.4}
          fill={fg}
          fontFamily="Manrope"
          fontWeight="800"
          fontSize="6.6"
        >
          {l}
        </text>
      ))}
    </svg>
  );
}

function Art({ r, lang }: { r: RecordItem; lang: "en" | "ko" }) {
  return r.cover ? (
    <img src={`${BASE}media/videos/covers/${r.cover}.webp`} alt="" draggable={false} className="rw-art" />
  ) : (
    <Sleeve r={r} lang={lang} />
  );
}

/** Chapter shown on the player card: the record's own start, or the first chapter of a whole video. */
const chapterAt = (r: RecordItem) =>
  CHAPTERS.filter((c) => c.cut === r.cut && c.start <= r.start).at(-1) ?? CHAPTERS[0];

export default function VideosPage() {
  const { lang } = useI18n();
  const c = COPY[lang];
  const { allowed } = useMotion();
  const visible = usePageVisible();
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [box, setBox] = useState({ w: 1440, h: 800, top: 64 });
  const [focus, setFocus] = useState(5);
  const [pulled, setPulled] = useState<number | null>(null);
  const [landed, setLanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [projecting, setProjecting] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [now, setNow] = useState(() => new Date());

  // The scene fills the first screen under the fixed site header, full bleed (absolute, measured from its offset parent);
  // a spacer in the page flow has the same height, so the site footer follows below it and stays reachable.
  const spacer = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ top: 0, left: 0, spacer: 600 });
  useEffect(() => {
    const measure = () => {
      const el = stage.current;
      const sp = spacer.current;
      if (!el || !sp) return;
      const hdr = document.querySelector(".tp-header")?.getBoundingClientRect();
      const top = Math.max(0, Math.round(hdr?.bottom ?? 64));
      const w = document.documentElement.clientWidth;
      const h = Math.max(200, window.innerHeight - top);
      const op = (el.offsetParent ?? document.body).getBoundingClientRect();
      const spTop = sp.getBoundingClientRect().top + window.scrollY;
      setBox({ w, h, top });
      setPlace({
        top: top - (op.top + window.scrollY),
        left: -(op.left + window.scrollX),
        spacer: Math.max(0, top + h - spTop - 24),
      });
    };
    measure();
    window.addEventListener("resize", measure);
    const t = window.setTimeout(measure, 400);
    return () => {
      window.removeEventListener("resize", measure);
      window.clearTimeout(t);
    };
  }, []);

  // Live clock, refreshed every 15 s while the tab is visible (no animation frame loop).
  useEffect(() => {
    if (!visible) return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, [visible]);

  // Cover scaling and the visible parts of the wall and the ledge (responsive rule).
  const s = Math.max(box.w / CW, box.h / CH);
  const ox = (box.w - CW * s) / 2;
  const oy = (box.h - CH * s) / 2;
  const visL = -ox / s;
  const visR = (box.w - ox) / s;
  const visT = -oy / s;
  const visB = (box.h - oy) / s;
  const wx0 = Math.max(WALL.x0, visL + 8);
  const wx1 = Math.min(WALL.x1, visR - 8);
  const wy0 = Math.max(WALL.y0, visT + 8);
  const wy1 = Math.min(WALL.y1, visB - 8);
  const ww = wx1 - wx0;
  const wh = wy1 - wy0;
  const narrow = ww < 700;

  const shelf = useMemo(() => {
    const lx0 = Math.max(LEDGE.x0, visL);
    const lx1 = Math.min(LEDGE.x1, visR);
    const fit = Math.max(1, Math.floor((lx1 - lx0) / PITCH));
    const anchor = SHELF.findIndex((r) => r.key === "cutB");
    let from = 0;
    if (fit < SHELF.length) from = Math.max(0, Math.min(SHELF.length - fit, anchor - Math.floor(fit / 2)));
    const items = SHELF.slice(from, from + fit).map((r, k) => ({ r, i: from + k }));
    const width = items.length * PITCH;
    const start = lx0 + (lx1 - lx0 - width) / 2;
    return { items, start };
  }, [visL, visR]);

  const current = pulled === null ? null : (SHELF[pulled] as RecordItem);
  const video = current ? VIDEOS[current.cut] : cutB;

  // ---------------------------------------------------------------- pulling a record
  const sleeveRef = useRef<HTMLButtonElement>(null);
  const spineRect = (i: number) => {
    const k = shelf.items.findIndex((x) => x.i === i);
    const x = shelf.start + Math.max(0, k) * PITCH + SPINE_W / 2;
    const h = spineH(i);
    return { cx: x - wx0, cy: LEDGE.foot - h / 2 - wy0, w: SPINE_W, h };
  };
  const sleeveBox = () => ({ cx: ww / 2 - 30, cy: 143 + 130 - (wy0 - WALL.y0) });
  // Latest geometry for the sleeve animations (read through a ref, so a resize never replays the unfold).
  const geo = useRef({ spineRect, sleeveBox });
  geo.current = { spineRect, sleeveBox };
  const stopVideo = useCallback(() => {
    const w = frame.current?.contentWindow;
    if (w) w.postMessage(JSON.stringify({ event: "command", func: "pauseVideo", args: "" }), "*");
    setProjecting(false);
    setPlaying(false);
  }, []);

  const pull = useCallback(
    (i: number) => {
      stopVideo();
      setLanded(false);
      setPulled(i);
      const f = FEATURED.findIndex((r) => r.key === SHELF[i]?.key);
      if (f >= 0) setFocus(f);
    },
    [stopVideo],
  );
  const putBack = useCallback(() => {
    stopVideo();
    setLanded(false);
    const el = sleeveRef.current;
    if (el && allowed && pulled !== null) {
      const sp = geo.current.spineRect(pulled);
      const sb = geo.current.sleeveBox();
      el.animate(
        [
          { transform: "none", filter: "none" },
          {
            transform: `translate(${sp.cx - sb.cx}px, ${sp.cy - sb.cy}px) scale(${sp.w / 260}, ${sp.h / 260})`,
            filter: "brightness(.7)",
          },
        ],
        { duration: 520, delay: 220, easing: "cubic-bezier(.3, .7, .2, 1)", fill: "forwards" },
      ).onfinish = () => setPulled(null);
    } else setPulled(null);
  }, [allowed, pulled, stopVideo]);

  // Unfold from the spine (0.82 s), then the vinyl slides out.
  useEffect(() => {
    if (pulled === null) return;
    const el = sleeveRef.current;
    if (!el || !allowed) {
      setLanded(true);
      return;
    }
    const sp = geo.current.spineRect(pulled);
    const sb = geo.current.sleeveBox();
    const dx = sp.cx - sb.cx;
    const dy = sp.cy - sb.cy;
    const a = el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sp.w / 260}, ${sp.h / 260})`, filter: "brightness(.7)" },
        {
          offset: 0.5,
          transform: `translate(${dx * 0.42}px, ${dy * 0.42}px) scale(.25, .86)`,
          filter: "brightness(.85)",
        },
        { transform: "none", filter: "none" },
      ],
      { duration: 820, easing: "cubic-bezier(.3, .7, .2, 1)" },
    );
    a.onfinish = () => setLanded(true);
    return () => a.cancel();
  }, [pulled, allowed]);

  // ---------------------------------------------------------------- playback
  const url = current ? embedUrl(video, current.start) : null;
  const togglePlay = useCallback(() => {
    if (pulled === null) {
      const i = SHELF.findIndex((r) => r.key === FEATURED[focus]?.key);
      pull(i);
      window.setTimeout(() => setPlaying(true), allowed ? 900 : 0);
      return;
    }
    if (playing) stopVideo();
    else setPlaying(true);
  }, [pulled, playing, focus, pull, stopVideo, allowed]);
  // The needle drops (0.9 s), then the projection turns on.
  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => setProjecting(true), allowed ? 900 : 0);
    return () => window.clearTimeout(t);
  }, [playing, allowed]);

  const step = useCallback(
    (d: number) => {
      const order = shelf.items.map((x) => x.i);
      if (pulled === null) {
        setFocus((f) => Math.max(0, Math.min(FEATURED.length - 1, f + d)));
        return;
      }
      const k = order.indexOf(pulled);
      const n = order[Math.max(0, Math.min(order.length - 1, k + d))];
      if (n !== undefined && n !== pulled) pull(n);
    },
    [shelf, pulled, pull],
  );

  // Keyboard: arrows step, Space plays or pauses, Escape puts the record back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const onControl = !!t?.closest("button, a, input, textarea, select, [role='menu']");
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (t?.closest(".tp-header")) return;
        e.preventDefault();
        step(e.key === "ArrowLeft" ? -1 : 1);
      } else if (e.key === " " && !onControl) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "Escape" && pulled !== null) {
        putBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, togglePlay, putBack, pulled]);

  // ---------------------------------------------------------------- cover row: drag, wheel, click
  const drag = useRef<{ x: number; f: number; moved: boolean } | null>(null);
  const wheelAt = useRef(0);
  const onDown = (e: RPointerEvent) => {
    drag.current = { x: e.clientX, f: focus, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / s;
    if (Math.abs(dx) > 4) d.moved = true;
    const f = Math.max(0, Math.min(FEATURED.length - 1, d.f - Math.round(dx / 129)));
    if (f !== focus) setFocus(f);
  };
  const onUp = () => {
    window.setTimeout(() => {
      drag.current = null;
    }, 0);
  };
  // Wheel or trackpad over the cover row: one step per gesture, and the page does not scroll meanwhile.
  const row = useRef<HTMLDivElement>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(d) < 1) return;
      e.preventDefault();
      const t = performance.now();
      if (t - wheelAt.current < 350 || Math.abs(d) < 4) return;
      wheelAt.current = t;
      stepRef.current(d > 0 ? 1 : -1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const clickCover = (k: number) => {
    if (drag.current?.moved) return;
    if (k === focus) pull(SHELF.findIndex((r) => r.key === FEATURED[k]?.key));
    else setFocus(k);
  };

  // Cover row geometry: 120 px covers, 9 px gaps, the focused one 1.3x with 22 px extra margin, centred on the wall.
  const rowShift = ww / 2 - (focus * 129 + 22 + 60);
  const fr = FEATURED[focus] as RecordItem;
  const capYear = (r: RecordItem) =>
    r.whole ? `${c.cut(r.cut)} · ${mmss(VIDEOS[r.cut].duration)}` : `${c.cut(r.cut)} · ${mmss(r.start)}`;

  const time = now.toLocaleTimeString(c.locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  const date =
    lang === "ko"
      ? now.toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "long" })
      : `${now.toLocaleDateString("en-GB", { weekday: "long" })} ${now.getDate()} ${now.toLocaleDateString("en-GB", { month: "long" })}`;

  const meta = current
    ? current.whole
      ? current.cut === "B"
        ? c.metaB
        : c.metaA
      : c.metaCh(current.cut, mmss(current.start))
    : "";
  const chap = current ? chapterAt(current) : undefined;
  const out = pulled !== null;
  const tr = (ms: number) => (allowed ? `${ms}ms` : "0ms");

  // Projection box: the visible wall, under its header, above the title block, letterboxed 16:9.
  // Title block, player card and hint sit just above the tallest spine (y 558 on the canvas), not at the wall's foot.
  const above = Math.max(0, wy1 - 548);
  const pTop = 64;
  const pBottom = above + (narrow ? 70 : 96);
  const pw = Math.min(ww - 40, ((wh - pTop - pBottom) * 16) / 9);
  const ph = (pw * 9) / 16;

  return (
    <div ref={spacer} className="rw-spacer" style={{ height: place.spacer }}>
      <div
        ref={stage}
        className="rw"
        data-narrow={narrow || undefined}
        data-out={out || undefined}
        data-playing={playing || undefined}
        data-motion={allowed ? "on" : "off"}
        style={{ top: place.top, left: place.left, width: box.w, height: box.h, "--rw-ease": EASE } as CSSProperties}
      >
        <h1 className="sr-only">{lang === "ko" ? "데모 영상" : "Demo Video"}</h1>
        <section className="rw-list" aria-label={c.listTitle}>
          <ul>
            {[cutB, cutA].map((v) => {
              const w = watchUrl(v);
              return (
                <li key={v.cut}>
                  {w ? (
                    <a href={w} target="_blank" rel="noopener noreferrer">
                      {v.title[lang]} ({mmss(v.duration)})
                    </a>
                  ) : (
                    <span>
                      {v.title[lang]} ({mmss(v.duration)}): {c.soon}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <div className="rw-canvas" style={{ transform: `translate(${ox}px, ${oy}px) scale(${s})` }}>
          <img
            className="rw-photo"
            src={`${BASE}media/videos/room-2400.webp`}
            srcSet={`${BASE}media/videos/room-1200.webp 1200w, ${BASE}media/videos/room-2400.webp 2400w`}
            sizes={`${Math.round(CW * s)}px`}
            width={CW}
            height={CH}
            alt=""
            draggable={false}
          />

          <div className="rw-wall" style={{ left: wx0, top: wy0, width: ww, height: wh }}>
            <div className="rw-head">
              <div className="rw-user">
                <span className="rw-avatar">
                  <img src={`${BASE}brand/travelpass-mark.svg`} alt="" />
                </span>
                <span>
                  <span className="rw-name">{c.name}</span>
                  <a className="rw-logout" href={href("/judge")}>
                    {c.back}
                  </a>
                </span>
              </div>
              <div className="rw-right">
                {!narrow && (
                  <div className="rw-weather">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="12" cy="12" r="9.5" />
                      <path d="M10 8.5v7l5.5-3.5z" />
                    </svg>
                    <span>
                      <b>{c.videos}</b>
                      <small>{c.videosSub}</small>
                    </span>
                  </div>
                )}
                <div className="rw-clock">
                  <b>{time}</b>
                  <small>{date}</small>
                </div>
                {!narrow && (
                  <a className="rw-bell" href={REPO_URL} target="_blank" rel="noopener noreferrer">
                    <span className="sr-only">{c.github}</span>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M 12 2.6 a 9.4 9.4 0 0 0 -3 18.3 c .5 .1 .6 -.2 .6 -.5 v -1.7 c -2.6 .6 -3.2 -1.1 -3.2 -1.1 -.4 -1.1 -1 -1.4 -1 -1.4 -.9 -.6 0 -.6 0 -.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1 2.9 .8 .1 -.6 .3 -1 .6 -1.3 -2.1 -.2 -4.3 -1 -4.3 -4.6 0 -1 .4 -1.9 1 -2.5 -.1 -.3 -.4 -1.2 .1 -2.5 0 0 .8 -.3 2.6 1 a 8.9 8.9 0 0 1 4.7 0 c 1.8 -1.3 2.6 -1 2.6 -1 .5 1.3 .2 2.2 .1 2.5 .6 .6 1 1.5 1 2.5 0 3.6 -2.2 4.4 -4.3 4.6 .3 .3 .6 .9 .6 1.8 v 2.6 c 0 .3 .2 .6 .7 .5 A 9.4 9.4 0 0 0 12 2.6 z" />
                    </svg>
                  </a>
                )}
              </div>
            </div>

            <fieldset className="rw-toggle">
              <legend className="sr-only">
                {c.browse} / {c.watch}
              </legend>
              <button type="button" aria-pressed={!out} onClick={() => out && putBack()}>
                {c.browse}
              </button>
              <button
                type="button"
                aria-pressed={out}
                onClick={() => !out && pull(SHELF.findIndex((r) => r.key === FEATURED[focus]?.key))}
              >
                {c.watch}
              </button>
            </fieldset>

            {/* Cover row */}
            <div
              ref={row}
              className="rw-row"
              style={{ top: 158 - (wy0 - WALL.y0) }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              <div className="rw-track" style={{ transform: `translateX(${rowShift}px)`, transitionDuration: tr(700) }}>
                {FEATURED.map((r, k) => (
                  <button
                    key={r.key}
                    type="button"
                    className="rw-cover"
                    data-focus={k === focus || undefined}
                    style={{ transitionDuration: tr(600) }}
                    aria-label={`${r.title[lang]}, ${capYear(r)}`}
                    tabIndex={out ? -1 : 0}
                    onClick={() => clickCover(k)}
                  >
                    <Art r={r} lang={lang} />
                  </button>
                ))}
              </div>
              <p className="rw-caption" aria-hidden="true">
                <b>TravelPass</b>
                <span>{fr.title[lang]}</span>
                <span className="rw-soft">{capYear(fr)}</span>
              </p>
            </div>

            {/* Pulled record */}
            {current && (
              <div className="rw-deck" style={{ left: ww / 2 - 30 - 130, top: 143 - (wy0 - WALL.y0) }}>
                <button
                  type="button"
                  className="rw-disc"
                  data-out={landed || undefined}
                  data-spin={playing || undefined}
                  style={{ "--rw-label": shade(current.color, -0.25), transitionDuration: tr(800) } as CSSProperties}
                  aria-label={playing ? c.pause : c.play}
                  onClick={togglePlay}
                >
                  <span className="rw-disc-face" />
                </button>
                <span
                  className="rw-arm"
                  data-show={landed || undefined}
                  data-down={playing || undefined}
                  aria-hidden="true"
                >
                  <span className="rw-arm-pivot" />
                  <span className="rw-arm-rod" style={{ transitionDuration: tr(900) }}>
                    <span className="rw-arm-head" />
                  </span>
                </span>
                <button ref={sleeveRef} type="button" className="rw-sleeve" aria-label={c.putBack} onClick={putBack}>
                  <Art r={current} lang={lang} />
                </button>
              </div>
            )}

            {/* Projection */}
            {projecting && current && (
              <div
                className="rw-proj"
                style={{ left: (ww - pw) / 2, top: pTop + (wh - pTop - pBottom - ph) / 2, width: pw, height: ph }}
              >
                {url ? (
                  <iframe
                    ref={frame}
                    src={url}
                    title={`${video.title[lang]} · TravelPass`}
                    allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                ) : (
                  <p className="rw-soon" role="status">
                    {c.soon}
                  </p>
                )}
              </div>
            )}

            {current && (
              <div className="rw-title" data-show={landed || undefined} style={{ bottom: above }}>
                <p className="rw-artist">TRAVELPASS · CUT {current.cut}</p>
                <p className="rw-big">{current.whole ? video.title[lang] : current.title[lang]}</p>
                <p className="rw-meta">{meta}</p>
              </div>
            )}

            {current && (
              <div className="rw-player" data-show={landed || undefined} style={{ bottom: above }}>
                {!narrow && (
                  <div className="rw-pl-top">
                    <span className="rw-thumb">
                      <Art r={current} lang={lang} />
                    </span>
                    <span className="rw-pl-text">
                      <b>{video.title[lang]} · TravelPass</b>
                      <span>
                        {mmss(current.whole ? 0 : current.start)} {chap?.title[lang]}
                      </span>
                    </span>
                    <span className="rw-eq" data-on={playing || undefined} aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                )}
                <div className="rw-pl-btns">
                  <button type="button" aria-label={c.prev} onClick={() => step(-1)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M6 5h2v14H6zM20 5v14L9 12z" />
                    </svg>
                  </button>
                  <button type="button" className="rw-pp" aria-label={playing ? c.pause : c.play} onClick={togglePlay}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      {playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5v14l11-7z" />}
                    </svg>
                  </button>
                  <button type="button" aria-label={c.next} onClick={() => step(1)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M16 5h2v14h-2zM4 5v14l11-7z" />
                    </svg>
                  </button>
                </div>
                {(() => {
                  const w = watchUrl(video, current.whole ? 0 : current.start);
                  return w ? (
                    <a className="rw-open" href={w} target="_blank" rel="noopener noreferrer">
                      {c.open}
                    </a>
                  ) : (
                    <span className="rw-open rw-soft">{c.soon}</span>
                  );
                })()}
              </div>
            )}

            <div className="rw-hint" data-hide={out || undefined} style={{ bottom: above + 4 }}>
              <p>{c.hint}</p>
              <p className="rw-honest">{c.honesty}</p>
            </div>
          </div>

          {/* Shelf: a pointer shortcut. At an 18.3 px pitch a spine cannot be a 24 px target, so the group is hidden from
            assistive tech and out of the tab order; Watch, previous / next and the arrow keys reach every chapter. */}
          <div aria-hidden="true">
            <div className="rw-shadow" style={{ left: shelf.start - 6, width: shelf.items.length * PITCH + 12 }} />
            {shelf.items.map(({ r, i }, k) => {
              const h = spineH(i);
              const t = mmss(r.whole ? VIDEOS[r.cut].duration : r.start);
              const lab = r.whole ? `${r.title[lang]}, ${c.cut(r.cut)} · ${t}` : c.spineLabel(r.title[lang], r.cut, t);
              return (
                <button
                  key={r.key}
                  type="button"
                  className="rw-spine"
                  data-pulled={pulled === i || undefined}
                  style={
                    {
                      left: shelf.start + k * PITCH,
                      top: LEDGE.foot - h,
                      height: h,
                      background: r.color,
                      color: ink(r.color),
                      "--rw-lean": `${spineLean(i)}deg`,
                    } as CSSProperties
                  }
                  aria-label={lab}
                  tabIndex={-1}
                  onClick={() => (pulled === i ? putBack() : pull(i))}
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover((v) => (v === i ? null : v))}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover((v) => (v === i ? null : v))}
                >
                  <span className="rw-spine-text">
                    <b>{r.title[lang]}</b>
                    <small>
                      {c.cut(r.cut)} · {t}
                    </small>
                  </span>
                  <span className="rw-spine-dot" />
                </button>
              );
            })}
            {hover !== null &&
              (() => {
                const k = shelf.items.findIndex((x) => x.i === hover);
                const r = SHELF[hover] as RecordItem;
                if (k < 0) return null;
                return (
                  <div
                    className="rw-tip"
                    style={{ left: shelf.start + k * PITCH + SPINE_W / 2, top: LEDGE.foot - spineH(hover) - 22 }}
                    aria-hidden="true"
                  >
                    <b>{r.title[lang]}</b>
                    <span>
                      {r.whole ? `${c.cut(r.cut)} · ${mmss(VIDEOS[r.cut].duration)}` : c.starts(r.cut, mmss(r.start))}
                    </span>
                  </div>
                );
              })()}
          </div>
        </div>
      </div>
    </div>
  );
}
