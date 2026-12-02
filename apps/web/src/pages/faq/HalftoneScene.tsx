import { ArrowDown } from "lucide-react";
import { type MouseEvent, useRef } from "react";
import { STATIC } from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { scrollToId, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { availableNav, GROUPS } from "../../shell/nav";
import { Ic } from "../../ui";
import { Accordion } from "./Accordion";
import { DotField } from "./DotField";
import "./faq.css";
import { FQ } from "./copy";

const BASE = import.meta.env.BASE_URL;

/**
 * FAQ scene, template "Halftone": a live field of round dots, a centred heading, a glass accordion and a glass panel at the
 * bottom. The template's footer is the site's own page list here (the same groups as the header's menu, so it can never name a
 * page that does not exist); the shared footer follows the page as everywhere else. The scene stays dark in both themes.
 */
export function HalftoneScene() {
  const { lang, t } = useI18n();
  const c = FQ[lang];
  const { allowed } = useMotion();
  const hostRef = useRef<HTMLElement>(null);
  const active = useSceneActive(hostRef);
  const pages = availableNav(STATIC);

  const toMore = (e: MouseEvent) => {
    e.preventDefault();
    scrollToId("more");
  };

  return (
    <Scene innerRef={hostRef} id="intro" label={c.sceneLabel} className="hf">
      <div className="hf-dots" aria-hidden="true">
        <DotField running={active} calm={!allowed} />
      </div>
      <div className="hf-in">
        <h1 className="hf-title">{c.title}</h1>
        <div className="hf-card">
          <Accordion items={c.basics} as="h2" firstOpen />
        </div>
        <a className="hf-more" href={`${href("/faq")}#more`} onClick={toMore}>
          {c.more}
          <Ic icon={ArrowDown} size={14} />
        </a>
        <div className="hf-panel">
          <div>
            <div className="hf-brand">
              <img src={`${BASE}brand/travelpass-mark.svg`} alt="" className="hf-mark" />
              <span>TravelPass</span>
            </div>
            <p className="hf-tag">{c.panelTagline}</p>
            <p className="hf-fine">{t("footerBuiltOn")}</p>
          </div>
          <nav className="hf-links" aria-label={c.panelNav}>
            {GROUPS.map((g) => {
              const items = pages.filter((p) => p.group === g.id);
              if (!items.length) return null;
              return (
                <div key={g.id}>
                  <p className="hf-lh">{t(g.label)}</p>
                  <ul>
                    {items.map((p) => (
                      <li key={p.path}>
                        <a href={href(p.path)} aria-current={p.path === "/faq" ? "page" : undefined}>
                          {t(p.label)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </nav>
        </div>
      </div>
    </Scene>
  );
}
