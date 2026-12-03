import {
  type ComponentType,
  createContext,
  createElement,
  use,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import { DEMO, STATIC } from "./api";
import type { Key } from "./i18n";

/**
 * Hash router (kept on purpose: the static GitHub Pages build and the node service both serve one index.html, so
 * `#/proof` deep links need no server rewrite). Every page is code-split; `*` is the 404.
 * A second `#` inside the hash is a fragment: `#/app#console` is the route `/app` plus the anchor `console`.
 */
export type SceneTone = "dark" | "theme" | "light";

type Loaded = { default: ComponentType };
export type PageLoader = () => Promise<Loaded>;
type Tracked = Promise<Loaded> & { status?: "pending" | "fulfilled" | "rejected"; value?: Loaded; reason?: unknown };

/**
 * A page and its chunk. It replaces `React.lazy` for two reasons: a lazy component remembers a rejected import for good (a
 * retry needs a fresh one: `reset`), and it suspends once on its first render even when the chunk is already in the module
 * cache. Here a loaded page is *ready*: `Page` reads the tracked promise with `use`, which returns at once for a fulfilled
 * one, so the page transition can swap pages without ever showing a fallback.
 */
type PageHandle = {
  /** Starts the import once and returns it; it rejects after the time limit, so a stalled network cannot wait for ever. */
  start(): Promise<Loaded>;
  /** True once the chunk has loaded: rendering `Page` then never suspends. */
  ready(): boolean;
  /** Forgets a failed import and gives the page a new identity, so the next render imports it again. */
  reset(): void;
  Page: ComponentType;
};

export type RouteDef = {
  /** Pattern: "/flows/:id". */
  path: string;
  /** i18n key of the page title (document title and the screen-reader announcement). */
  title: Key;
  handle: PageHandle;
  /** The page component (the handle's current one: `retryPage` replaces it after a failed load). */
  readonly Page: ComponentType;
  /** The page opens with a full-height template scene under the floating header. `dark` stays dark and `light` stays light in both themes. */
  scene?: SceneTone;
  /** Needs the live node service: not offered by the static (GitHub Pages) build. */
  liveOnly?: boolean;
};

const LOAD_LIMIT_MS = 12_000;

function pageHandle(load: PageLoader): PageHandle {
  let tracked: Tracked | undefined;
  const handle: PageHandle = {
    start() {
      if (!tracked) {
        const p = new Promise<Loaded>((resolve, reject) => {
          const timer = window.setTimeout(
            () => reject(new Error(`The page did not load within ${LOAD_LIMIT_MS / 1000} s`)),
            LOAD_LIMIT_MS,
          );
          load().then(
            (m) => {
              window.clearTimeout(timer);
              resolve(m);
            },
            (e) => {
              window.clearTimeout(timer);
              reject(e);
            },
          );
        }) as Tracked;
        p.status = "pending";
        // `use` reads status, value and reason straight off a settled thenable, so set all of them, and first (before anything
        // that awaits the promise runs): a loaded page then renders without suspending.
        p.then(
          (m) => {
            p.value = m;
            p.status = "fulfilled";
          },
          (e) => {
            p.reason = e;
            p.status = "rejected";
          },
        );
        tracked = p;
      }
      return tracked;
    },
    ready: () => tracked?.status === "fulfilled",
    reset() {
      tracked = undefined;
      handle.Page = makePage();
    },
    Page: undefined as unknown as ComponentType,
  };
  const makePage = (): ComponentType => {
    // biome-ignore lint/correctness/noComponentHookFactories: one component per page handle, on purpose: `reset` gives a failed page a new identity
    const Page = () => createElement(use(handle.start()).default);
    return Page;
  };
  handle.Page = makePage();
  return handle;
}

function route(path: string, title: Key, handle: PageHandle, scene?: SceneTone): RouteDef {
  return {
    path,
    title,
    handle,
    get Page() {
      return handle.Page;
    },
    scene,
  };
}

/** Gives a page whose chunk failed a fresh start, so the next render imports it again instead of re-throwing the old error. */
export function retryPage(def: RouteDef): void {
  def.handle.reset();
}

/** Starts loading a page's chunk (hover, focus, touch or idle): a later navigation to it then finds it ready. Never throws. */
export function prefetchRoute(def: RouteDef): void {
  if (!def.handle.ready()) def.handle.start().catch(() => undefined);
}

// One handle for the routes that share a page, so moving between `/agents` and `/agents/:id` keeps the page mounted.
const verifyPage = pageHandle(() => import("./pages/Verify"));
const agentsPage = pageHandle(() => import("./pages/Agents"));

export const ROUTES: RouteDef[] = [
  route(
    "/app",
    "controlRoom",
    pageHandle(() => import("./pages/ControlRoom")),
    "dark",
  ),
  route(
    "/compliance",
    "compliance",
    pageHandle(() => import("./pages/Compliance")),
    "dark",
  ),
  route(
    "/approvals",
    "approvals",
    pageHandle(() => import("./pages/Approvals")),
    "theme",
  ),
  route("/agents", "agentRegistry", agentsPage, "theme"),
  route("/agents/:id", "agentRegistry", agentsPage, "theme"),
  route(
    "/institutions",
    "institutions",
    pageHandle(() => import("./pages/Institutions")),
    "theme",
  ),
  route(
    "/mandates",
    "mandates",
    pageHandle(() => import("./pages/Mandates")),
    "dark",
  ),
  route(
    "/trust",
    "trust",
    pageHandle(() => import("./pages/Trust")),
    "dark",
  ),
  route(
    "/faq",
    "faq",
    pageHandle(() => import("./pages/Faq")),
    "dark",
  ),
  route(
    "/use-cases",
    "useCases",
    pageHandle(() => import("./pages/UseCases")),
    "dark",
  ),
  route(
    "/developers",
    "developers",
    pageHandle(() => import("./pages/Developers")),
    "dark",
  ),
  route(
    "/regulation",
    "regulation",
    pageHandle(() => import("./pages/Regulation")),
    "dark",
  ),
  route(
    "/legal",
    "legal",
    pageHandle(() => import("./pages/Legal")),
    "dark",
  ),
  route(
    "/audit",
    "audit",
    pageHandle(() => import("./pages/Audit")),
    "theme",
  ),
  route(
    "/proof",
    "proof",
    pageHandle(() => import("./pages/Proof")),
    "dark",
  ),
  route(
    "/flows/:id",
    "receipt",
    pageHandle(() => import("./pages/Receipt")),
    "theme",
  ),
  // The reviewer path: no scene, so its first screen is the content itself (value, evidence, comparison, tamper demo).
  route(
    "/judge",
    "judge",
    pageHandle(() => import("./pages/Judge")),
  ),
  route("/verify", "verify", verifyPage, "dark"),
  route("/verify/:q", "verify", verifyPage, "dark"),
  route(
    "/how-it-works",
    "howItWorks",
    pageHandle(() => import("./pages/HowItWorks")),
    "dark",
  ),
  route(
    "/about",
    "about",
    pageHandle(() => import("./pages/About")),
    "theme",
  ),
  route(
    "/landing",
    "landing",
    pageHandle(() => import("./pages/Landing")),
    "theme",
  ),
  // The two demo videos ("Record Wall"): reachable from the "Demo Video" pill in the header on every page.
  route(
    "/videos",
    "videos",
    pageHandle(() => import("./pages/Videos")),
  ),
];

export const NOT_FOUND: RouteDef = route(
  "*",
  "notFoundTitle",
  pageHandle(() => import("./pages/NotFound")),
  "theme",
);

/** Where the site root opens: the browser demo (GitHub Pages) opens the reviewer path, written for a first visit. */
export const DEFAULT_PATH = DEMO ? "/judge" : STATIC ? "/about" : "/app";

export type Match = {
  def: RouteDef;
  params: Record<string, string>;
  /** The path that was matched, without query or fragment. */
  path: string;
  query: URLSearchParams;
  fragment: string;
  /** Set when the address bar should be rewritten, for example `#/` to `#/app`. */
  canonical?: string;
};

const segments = (p: string) => p.split("/").filter(Boolean);

function matchPattern(pattern: string, path: string): Record<string, string> | null {
  const a = segments(pattern);
  const b = segments(path);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const seg = a[i] as string;
    const val = b[i] as string;
    if (seg.startsWith(":")) {
      try {
        params[seg.slice(1)] = decodeURIComponent(val);
      } catch {
        return null;
      }
    } else if (seg !== val) return null;
  }
  return params;
}

let last: Match | null = null;

export function parseHash(hash: string): Match {
  const raw = hash.replace(/^#/, "");
  // A bare fragment ("#console") is an in-page anchor: keep the current route and only report the fragment.
  if (raw && !raw.startsWith("/")) {
    const base = last ?? resolve(DEFAULT_PATH, new URLSearchParams(), "");
    return { ...base, fragment: raw };
  }
  const [beforeFragment = "", ...rest] = raw.split("#");
  const [pathPart = "", queryPart = ""] = beforeFragment.split("?");
  const path = `/${segments(pathPart).join("/")}`;
  const m = resolve(path, new URLSearchParams(queryPart), rest.join("#"));
  last = m;
  return m;
}

function resolve(path: string, query: URLSearchParams, fragment: string): Match {
  if (path === "/") {
    const base = resolve(DEFAULT_PATH, query, fragment);
    return { ...base, canonical: DEFAULT_PATH };
  }
  for (const def of ROUTES) {
    const params = matchPattern(def.path, path);
    if (!params) continue;
    if (STATIC && def.liveOnly) break;
    return { def, params, path, query, fragment };
  }
  return { def: NOT_FOUND, params: {}, path, query, fragment };
}

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

/** The route the address bar points at. Only the shell reads it: it stages the change from the old page to the new one. */
export function useTargetRoute(): Match {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
  return useMemo(() => parseHash(hash), [hash]);
}

const RouteContext = createContext<Match | null>(null);
/** The shell gives the page on screen its own route, so it keeps its params while the next page is still loading. */
export const RouteProvider = RouteContext.Provider;

/**
 * The route of the page being shown. During a page transition the address bar is already on the next route while the old page
 * is still on screen: a page that read the address bar would see the next page's params (an empty flow id, for one).
 */
export function useRoute(): Match {
  const shown = useContext(RouteContext);
  const target = useTargetRoute();
  return shown ?? target;
}

/** `#/proof` style href for a route path. */
export const href = (path: string) => `#${path}`;

/** The route a `#/path` link leads to, without side effects (links are prefetched on hover, focus and touch). */
export function routeForHash(hash: string): RouteDef | null {
  const raw = hash.replace(/^#/, "");
  if (!raw.startsWith("/")) return null;
  const [beforeFragment = ""] = raw.split("#");
  const [pathPart = ""] = beforeFragment.split("?");
  return resolve(`/${segments(pathPart).join("/")}`, new URLSearchParams(), "").def;
}

/** Rewrites the address bar without adding a history entry. */
export function replaceHash(path: string) {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${path}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
