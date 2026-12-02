import { isPageMoving, motionAllowedNow } from "./scene/motion";

/**
 * The theme switch animation (polish plan, item 6).
 *  - With the View Transitions API a circle grows from the toggle button and reveals the new theme (about 550 ms, eased). The
 *    root is captured before and after; only a clip-path moves.
 *  - Without the API, or while a page transition is running, the colours cross-fade for 250 ms: a temporary class on <html>
 *    turns on transitions for a fixed list of colour properties (see scene.css) and is removed afterwards.
 *  - Reduced motion, `?motion=off` and a hidden tab switch at once.
 * `update` must change the theme synchronously (the provider flushes its state inside it). Scenes read tokens, so none is
 * rebuilt: the same canvases and videos stay in place.
 *
 * Input: while a view transition runs, Chrome answers <html> to every hit test, and a click on a link is lost (measured, see
 * shell/stage.ts, which is why page transitions do not use one). The reveal is short, but it must not eat a click: the first
 * press ends it at once, and the click that follows, which the browser aims at <html>, is handed to the element under it.
 */
export const REVEAL_MS = 550;
export const FADE_MS = 250;
const FAILSAFE_MS = 1200;
/** A click this soon after a press that ended a reveal is passed on (a slow click is a person, a fast one is a test or a tap). */
const HANDOFF_MS = 1500;
const INTERACTIVE = "a[href], button, summary, label, input, select, textarea, [role='button'], [role='link']";

let fadeTimer = 0;
/** Ends the reveal that is still running (and removes every trace of it); null when none is. */
let endReveal: (() => void) | null = null;
let pressedAt = Number.NEGATIVE_INFINITY;
let handoffHooked = false;

const mark = (name: string, mode: string) => performance.mark(name, { detail: { mode } });

/** A press while the reveal is up ends it; the click that follows (aimed at <html> by the browser) goes to the real element. */
const onPress = (e: PointerEvent) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  pressedAt = performance.now();
  endReveal?.();
};
const onClick = (e: MouseEvent) => {
  if (performance.now() - pressedAt > HANDOFF_MS || e.target !== document.documentElement) return;
  pressedAt = Number.NEGATIVE_INFINITY;
  e.preventDefault();
  e.stopImmediatePropagation();
  const { clientX: x, clientY: y } = e;
  // The transition layers leave on the next frame: ask what is under the pointer then.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => document.elementFromPoint(x, y)?.closest<HTMLElement>(INTERACTIVE)?.click()),
  );
};

export function switchTheme(from: Element | null, update: () => void) {
  const root = document.documentElement;
  // A switch still animating ends now: the new one takes over (its end state is already in the page).
  endReveal?.();
  window.clearTimeout(fadeTimer);
  root.classList.remove("tp-theme-fade");

  if (!motionAllowedNow() || document.hidden) {
    mark("tp-theme-start", "instant");
    update();
    mark("tp-theme-end", "instant");
    return;
  }

  if (!("startViewTransition" in document) || isPageMoving()) {
    // A temporary class (not a permanent rule): transitions on colours only, switched on before the colours change.
    root.classList.add("tp-theme-fade");
    void root.offsetWidth;
    mark("tp-theme-start", "fade");
    update();
    fadeTimer = window.setTimeout(() => {
      root.classList.remove("tp-theme-fade");
      mark("tp-theme-end", "fade");
    }, FADE_MS + 60);
    return;
  }

  // The circle grows from the middle of the button to the farthest corner.
  const box = from?.getBoundingClientRect();
  const x = box ? box.left + box.width / 2 : window.innerWidth - 24;
  const y = box ? box.top + box.height / 2 : 24;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  root.style.setProperty("--tp-rx", `${Math.round(x)}px`);
  root.style.setProperty("--tp-ry", `${Math.round(y)}px`);
  root.style.setProperty("--tp-rr", `${Math.ceil(radius)}px`);
  root.dataset.themeVt = "";
  mark("tp-theme-start", "vt");

  const vt = document.startViewTransition(update);
  // A skipped transition rejects these with an AbortError: expected, never an error.
  vt.ready.then(
    () => mark("tp-theme-ready", "vt"),
    () => undefined,
  );
  vt.updateCallbackDone.catch(() => undefined);
  let timer = 0;
  const done = () => {
    // Only the reveal that is current may clean up: a late `finished` of an older one must not touch a newer one's attribute.
    if (endReveal !== done) return;
    endReveal = null;
    window.clearTimeout(timer);
    window.removeEventListener("pointerdown", onPress, true);
    vt.skipTransition();
    root.removeAttribute("data-theme-vt");
    for (const v of ["--tp-rx", "--tp-ry", "--tp-rr"]) root.style.removeProperty(v);
    mark("tp-theme-end", "vt");
  };
  endReveal = done;
  window.addEventListener("pointerdown", onPress, true);
  // Hooked once and kept: the click arrives after the press that ended the reveal, when the press listener is already gone.
  if (!handoffHooked) {
    handoffHooked = true;
    window.addEventListener("click", onClick, true);
  }
  timer = window.setTimeout(done, FAILSAFE_MS);
  void vt.finished.then(done, done);
}
