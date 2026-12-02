import { ArrowUpRight, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Ic } from "../ui";
import { GROUPS, type NavItem, STANDALONE } from "./nav";

const BASE = import.meta.env.BASE_URL;
const MORE = "more";

/**
 * The top bar's page links, priority-plus: the items arrive in priority order, a hidden copy of the row is measured, and as
 * many as fit the bar's width show directly (a ResizeObserver re-fits on every size, language and font change); the rest
 * move into a "More" disclosure, grouped. The bar is one roving tab stop (arrows, Home and End move inside it) with an
 * indicator that slides to the current page. It is shown from 1024 px; below that the full-screen menu takes over.
 */
export function TopNav({ items, current }: { items: NavItem[]; current: string }) {
  const { t, lang } = useI18n();
  const nav = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLUListElement>(null);
  const [count, setCount] = useState(items.length);
  const [stop, setStop] = useState(MORE);

  const visible = items.slice(0, count);
  const hidden = items.slice(count);
  const activeKey = visible.some((i) => i.path === current)
    ? current
    : hidden.some((i) => i.path === current)
      ? MORE
      : null;
  const keys = [...visible.map((i) => i.path), ...(hidden.length ? [MORE] : [])];
  const tabStop = keys.includes(stop) ? stop : (activeKey ?? keys[0]);

  const fit = useCallback(() => {
    const bar = nav.current;
    const row = probe.current;
    if (!bar || !row) return;
    const cells = [...row.children] as HTMLElement[];
    const more = cells.pop();
    const room = bar.getBoundingClientRect().width;
    const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 4;
    const moreW = more ? more.getBoundingClientRect().width : 0;
    let used = 0;
    let n = 0;
    for (let i = 0; i < cells.length; i++) {
      const w = (cells[i] as HTMLElement).getBoundingClientRect().width;
      const next = used + (i > 0 ? gap : 0) + w;
      const tail = i < cells.length - 1 ? gap + moreW : 0;
      if (next + tail > room + 0.5) break;
      used = next;
      n = i + 1;
    }
    setCount((c) => (c === n ? c : n));
  }, []);

  const place = useCallback(() => {
    const box = track.current;
    if (!box) return;
    const el = activeKey ? box.querySelector<HTMLElement>(`[data-nav-key="${activeKey}"]`) : null;
    if (!el) {
      box.style.setProperty("--ind-o", "0");
      return;
    }
    // Measured against the track, not with offsetLeft: the More button sits in its own positioned wrapper, whose offsetLeft is 0.
    const at = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    box.style.setProperty("--ind-x", String(r.left - at.left - box.clientLeft));
    box.style.setProperty("--ind-w", String(r.width));
    box.style.setProperty("--ind-o", "1");
  }, [activeKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-fit when the items or their labels change
  useLayoutEffect(() => fit(), [fit, items, lang]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the indicator follows the item count and the language (item widths)
  useLayoutEffect(() => place(), [place, count, lang]);
  useEffect(() => {
    const bar = nav.current;
    const row = probe.current;
    if (!bar || !row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      fit();
      place();
    });
    ro.observe(bar);
    ro.observe(row);
    void document.fonts?.ready.then(() => {
      fit();
      place();
    });
    return () => ro.disconnect();
  }, [fit, place]);

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const els = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-nav-key]")];
    const at = els.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? els.length - 1
          : (at + (e.key === "ArrowRight" ? 1 : -1) + els.length) % els.length;
    els[to]?.focus();
  };

  return (
    <nav ref={nav} aria-label={t("nav")} className="tp-nav hidden lg:block" data-nav-count={count}>
      <div ref={track} className="tp-nav-track">
        <ul className="tp-nav-list" onKeyDown={onKeyDown}>
          {visible.map((i) => (
            <li key={i.path}>
              <a
                href={href(i.path)}
                aria-current={current === i.path ? "page" : undefined}
                className="tp-navlink"
                data-nav-key={i.path}
                tabIndex={tabStop === i.path ? 0 : -1}
                onFocus={() => setStop(i.path)}
              >
                {t(i.label)}
              </a>
            </li>
          ))}
          {hidden.length > 0 && (
            <li>
              <MoreMenu
                items={hidden}
                current={current}
                active={activeKey === MORE}
                tabIndex={tabStop === MORE ? 0 : -1}
                onFocus={() => setStop(MORE)}
              />
            </li>
          )}
        </ul>
        <span className="tp-nav-ind" aria-hidden="true" />
      </div>
      {/* The measuring copy: every item and "More" at their natural width, never shown or read. Labels are CSS content, so the text exists in the DOM once. */}
      <ul ref={probe} className="tp-nav-probe" aria-hidden="true" inert>
        {items.map((i) => (
          <li key={i.path}>
            <span className="tp-navlink" data-label={t(i.label)} />
          </li>
        ))}
        <li>
          <span className="tp-navlink gap-1" data-label={t("more")}>
            <Ic icon={ChevronDown} size={14} />
          </span>
        </li>
      </ul>
    </nav>
  );
}

/** The overflow disclosure: a button that reveals the hidden pages, grouped. Esc closes it and returns focus to the button. */
function MoreMenu({
  items,
  current,
  active,
  tabIndex,
  onFocus,
}: {
  items: NavItem[];
  current: string;
  active: boolean;
  tabIndex: number;
  onFocus: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: moving to another page closes the menu
  useEffect(() => setOpen(false), [current]);
  useEffect(() => {
    const el = box.current;
    if (!el || !open) return;
    const onDown = (e: MouseEvent) => {
      if (!el.contains(e.target as Node)) setOpen(false);
    };
    // Focus leaving the menu (Tab out of it) closes it.
    const onOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    el.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("mousedown", onDown);
      el.removeEventListener("focusout", onOut);
    };
  }, [open]);

  const focusLink = useCallback((which: "first" | "last" | 1 | -1) => {
    const els = [...(panel.current?.querySelectorAll<HTMLElement>("a") ?? [])];
    if (!els.length) return;
    const at = els.indexOf(document.activeElement as HTMLElement);
    const to =
      which === "first" ? 0 : which === "last" ? els.length - 1 : Math.min(els.length - 1, Math.max(0, at + which));
    els[to]?.focus();
  }, []);
  // Keys inside the open panel: arrows, Home and End move between the links; Esc closes it and returns focus to the button.
  useEffect(() => {
    const el = panel.current;
    if (!open || !el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      const move: Record<string, "first" | "last" | 1 | -1> = { ArrowDown: 1, ArrowUp: -1, Home: "first", End: "last" };
      const to = move[e.key];
      if (to === undefined) return;
      e.preventDefault();
      focusLink(to);
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, [open, focusLink]);

  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        type="button"
        className="tp-navlink gap-1"
        data-nav-key={MORE}
        data-nav-more=""
        data-current={active || undefined}
        aria-expanded={open}
        aria-controls="tp-more-panel"
        tabIndex={tabIndex}
        onFocus={onFocus}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            requestAnimationFrame(() => focusLink("first"));
          }
        }}
      >
        {t("more")}
        <Ic icon={ChevronDown} size={14} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <div
          ref={panel}
          id="tp-more-panel"
          className="tp-pop absolute top-full right-0 z-50 mt-2 w-72 rounded-lg border p-2"
        >
          {GROUPS.map((g) => {
            const here = items.filter((i) => i.group === g.id);
            const files = STANDALONE.filter((s) => s.group === g.id);
            if (!here.length && !files.length) return null;
            return (
              <div key={g.id} className="py-1">
                <div className="px-3 py-1 font-mono text-overline uppercase tracking-widest text-fg-subtle">
                  {t(g.label)}
                </div>
                {here.map((i) => (
                  <a
                    key={i.path}
                    href={href(i.path)}
                    aria-current={current === i.path ? "page" : undefined}
                    className="tp-popitem"
                  >
                    {t(i.label)}
                  </a>
                ))}
                {files.map((s) => (
                  <a key={s.file} href={`${BASE}${s.file}`} className="tp-popitem">
                    {t(s.label)}
                    <Ic icon={ArrowUpRight} size={14} className="text-fg-subtle" />
                  </a>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
