import { type RefObject, useEffect } from "react";

/** URL of a self-hosted scene asset (`apps/web/public/media/<slug>/<file>`), correct under any `--base` (static site: "./"). */
export const mediaUrl = (slug: string, file: string) => `${import.meta.env.BASE_URL}media/${slug}/${file}`;

/**
 * Ends a scene video's network and decoder work when the scene goes away. A removed `<video>` whose fetch is still in
 * flight stays alive: it keeps downloading, holds one of the six HTTP/1.1 connections the browser allows per host, and pins
 * the whole detached page it sits in (measured: about 500 DOM nodes per abandoned visit). Emptying it (pause, no `src`,
 * `load()`) aborts all of that. It acts only on a really detached element: React StrictMode's development remount runs
 * the same cleanup on a live one, which must keep its source.
 */
export function useReleaseVideo(ref: RefObject<HTMLVideoElement | null>): void {
  useEffect(() => {
    const v = ref.current;
    return () => {
      if (!v || v.isConnected) return;
      v.pause();
      v.removeAttribute("src");
      v.load();
    };
  }, [ref]);
}
