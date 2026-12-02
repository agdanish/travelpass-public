import { type RefObject, useEffect } from "react";

type Options = {
  /** Motion is allowed and the scene is on screen. */
  active: boolean;
  /** How much of the clip the full window width is worth (the templates use 0.8). */
  sensitivity?: number;
  /** Where the clip rests before any movement, in seconds (also the poster frame). */
  start?: number;
  /** Receives touch and pen drags (a horizontal swipe scrubs too). Mouse moves are read from the window, as in the templates. */
  surface?: RefObject<HTMLElement | null>;
};

/**
 * Horizontal pointer movement scrubs a video back and forth. The time offset per move is
 * `delta / window width * sensitivity * duration`, clamped to the clip. Seeks wait for `seeked`, so a fast movement never
 * floods the decoder. The video never plays by itself, so there is nothing to pause when the tab is hidden; the listeners
 * only exist while the scene is active (on screen, motion allowed).
 */
export function useScrub(
  ref: RefObject<HTMLVideoElement | null>,
  { active, sensitivity = 0.8, start = 0, surface }: Options,
) {
  useEffect(() => {
    const v = ref.current;
    if (!v || !active) return;
    let target = start;
    let prevX: number | null = null;
    let seeking = false;

    const seek = () => {
      if (seeking || !(v.duration > 0)) return;
      if (Math.abs(v.currentTime - target) < 1 / 48) return;
      seeking = true;
      v.currentTime = target;
    };
    const onSeeked = () => {
      seeking = false;
      seek();
    };
    const onMeta = () => {
      target = Math.min(Math.max(target, 0), v.duration);
      seek();
    };
    const move = (x: number) => {
      if (prevX !== null && v.duration > 0) {
        const delta = ((x - prevX) / window.innerWidth) * sensitivity * v.duration;
        target = Math.min(v.duration, Math.max(0, target + delta));
        seek();
      }
      prevX = x;
    };
    const onMouse = (e: PointerEvent) => {
      if (e.pointerType === "mouse") move(e.clientX);
    };
    const onDrag = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") move(e.clientX);
    };
    const release = () => {
      prevX = null;
    };

    v.pause();
    v.preload = "auto";
    if (v.readyState === 0) v.load();
    v.addEventListener("seeked", onSeeked);
    v.addEventListener("loadedmetadata", onMeta);
    window.addEventListener("pointermove", onMouse, { passive: true });
    const el = surface?.current;
    el?.addEventListener("pointermove", onDrag, { passive: true });
    el?.addEventListener("pointerup", release);
    el?.addEventListener("pointercancel", release);
    if (v.readyState >= 1) onMeta();
    return () => {
      v.removeEventListener("seeked", onSeeked);
      v.removeEventListener("loadedmetadata", onMeta);
      window.removeEventListener("pointermove", onMouse);
      el?.removeEventListener("pointermove", onDrag);
      el?.removeEventListener("pointerup", release);
      el?.removeEventListener("pointercancel", release);
    };
  }, [ref, active, sensitivity, start, surface]);
}
