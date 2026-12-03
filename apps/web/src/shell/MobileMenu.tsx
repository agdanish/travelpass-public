import { ArrowUpRight, ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Ic } from "../ui";
import { GROUPS, type NavItem, STANDALONE } from "./nav";

const BASE = import.meta.env.BASE_URL;

/**
 * The phone and tablet menu: a full-screen sheet under the header (the header, with the theme and language controls and the
 * close button, stays on top of it) that lists every page in three groups. It behaves as a modal dialog: the page behind is
 * inert and does not scroll, focus starts on the first link, Esc closes it and the caller returns focus to the menu button.
 */
export function MobileMenu({
  items,
  current,
  onClose,
}: {
  items: NavItem[];
  current: string;
  onClose: (restoreFocus: boolean) => void;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => box.current?.querySelector("a")?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose(true);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    const behind = [document.getElementById("main"), document.querySelector(".tp-footer")];
    for (const el of behind) el?.setAttribute("inert", "");
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      for (const el of behind) el?.removeAttribute("inert");
      html.style.overflow = before;
    };
  }, []);

  return (
    <div
      ref={box}
      id="tp-mobile-menu"
      role="dialog"
      aria-modal="true"
      aria-label={t("menu")}
      className="tp-menu-full lg:hidden"
    >
      <nav aria-label={t("nav")} className="tp-menu-groups">
        <a
          href={href("/videos")}
          aria-current={current === "/videos" ? "page" : undefined}
          className="tp-menu-row"
          onClick={() => onClose(false)}
        >
          {t("videos")}
          <Ic icon={ChevronRight} size={20} className="text-fg-subtle" />
        </a>
        {GROUPS.map((g) => {
          const here = items.filter((i) => i.group === g.id);
          const files = STANDALONE.filter((s) => s.group === g.id);
          if (!here.length && !files.length) return null;
          return (
            <section key={g.id} aria-labelledby={`tp-mm-${g.id}`}>
              <h2 id={`tp-mm-${g.id}`} className="tp-menu-group">
                {t(g.label)}
              </h2>
              <ul>
                {here.map((i) => (
                  <li key={i.path}>
                    <a
                      href={href(i.path)}
                      aria-current={current === i.path ? "page" : undefined}
                      className="tp-menu-row"
                      onClick={() => onClose(false)}
                    >
                      {t(i.label)}
                      <Ic icon={ChevronRight} size={20} className="text-fg-subtle" />
                    </a>
                  </li>
                ))}
                {files.map((s) => (
                  <li key={s.file}>
                    <a href={`${BASE}${s.file}`} className="tp-menu-row">
                      {t(s.label)}
                      <Ic icon={ArrowUpRight} size={20} className="text-fg-subtle" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </nav>
    </div>
  );
}
