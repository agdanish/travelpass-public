import { ChevronRight, Cloud, Heart, House, LayoutDashboard, ShieldCheck } from "lucide-react";
import { STATIC } from "../../api";
import { useI18n } from "../../i18n";
import { href, useRoute } from "../../router";
import { mediaUrl } from "../../scene/media";
import { Scene } from "../../scene/Scene";
import { useTheme } from "../../theme-provider";
import { NF } from "./copy";
import "./nf.css";

/** The address that did not match, readable (percent-escapes decoded) and shortened so a long one cannot break the layout. */
const shorten = (p: string) => {
  let s = p;
  try {
    s = decodeURIComponent(p);
  } catch {
    // a malformed escape: show the address as typed
  }
  return s.length > 48 ? `${s.slice(0, 47)}...` : s;
};

/**
 * Not-found scene, template "Nexto": a pale page with a small spaceship in the middle, a lost line, a big title with two
 * floating ornaments, a short text with two highlighted links and a column of white cards at the bottom. The scene follows
 * the theme: in dark the same picture is inverted onto the page's own ground. The template's navbar is the shared header.
 */
export function NotFoundScene() {
  const { lang, t } = useI18n();
  const { theme } = useTheme();
  const { path } = useRoute();
  const c = NF[lang];
  const cards = [
    { to: href("/landing"), icon: House, title: t("landing"), sub: c.cardLanding },
    {
      to: href("/app"),
      icon: LayoutDashboard,
      title: t("controlRoom"),
      sub: STATIC ? t("runRecorded") : c.cardControlRoom,
    },
    { to: href("/proof"), icon: ShieldCheck, title: t("proof"), sub: c.cardProof },
  ];

  return (
    <Scene id="intro" label={c.sceneLabel} className="nf" data-nf-theme={theme}>
      <div
        className="nf-art"
        style={{ backgroundImage: `url(${mediaUrl("not-found", "ufo.webp")})` }}
        aria-hidden="true"
      />
      <svg className="nf-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="nf-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.5" style={{ stopColor: "var(--nf-g1)" }} />
            <stop offset="0.8" style={{ stopColor: "var(--nf-g2)" }} />
            <stop offset="1" style={{ stopColor: "var(--nf-g3)" }} />
          </linearGradient>
        </defs>
      </svg>
      <div className="nf-in">
        <div className="nf-top">
          <p className="nf-lost">{c.lost}</p>
          <div className="nf-title-wrap">
            <Cloud className="nf-deco nf-cloud" size={42} fill="url(#nf-grad)" stroke="#fff" strokeWidth={1.4} />
            <h1 className="nf-title">{t("notFoundTitle")}</h1>
            <Heart className="nf-deco nf-heart" size={32} fill="url(#nf-grad)" stroke="#fff" strokeWidth={1.4} />
          </div>
          <p className="nf-path">
            {c.looked} <code>{shorten(path)}</code>
          </p>
          <p className="nf-sub">
            {t("notFoundBody")}
            <span className="nf-also">
              {c.alsoTry}{" "}
              <a className="nf-tag" href={href("/faq")}>
                {c.tagFaq}
              </a>
              {c.join}
              <a className="nf-tag" href={href("/how-it-works")}>
                {c.tagHow}
              </a>
              {c.end}
            </span>
          </p>
        </div>
        <nav className="nf-cards" aria-label={c.cardsLabel}>
          <ul>
            {cards.map((card) => (
              <li key={card.to}>
                <a className="nf-card" href={card.to}>
                  <span className="nf-ico">
                    <card.icon size={22} />
                  </span>
                  <span className="nf-ct">
                    <span className="nf-cn">{card.title}</span>
                    <span className="nf-cs">{card.sub}</span>
                  </span>
                  <ChevronRight className="nf-chev" size={22} />
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </Scene>
  );
}
