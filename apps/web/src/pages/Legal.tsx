import { X } from "lucide-react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Ic, LinkButton, Rich } from "../ui";
import { LG } from "./legal/copy";
import { IdentScene } from "./legal/IdentScene";

const REPO = "https://github.com/agdanish/travelpass-public";

/**
 * Disclaimer and privacy (/legal). Template "Signal ID" on top: a cinematic video with the page's own statement, three jumps and
 * a legal line. Below it, the notice in plain text: the disclaimer (what TravelPass is and is not), the privacy notice (what is
 * stored, where, and what leaves your device) and the credits and licences. It reads no data from the node, so the live site and
 * the static site show the same page. Every fact in it was checked against the repo (see legal/copy.ts).
 */
export default function LegalPage() {
  const { lang } = useI18n();
  const c = LG[lang];
  const title = (parts: readonly string[]) => (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
  return (
    <div>
      <IdentScene />
      <Continuation id="notice" skin="ident" seamFrom="#000" wide>
        <div className="ln pt-2">
          <section id="disclaimer" aria-labelledby="disclaimer-h" className="ln-sec">
            <div className="ln-head">
              <SectionHead
                id="disclaimer-h"
                eyebrow={c.disclaimer.eyebrow}
                title={title(c.disclaimer.title)}
                lead={c.disclaimer.lead}
              />
            </div>
            <div className="ln-body">
              <Reveal>
                <ol className="ln-list">
                  {c.disclaimer.clauses.map((k, n) => (
                    <li key={k.id} className="ln-clause">
                      <span className="ln-num" aria-hidden="true">
                        {String(n + 1).padStart(2, "0")}
                      </span>
                      <h3 className="ln-ct">{k.title}</h3>
                      <p className="ln-cx">
                        <Rich text={k.text} />
                      </p>
                    </li>
                  ))}
                </ol>
              </Reveal>
            </div>
          </section>

          <section id="privacy" aria-labelledby="privacy-h" className="ln-sec">
            <div className="ln-head">
              <SectionHead
                id="privacy-h"
                eyebrow={c.privacy.eyebrow}
                title={title(c.privacy.title)}
                lead={c.privacy.lead}
              />
            </div>
            <div className="ln-body ln-stack">
              <Reveal>
                <h3 className="ln-h3">{c.privacy.browser.title}</h3>
                <p className="ln-p">{c.privacy.browser.lead}</p>
                <ul className="ln-keys">
                  {c.privacy.browser.entries.map((e) => (
                    <li key={e.id} className={`ln-key ${e.names.length > 1 ? "ln-key-wide" : ""}`}>
                      <div className="ln-names">
                        {e.names.map((n) => (
                          <code key={n}>{n}</code>
                        ))}
                      </div>
                      <p className="ln-holds">
                        <Rich text={e.holds} />
                      </p>
                      <dl className="ln-meta">
                        <div>
                          <dt>{c.privacy.browser.kept}</dt>
                          <dd>{e.kept}</dd>
                        </div>
                        <div>
                          <dt>{c.privacy.browser.lasts}</dt>
                          <dd>{e.lasts}</dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
              </Reveal>
              {c.privacy.blocks.map((b) => (
                <Reveal key={b.id}>
                  <h3 className="ln-h3">{b.title}</h3>
                  <p className="ln-p">{b.text}</p>
                </Reveal>
              ))}
              <Reveal>
                <h3 className="ln-h3">{c.privacy.leaves.title}</h3>
                <ul className="ln-bullets">
                  {c.privacy.leaves.items.map((t) => (
                    <li key={t}>
                      <span className="ln-dot" aria-hidden="true" />
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
              </Reveal>
              <Reveal>
                <h3 className="ln-h3">{c.privacy.never.title}</h3>
                <ul className="ln-bullets">
                  {c.privacy.never.items.map((t) => (
                    <li key={t}>
                      <Ic icon={X} size={16} />
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
              </Reveal>
            </div>
          </section>

          <section id="credits" aria-labelledby="credits-h" className="ln-sec">
            <div className="ln-head">
              <SectionHead
                id="credits-h"
                eyebrow={c.credits.eyebrow}
                title={title(c.credits.title)}
                lead={c.credits.lead}
              />
            </div>
            <div className="ln-body">
              <Reveal>
                <dl className="ln-credits">
                  {c.credits.rows.map((r) => (
                    <div key={r.id} className="ln-credit">
                      <dt>{r.name}</dt>
                      <dd>
                        <p className="ln-what">{r.what}</p>
                        <p className="ln-lic">
                          <span>{c.credits.licence}</span>
                          {r.licence}
                        </p>
                        <p className="ln-note">
                          <Rich text={r.note} />
                        </p>
                      </dd>
                    </div>
                  ))}
                </dl>
              </Reveal>
            </div>
          </section>

          <section aria-labelledby="more-h" className="ln-more">
            <Reveal>
              <h2 id="more-h" className="font-display text-title text-fg">
                {c.more.title}
              </h2>
              <p className="mt-1 max-w-2xl text-body-sm text-fg-muted">{c.more.lead}</p>
              <div className="mt-4">
                <LinkButton variant="primary" external href={REPO}>
                  {c.more.repo}
                </LinkButton>
              </div>
              <p className="mt-10 font-display text-title text-fg">{c.more.questions}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <LinkButton variant="secondary" href={href("/about")}>
                  {c.links.about}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/trust")}>
                  {c.links.trust}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/faq")}>
                  {c.links.faq}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/regulation")}>
                  {c.links.regulation}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/proof")}>
                  {c.links.proof}
                </LinkButton>
              </div>
            </Reveal>
          </section>
        </div>
      </Continuation>
    </div>
  );
}
