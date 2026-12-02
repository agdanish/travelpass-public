import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Match, prefetchRoute, type RouteDef, routeForHash } from "../router";
import { isPageMoving, MOTION_OFF, setPageMoving } from "../scene/motion";

/**
 * The page transition (polish plan, item 5): a "boarding-pass scan" of about 450 ms. The outgoing page fades, blurs a little
 * and moves 8 px while a thin violet-to-teal line sweeps across; behind the line the incoming page is revealed, and its
 * headline lines come in 60 ms apart. It runs on the live page from CSS classes (`data-nav`, `data-scan`, see scene.css) in
 * every browser, and not as a View Transition: while one runs, Chrome sends every pointer event to <html> (measured:
 * `elementFromPoint` answers <html> and a real click on a link is lost), which would block input for the length of the
 * animation. On the live page the old page stays clickable until it is swapped and the new one is clickable at once.
 * Only transform, opacity, clip-path and a 2 px blur on a composited layer change; nothing re-lays out.
 *
 * Rules it keeps:
 *  - The page chunk is awaited first (it is usually prefetched), with the old page still showing; a slim progress bar appears
 *    only after 120 ms. The screen is never blank.
 *  - The old page is unmounted in one commit and the new one mounted in the next, so its scene (WebGL, video, loops) is gone
 *    before the next one starts.
 *  - It never blocks input (the scan layer ignores pointers), the latest navigation wins, and a 1.2 s failsafe completes the
 *    swap if it has not happened and clears every trace of the transition.
 *  - Reduced motion: an instant swap with at most a 100 ms fade. `?motion=off`: an instant swap.
 */
export const TRANSITION_MS = 450;
/** The old page fades out for this long, then the new one is swapped in and revealed for the rest. */
const OUT_MS = 160;
const FAILSAFE_MS = 1200;
const PROGRESS_AFTER_MS = 120;

const sameRoute = (a: Match, b: Match) => a.def === b.def && a.path === b.path;

type Motion = { allowed: boolean; reduced: boolean };

export function useStagedRoute(target: Match, motion: Motion) {
  const [shown, setShown] = useState(target);
  const [blank, setBlank] = useState(false);
  const [loading, setLoading] = useState(false);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const run = useRef(0);
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => {
    const current = shownRef.current;
    if (sameRoute(current, target)) {
      // The same page (a fragment, a query, or an alias being rewritten): nothing to stage.
      if (current !== target) setShown(target);
      return;
    }
    const token = ++run.current;
    cancel.current?.();
    const live = () => token === run.current;

    // The swap happens once: normally after the old page has faded out, at the latest when the failsafe fires.
    let committed = false;
    const commit = () => {
      // A transition that was overtaken by a newer navigation must not put its page back.
      if (committed || !live()) return;
      committed = true;
      // Two commits: the old page unmounts first (its cleanups run), then the new page mounts.
      flushSync(() => setBlank(true));
      flushSync(() => {
        setShown(target);
        setBlank(false);
      });
      if (!target.fragment) window.scrollTo(0, 0);
      revealHeadline();
    };

    void (async () => {
      // 1. The chunk, with the old page still showing. A slim progress bar only if it takes a while.
      if (!target.def.handle.ready()) {
        const timer = window.setTimeout(() => live() && setLoading(true), PROGRESS_AFTER_MS);
        try {
          await target.def.handle.start();
        } catch {
          /* the route boundary shows the error once the page renders */
        }
        window.clearTimeout(timer);
        if (!live()) return;
        setLoading(false);
      }

      // 2. The swap.
      const root = document.documentElement;
      const { allowed, reduced } = motionRef.current;
      const mode = !allowed || document.hidden ? "instant" : "css";
      performance.mark("tp-swap-start", { detail: { path: target.path, mode } });
      setPageMoving(true);
      const timers: number[] = [];
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        for (const t of timers) window.clearTimeout(t);
        // If the animation timers never fired (a stalled tab), the navigation still completes: the failsafe swaps the page.
        commit();
        root.removeAttribute("data-nav");
        root.removeAttribute("data-scan");
        if (live()) {
          setPageMoving(false);
          cancel.current = null;
        }
        performance.mark("tp-swap-end", { detail: { path: target.path, mode } });
      };
      cancel.current = finish;
      timers.push(window.setTimeout(finish, FAILSAFE_MS));
      // The new page is in place and the scan is about to run (the tests measure stutter from here on).
      const ready = () => performance.mark("tp-swap-ready", { detail: { path: target.path, mode } });

      if (mode === "instant") {
        commit();
        ready();
        if (reduced && !MOTION_OFF) {
          root.dataset.nav = "fade";
          timers.push(window.setTimeout(finish, 100));
        } else finish();
        return;
      }
      // The old page fades out under the scan line, then the new one is revealed behind it (all on the live page).
      root.dataset.nav = "out";
      root.dataset.scan = "on";
      await new Promise<void>((done) => timers.push(window.setTimeout(done, OUT_MS)));
      if (finished) return;
      root.dataset.nav = "in";
      commit();
      ready();
      timers.push(window.setTimeout(finish, TRANSITION_MS - OUT_MS));
    })().catch((error: unknown) => {
      // A swap that fails must not leave the transition on screen (and must not be silent).
      console.error(error);
      if (live()) cancel.current?.();
    });
  }, [target]);

  // Going away mid-transition leaves nothing behind.
  useEffect(
    () => () => {
      run.current++;
      cancel.current?.();
      setPageMoving(false);
    },
    [],
  );

  // For the same page (a fragment or a query changing) the live route is shown at once, as before; the state catches up in the effect.
  return { shown: sameRoute(shown, target) ? target : shown, blank, loading };
}

/** The new page's headline comes in line by line, 60 ms apart (a headline with its own entrance is left alone). */
function revealHeadline() {
  const h1 = document.querySelector("#main h1");
  if (!h1) return;
  // Lines are the headline's child elements, unless the headline also has loose text (then it comes in as one).
  const loose = [...h1.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
  const lines = h1.children.length && !loose ? [...h1.children] : [h1];
  lines.forEach((el, i) => {
    const style = getComputedStyle(el);
    if (style.animationName !== "none") return;
    (el as HTMLElement).style.setProperty("--tp-line", String(i));
    el.classList.add(style.display === "inline" ? "tp-line-fade" : "tp-line-in");
    window.setTimeout(() => el.classList.remove("tp-line-in", "tp-line-fade"), 1000 + i * 60);
  });
}

/**
 * Prefetching, so a navigation rarely meets a spinner: a link's page chunk starts loading on hover, keyboard focus and touch,
 * and, a little after the app is up, the other pages load one at a time while the browser is idle (never during a
 * transition, never in a hidden tab, never on a data-saver or slow connection, never under `?motion=off`).
 */
export function usePrefetch(order: RouteDef[]) {
  useEffect(() => {
    const on = (e: Event) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="#/"]');
      const def = a ? routeForHash(a.getAttribute("href") ?? "") : null;
      if (def) prefetchRoute(def);
    };
    document.addEventListener("pointerover", on, { passive: true });
    document.addEventListener("focusin", on);
    document.addEventListener("touchstart", on, { passive: true });
    return () => {
      document.removeEventListener("pointerover", on);
      document.removeEventListener("focusin", on);
      document.removeEventListener("touchstart", on);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the order is fixed for the life of the app
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (MOTION_OFF || conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? "")) return;
    const queue = order.filter((d, i) => order.indexOf(d) === i);
    let stopped = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));
    const step = () => {
      if (stopped) return;
      if (document.hidden || isPageMoving()) return later(step, 1500);
      const def = queue.shift();
      if (!def) return;
      if (def.handle.ready()) return later(step, 0);
      def.handle.start().then(
        () => later(step, 800),
        () => later(step, 800),
      );
    };
    later(step, 2500);
    return () => {
      stopped = true;
      for (const t of timers) window.clearTimeout(t);
    };
  }, []);
}
