import { type RefObject, useEffect, useRef } from "react";
import { useReleaseVideo } from "./media";
import { useMotion, useSceneActive } from "./motion";

/** The first touch of the page: what a browser that blocked autoplay accepts as permission to start. */
const FIRST_TOUCH = ["pointerdown", "touchstart", "keydown"] as const;

/**
 * Self-hosted looping video plate: `muted loop playsinline preload="none"` with a poster for the first paint. It plays only
 * while motion is allowed, the tab is visible and the plate is on screen. With reduced motion (or `?motion=off`) the
 * poster stays and nothing is downloaded. `follow` makes it a slave of another plate: it copies that plate's clock.
 * `hold` keeps it paused even while it is on screen (a page with two plates lets only the leading one play). If the browser
 * refuses to autoplay, the video is started once on the first touch, press or key.
 */
export function SceneVideo({
  src,
  poster,
  className = "",
  videoRef,
  follow,
  hold = false,
}: {
  src: string;
  poster: string;
  className?: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
  follow?: RefObject<HTMLVideoElement | null>;
  hold?: boolean;
}) {
  const own = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? own;
  useReleaseVideo(ref);
  const { allowed } = useMotion();
  const active = useSceneActive(ref) && !hold;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!active) {
      v.pause();
      return;
    }
    let live = true;
    const retry = () => void v.play().catch(() => undefined);
    const stop = () => {
      live = false;
      for (const name of FIRST_TOUCH) document.removeEventListener(name, retry);
    };
    v.play().catch((e: unknown) => {
      // Only a refusal to autoplay deserves a retry on the first touch. Our own pause() (page left, scene scrolled away)
      // rejects a pending play() with AbortError, after this effect has already been cleaned up: registering then would
      // leave listeners behind that hold the video and its whole page, and later restart a video nobody can see.
      if (!live || (e instanceof DOMException && e.name === "AbortError")) return;
      for (const name of FIRST_TOUCH) document.addEventListener(name, retry, { once: true, passive: true });
    });
    return stop;
  }, [active, ref]);

  useEffect(() => {
    const master = follow?.current;
    const v = ref.current;
    if (!master || !v || !active) return;
    const onTime = () => {
      if (Math.abs(v.currentTime - master.currentTime) > 0.12) v.currentTime = master.currentTime;
    };
    master.addEventListener("timeupdate", onTime);
    return () => master.removeEventListener("timeupdate", onTime);
  }, [active, follow, ref]);

  return (
    <video
      ref={ref}
      className={className}
      muted
      loop
      playsInline
      preload="none"
      poster={poster}
      src={allowed ? src : undefined}
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}
