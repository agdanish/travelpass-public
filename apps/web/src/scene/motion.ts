import { type RefObject, useEffect, useState } from "react";

/**
 * Motion policy for every scene (docs/design/motion-licence.md, brief section 4):
 *  - `prefers-reduced-motion: reduce` -> static poster, no entrance, no loop;
 *  - `?motion=off` in the page URL (tests, screenshots, the demo video) -> the same static result;
 *  - a hidden tab pauses everything; only a scene that is on screen runs.
 * `?motion=on` clears the switch again for the rest of the session.
 */
const KEY = "travelpass.motion";

function readOff(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get("motion");
    if (q === "off") sessionStorage.setItem(KEY, "off");
    else if (q === "on") sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === "off";
  } catch {
    return new URLSearchParams(window.location.search).get("motion") === "off";
  }
}

/** True when the URL (or this session) asked for no motion. Evaluated once; also mirrored on <html data-motion>. */
export const MOTION_OFF = typeof window !== "undefined" && readOff();
if (typeof document !== "undefined" && MOTION_OFF) document.documentElement.dataset.motion = "off";

const reducedQuery = () =>
  typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => reducedQuery()?.matches ?? false);
  useEffect(() => {
    const mq = reducedQuery();
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** `allowed` is the single switch scenes obey; `off` and `reduced` say why it is false. */
export function useMotion(): { allowed: boolean; off: boolean; reduced: boolean } {
  const reduced = useReducedMotion();
  return { allowed: !MOTION_OFF && !reduced, off: MOTION_OFF, reduced };
}

/** The same switch for code that runs in an event handler and needs the answer now, not on the next render. */
export const motionAllowedNow = () => !MOTION_OFF && !reducedQuery()?.matches;

/** True while the media query matches (a scene lays itself out differently on a phone, a portrait screen, ...). */
export function useMedia(query: string): boolean {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return m;
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

/**
 * The page transition gate. The shell says when a transition starts and ends; a scene that is heavy to start (a WebGL context,
 * shaders, a large texture) waits for the end with `useAfterTransition`, so its start-up never lands inside the animation.
 */
let moving = false;
const movers = new Set<() => void>();

export function setPageMoving(on: boolean) {
  if (moving === on) return;
  moving = on;
  for (const fn of [...movers]) fn();
}
export const isPageMoving = () => moving;

/**
 * False while a page transition runs, then true for good (a latch: the scene must not be torn down when the next transition
 * starts). A scene that mounts with no transition running (the first load) gets true at once.
 */
export function useAfterTransition(): boolean {
  const [go, setGo] = useState(() => !moving);
  useEffect(() => {
    if (go) return;
    const check = () => {
      if (!moving) setGo(true);
    };
    movers.add(check);
    check();
    return () => {
      movers.delete(check);
    };
  }, [go]);
  return go;
}

/** True while the element intersects the viewport (with an optional margin). */
export function useInView(ref: RefObject<Element | null>, rootMargin = "0px"): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setInView(entries.some((e) => e.isIntersecting)), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin]);
  return inView;
}

/** A scene that can run: motion allowed, the tab visible and the scene on screen. */
export function useSceneActive(ref: RefObject<Element | null>): boolean {
  const { allowed } = useMotion();
  const visible = usePageVisible();
  const inView = useInView(ref, "80px");
  return allowed && visible && inView;
}

/** Scrolls to an element by id: instant when motion is off or reduced, smooth otherwise. */
export function scrollToId(id: string, behavior?: ScrollBehavior): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  const smooth = !MOTION_OFF && !reducedQuery()?.matches;
  el.scrollIntoView({ behavior: behavior ?? (smooth ? "smooth" : "auto"), block: "start" });
  return true;
}

/** Software rasterizers expose WebGL too, but these decorative shaders can block input for seconds on them. */
export function acceleratedWebgl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  if (!info) return true;
  const renderer = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  return !/swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(renderer);
}

/** Whether accelerated WebGL2 can start here; other devices use the scene's existing static or 2D fallback. */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    const ok = Boolean(gl && acceleratedWebgl(gl));
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Frees a three.js renderer and its GL context at once. `dispose()` alone leaves the context to the garbage collector,
 * and a browser keeps only about 16 live contexts, so a visitor who moves through the 3D pages would otherwise
 * collect dead ones. The context is force-lost only when the canvas is really detached: React StrictMode's development
 * remount cleans up and sets up again on the same canvas, and a lost context cannot be revived there. A failing
 * `dispose` never skips the release, and neither throws into the unmount.
 */
export function releaseRenderer(r: { dispose(): void; forceContextLoss(): void; domElement: HTMLCanvasElement }): void {
  try {
    r.dispose();
  } catch {
    /* nothing left to free */
  } finally {
    try {
      if (!r.domElement.isConnected) r.forceContextLoss();
    } catch {
      /* the context is already gone */
    }
  }
}

/** Only one animated scene may run at a time: a newer claim suspends the older one. */
const claims: { id: symbol; suspend: () => void }[] = [];
export function claimScene(suspend: () => void): () => void {
  const id = Symbol("scene");
  for (const c of claims.splice(0)) c.suspend();
  claims.push({ id, suspend });
  return () => {
    const i = claims.findIndex((c) => c.id === id);
    if (i >= 0) claims.splice(i, 1);
  };
}
