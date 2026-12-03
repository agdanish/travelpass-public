import { ArrowUpRight, Menu, Moon, Play, Sun, X } from "lucide-react";
import { type MouseEvent, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { DEMO, STATIC, useJson } from "../api";
import { type Key, useI18n } from "../i18n";
import { href, type Match, ROUTES, RouteProvider, replaceHash, retryPage, useTargetRoute } from "../router";
import { scrollToId, useMotion } from "../scene/motion";
import { type Theme, useTheme } from "../theme-provider";
import { Ic, Loading } from "../ui";
import { Boundary, RouteError } from "./Boundary";
import { LangSwitch } from "./LangSwitch";
import { MobileMenu } from "./MobileMenu";
import { ModeChip } from "./ModeChip";
import { availableNav } from "./nav";
import { ScenePoster } from "./ScenePoster";
import { usePrefetch, useStagedRoute } from "./stage";
import { ThemeAnnouncer } from "./ThemeAnnouncer";
import { TopNav } from "./TopNav";

const BASE = import.meta.env.BASE_URL;
const LANDING = href("/landing");
const BUIDL = "https://dorahacks.io/build/51746";

/**
 * Browser demo (Pages build) only: one line under the header on every page, so a simulated run is never mistaken for the
 * recorded live evidence. Payments here replay the real sandbox node in the browser (src/demo/engine.ts).
 */
function DemoStrip() {
  const { lang } = useI18n();
  const ko = lang === "ko";
  // The strip sits under the fixed header and wraps to one to three lines: it adds its own height to the shell's stack
  // height, so every page (plain and scene) starts below it instead of under it.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    const shell = el?.closest<HTMLElement>(".tp-shell");
    if (!el || !shell) return;
    const set = () => shell.style.setProperty("--tp-stack-h", `calc(var(--tp-header-h) + ${el.offsetHeight}px)`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      shell.style.removeProperty("--tp-stack-h");
    };
  }, []);
  return (
    <div
      ref={strip}
      className="border-t border-line bg-surface/80 px-(--tp-gutter) py-1 text-center text-caption text-fg-muted"
      data-testid="demo-strip"
    >
      {ko
        ? "브라우저 데모: 실제 샌드박스 엔진 기록을 브라우저에서 재생합니다 (모의 결제, 실제 자금·체인 없음). 실제 HSK 메인넷 증빙: "
        : "Browser demo: payments replay the real sandbox engine in your browser (simulated rail, no real money or chain). Real HSK mainnet evidence: "}
      <a className="underline underline-offset-2 hover:text-fg" href={href("/judge")}>
        {ko ? "심사자 경로" : "Reviewer Path"}
      </a>
    </div>
  );
}
const SOURCE = "https://github.com/agdanish/travelpass-public";

/** Views that show testnet evidence (the proof snapshot, the audit log, a receipt, a verification): the chip may say "live" there. */
const EVIDENCE = new Set(["/proof", "/audit", "/verify", "/verify/:q", "/flows/:id"]);

/** Visually hidden live region: says which page opened after a route change. */
function RouteAnnouncer({ match }: { match: Match }) {
  const { t, lang } = useI18n();
  const [text, setText] = useState("");
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: announce on route or language change only
  useEffect(() => {
    document.title = `${t(match.def.title)} - TravelPass`;
    if (first.current) {
      first.current = false;
      return;
    }
    setText(`${t("pageOpened")} ${t(match.def.title)}`);
  }, [match.def, lang]);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {text}
    </div>
  );
}

export function Shell() {
  const { t } = useI18n();
  const { theme, toggle } = useTheme();
  // `target` is the address bar (the nav, the menu and the redirect react to it at once); `match` is the page on screen, which
  // the transition swaps in once its chunk is there.
  const target = useTargetRoute();
  const { allowed, reduced } = useMotion();
  const { shown: match, blank, loading } = useStagedRoute(target, { allowed, reduced });
  const { def } = match;
  const mainRef = useRef<HTMLElement>(null);
  const burger = useRef<HTMLButtonElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Bumped by Retry: with a fresh page start it gives the boundary a new key, so the page is imported and mounted again.
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    retryPage(def);
    setAttempt((n) => n + 1);
  };
  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenuOpen(false);
    if (restoreFocus) burger.current?.focus();
  }, []);

  // After a theme switch a screen reader hears what changed; nothing is shown (the switch needs no confirmation).
  const [said, setSaid] = useState<Theme | null>(null);
  const onToggleTheme = (e: MouseEvent<HTMLButtonElement>) => {
    setSaid(theme === "dark" ? "light" : "dark");
    toggle(e.currentTarget);
  };
  const clearSaid = useCallback(() => setSaid(null), []);

  // The chip says "live" only when the node runs live, or when this is an evidence view and its snapshot says live (never
  // before the data arrives: the sandbox label is the cautious default).
  const health = useJson<{ mode: string }>(STATIC ? null : "/health", 15_000);
  // In the browser demo only /proof shows recorded live evidence: its flows, audit and verifier pages show simulated runs.
  const evidence = EVIDENCE.has(def.path) && !(DEMO && def.path !== "/proof");
  const snapshot = useJson<{ mode?: string }>(evidence ? (STATIC ? "./proof.json" : "/api/proof") : null);
  // A proof's own mode says "live" or "live (HSP QA)" for a real run: anything that starts with "live" is live.
  const isLive = (m?: string) => Boolean(m?.startsWith("live"));
  const mode = isLive(health.data?.mode) || (evidence && isLive(snapshot.data?.mode)) ? "live" : "sandbox";

  const items = availableNav(STATIC);
  // The other pages load while the browser is idle, in the order of the nav (then the rest).
  usePrefetch([...items.map((i) => ROUTES.find((r) => r.path === i.path)).filter((r) => r !== undefined), ...ROUTES]);
  // `/agents/:id` and `/verify/:q` belong to the `/agents` and `/verify` links; the nav follows the address bar at once.
  const currentPath =
    items.find((i) => target.path === i.path || target.path.startsWith(`${i.path}/`))?.path ?? target.path;

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  // Route changes: fix the address bar for aliases (`#/`), close the menu at once, land on the fragment.
  useEffect(() => {
    if (target.canonical) replaceHash(target.canonical);
  }, [target.canonical]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the menu closes when the address changes
  useEffect(() => {
    setMenuOpen(false);
    setSaid(null);
  }, [target.path]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the page on screen and its fragment move the scroll position
  useEffect(() => {
    if (!match.fragment) {
      window.scrollTo(0, 0);
      return;
    }
    const frag = match.fragment;
    let tries = 0;
    let raf = 0;
    let timer = 0;
    let userMoved = false;
    let ro: ResizeObserver | undefined;
    const take = () => {
      userMoved = true;
    };
    const events: [string, AddEventListenerOptions | undefined][] = [
      ["wheel", { passive: true }],
      ["touchstart", { passive: true }],
      ["keydown", undefined],
    ];
    for (const [name, opts] of events) window.addEventListener(name, take, opts);
    // Late content (data, fonts, lazy chunks) can move the target: keep it in place for a moment unless the user took over.
    const settle = () => {
      if (typeof ResizeObserver === "undefined") return;
      ro = new ResizeObserver(() => {
        if (!userMoved) scrollToId(frag, "auto");
      });
      ro.observe(document.body);
      timer = window.setTimeout(() => ro?.disconnect(), 2000);
    };
    const tick = () => {
      if (scrollToId(frag, "auto")) return settle();
      if (++tries > 60) return;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      ro?.disconnect();
      for (const [name] of events) window.removeEventListener(name, take);
    };
  }, [match.path, match.fragment]);

  const scene = def.scene;
  const solid = scrolled || menuOpen || !scene;
  const wide = def.path === "/compliance";
  const width = wide ? "max-w-(--tp-wide-w)" : "max-w-(--tp-content-w)";

  return (
    <div
      className="tp-shell flex min-h-screen flex-col"
      data-scene={scene ?? "none"}
      data-scrolled={scrolled || undefined}
    >
      <button
        type="button"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 font-display text-body-sm font-medium text-on-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        onClick={() => mainRef.current?.focus()}
      >
        {t("skipToContent")}
      </button>
      <RouteAnnouncer match={match} />
      <div className="tp-stack">
        <header className="tp-header" data-solid={solid || undefined}>
          <div className="mx-auto flex min-h-(--tp-header-h) w-full max-w-(--tp-wide-w) items-center gap-3 px-(--tp-gutter)">
            <a
              href={LANDING}
              className="flex shrink-0 items-center gap-2 py-2"
              aria-label={`TravelPass - ${t("home")}`}
            >
              <img src={`${BASE}brand/travelpass-mark.svg`} alt="" className="size-7" />
              <span className="font-display text-lg font-semibold leading-6 max-[420px]:hidden">TravelPass</span>
            </a>
            <TopNav items={items} current={currentPath} />
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <ModeChip mode={mode} recorded={STATIC || DEMO} onProof={def.path === "/proof"} />
              <a
                href={href("/videos")}
                className="tp-chip max-lg:hidden"
                data-kind="video"
                aria-current={currentPath === "/videos" ? "page" : undefined}
              >
                <Ic icon={Play} size={12} className="tp-chip-play" />
                <span className="tp-chip-label">{t("videos")}</span>
              </a>
              <button
                type="button"
                className="tp-hbtn size-9 max-lg:size-11"
                aria-label={theme === "dark" ? t("themeToLight") : t("themeToDark")}
                onClick={onToggleTheme}
              >
                {/* Both glyphs are there; the one for the other theme turns in, the current one turns away (scene.css). */}
                <span className="tp-tglyph" data-for={theme} aria-hidden="true">
                  <Ic icon={Sun} size={20} className="tp-tglyph-sun" />
                  <Ic icon={Moon} size={20} className="tp-tglyph-moon" />
                </span>
              </button>
              <LangSwitch />
              <button
                ref={burger}
                type="button"
                className="tp-hbtn size-9 max-lg:size-11 lg:hidden"
                aria-expanded={menuOpen}
                aria-controls="tp-mobile-menu"
                aria-label={menuOpen ? t("closeMenu") : t("openMenu")}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <Ic icon={menuOpen ? X : Menu} size={20} />
              </button>
            </div>
          </div>
          {DEMO && <DemoStrip />}
        </header>
      </div>
      {menuOpen && <MobileMenu items={items} current={currentPath} onClose={closeMenu} />}
      <ThemeAnnouncer theme={said} onDone={clearSaid} />
      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        data-route={def.path}
        aria-busy={loading || undefined}
        className={
          scene
            ? "w-full flex-1 outline-none"
            : `mx-auto w-full flex-1 px-(--tp-gutter) pt-[calc(var(--tp-stack-h,var(--tp-header-h))+24px)] pb-6 outline-none ${width}`
        }
      >
        {blank ? null : (
          <RouteProvider value={match}>
            <Boundary
              resetKey={`${match.path}#${attempt}`}
              fallback={(error) => <RouteError error={error} onRetry={retry} />}
            >
              <Suspense fallback={scene ? <ScenePoster def={def} /> : <Loading rows={4} />}>
                <def.Page />
              </Suspense>
            </Boundary>
          </RouteProvider>
        )}
      </main>
      <Footer />
      <div className="tp-scan" aria-hidden="true" />
      <div className="tp-progress" data-on={loading || undefined} aria-hidden="true" />
    </div>
  );
}

const FOOT_LINKS: { label: Key; href: string; external?: boolean }[] = [
  { label: "faq", href: href("/faq") },
  { label: "legal", href: href("/legal") },
  { label: "landing", href: LANDING },
  { label: "buidl", href: BUIDL, external: true },
  { label: "source", href: SOURCE, external: true },
];

/** Footer: the landing page's closing block (name, fine print, independence statement, the mode sentence) plus plain links. */
function Footer() {
  const { t } = useI18n();
  return (
    <footer className="tp-footer border-t border-line">
      <div className="mx-auto w-full max-w-(--tp-wide-w) space-y-3 px-(--tp-gutter) py-8 text-caption text-fg-muted">
        <p className="font-mono text-overline uppercase tracking-widest text-fg">TravelPass · 2026</p>
        <p className="max-w-3xl">{t("footer")}</p>
        <p className="max-w-3xl">{t("footerSandbox")}</p>
        <p className="max-w-3xl">
          {t("footerBuiltOn")} · {t("footerIndependent")}
        </p>
        <p className="max-w-3xl">{t("footerCredit")}</p>
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          {FOOT_LINKS.map((l) => (
            <li key={l.label}>
              <a
                href={l.href}
                className="inline-flex min-h-6 items-center gap-1 text-link underline underline-offset-2 hover:text-link-hover"
                {...(l.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              >
                {t(l.label)}
                {l.external ? <Ic icon={ArrowUpRight} size={12} /> : null}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
