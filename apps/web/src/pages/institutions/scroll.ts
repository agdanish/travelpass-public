import { clamp, panelAt, SHOWN_AT, shownPanel } from "./cues";

type Options = {
  /** The tall track (the scene). */
  host: HTMLElement;
  /** The sticky stage inside it. */
  stage: HTMLElement;
  video: HTMLVideoElement | null;
  panels: HTMLElement[];
  dots: HTMLElement[];
};

export type ScrollScene = {
  /** Listens to the page scroll while on, so a scene that is off screen or in a hidden tab costs nothing. */
  setActive(on: boolean): void;
  /** Scrolls the page until panel `i` is fully shown. */
  show(i: number, smooth: boolean): void;
  destroy(): void;
};

/**
 * Scroll drives the scene; nothing moves the scroll. The page position inside the track is `progress` (0..1): it sets the
 * time the clip shows (eased toward its target, so a fast scroll scrubs smoothly) and the opacity of the three panels. The
 * clip is encoded with a key frame every 6 frames, so a seek is cheap, and it never plays. Written to the DOM directly,
 * with one requestAnimationFrame loop that stops as soon as the clip has caught up.
 */
export function createScrollScene({ host, stage, video, panels, dots }: Options): ScrollScene {
  let range = 1;
  let progress = 0;
  let seekTo = 0;
  let seekAt = 0;
  let assigned = -1;
  let duration = 0;
  let ready = false;
  let raf = 0;
  let last = 0;
  let active = false;
  // destroy() is final: a late setActive from a stale effect must not re-add the scroll listener
  let dead = false;
  let shown = -1;

  const measure = () => {
    range = Math.max(1, host.offsetHeight - stage.offsetHeight);
  };
  const read = () => {
    progress = clamp(-host.getBoundingClientRect().top / range, 0, 1);
    if (duration) seekTo = progress * duration;
  };
  const paint = () => {
    panels.forEach((el, i) => {
      const { o, y } = panelAt(progress, i);
      el.style.opacity = o.toFixed(3);
      el.style.transform = `translate3d(0,${y.toFixed(2)}px,0)`;
      el.toggleAttribute("data-live", o > 0.6);
    });
    const s = shownPanel(progress);
    if (s !== shown) {
      shown = s;
      dots.forEach((d, i) => {
        d.toggleAttribute("data-on", i === s);
      });
    }
  };
  // The clip runs at 24 frames a second: a target closer than a 96th of a second is the same frame.
  const apply = () => {
    if (!video || !ready || video.readyState < 2 || video.seeking) return;
    if (Math.abs(seekAt - assigned) < 1 / 96) return;
    assigned = seekAt;
    try {
      video.currentTime = seekAt;
    } catch {
      /* not seekable yet: the next event tries again */
    }
  };
  const behind = () => Boolean(video && ready && duration && Math.abs(seekTo - seekAt) >= 0.0008);

  function frame(now: number) {
    raf = 0;
    if (dead) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    if (behind()) {
      seekAt += (seekTo - seekAt) * (1 - Math.exp(-7.5 * dt));
      if (Math.abs(seekTo - seekAt) < 0.0008) seekAt = seekTo;
      apply();
    }
    paint();
    if (active && behind()) raf = requestAnimationFrame(frame);
  }
  const schedule = () => {
    if (!dead && active && !raf) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  };
  const onScroll = () => {
    read();
    schedule();
  };

  const onMeta = () => {
    if (!video) return;
    duration = video.duration || 0;
    video.pause();
    measure();
    read();
    seekAt = seekTo;
  };
  const onReady = () => {
    if (!video) return;
    ready = true;
    read();
    apply();
    schedule();
  };
  const onSeeked = () => {
    apply();
    schedule();
  };
  if (video) {
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("seeked", onSeeked);
    if (video.readyState >= 1) onMeta();
    if (video.readyState >= 2) onReady();
  }
  const ro =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          measure();
          read();
          schedule();
        });
  ro?.observe(host);
  ro?.observe(stage);

  measure();
  read();
  paint();

  return {
    setActive(on) {
      if (dead || on === active) return;
      active = on;
      if (on) {
        window.addEventListener("scroll", onScroll, { passive: true });
        measure();
        read();
        schedule();
      } else {
        window.removeEventListener("scroll", onScroll);
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    show(i, smooth) {
      measure();
      const top = host.getBoundingClientRect().top + window.scrollY + (SHOWN_AT[i] ?? 0) * range;
      window.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    },
    destroy() {
      dead = true;
      active = false;
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      ro?.disconnect();
      if (video) {
        video.removeEventListener("loadedmetadata", onMeta);
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("seeked", onSeeked);
      }
      for (const el of panels) {
        el.style.opacity = "";
        el.style.transform = "";
        el.removeAttribute("data-live");
      }
      for (const d of dots) d.removeAttribute("data-on");
    },
  };
}
