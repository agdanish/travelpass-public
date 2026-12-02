import { ChevronRight } from "lucide-react";
import { STATIC } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Badge, Card, Ic, LinkButton, Rich, Tag } from "../ui";
import { UC } from "./usecases/copy";
import { GlobeScene } from "./usecases/GlobeScene";

/** The legend's columns (a header row on a wide screen, labelled blocks on a small one). */
const COLS = "grid gap-x-8 gap-y-3 lg:grid-cols-[11rem_minmax(0,1.35fr)_minmax(0,1fr)_9.5rem]";
const LABEL = "text-overline uppercase text-fg-subtle lg:sr-only";

/**
 * Statuses and use cases (/use-cases). Template "Vaultra" on top: a dotted globe rising into a black night, with the statuses
 * riding the light lines as glass chips. Below it, the legend (what each of the seven status words means, what it does not mean
 * and where to see it) and four stories from the fictional demo world told in those statuses. All of it is static text from the
 * design document, so the live site and the static site show the same page.
 */
export default function UseCasesPage() {
  const { lang, t } = useI18n();
  const c = UC[lang];
  const status = (id: string) => c.statuses.find((s) => s.id === id);
  const title = (parts: readonly string[]) => (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
  return (
    <div>
      <GlobeScene />
      <Continuation id="legend" skin="vault" seamFrom="#000" wide>
        <div className="space-y-24 pt-6">
          <section aria-labelledby="legend-h">
            <SectionHead id="legend-h" eyebrow={c.legendEyebrow} title={title(c.legendTitle)} lead={c.legendLead} />
            <Reveal className="mt-8">
              <div className="rounded-lg border border-line bg-surface">
                <div aria-hidden="true" className={`${COLS} hidden border-b border-line px-5 py-3 lg:grid`}>
                  {[c.colStatus, c.colMeans, c.colNot, c.colWhere].map((h) => (
                    <span key={h} className="text-overline uppercase text-fg-subtle">
                      {h}
                    </span>
                  ))}
                </div>
                <ol>
                  {c.statuses.map((s) => (
                    <li key={s.id} id={`status-${s.id}`} className={`${COLS} border-b border-line p-5 last:border-b-0`}>
                      <div>
                        <Badge tone={s.tone}>{s.label}</Badge>
                      </div>
                      <div>
                        <p className={LABEL}>{c.colMeans}</p>
                        <p className="mt-1 text-body-sm text-fg lg:mt-0">
                          <Rich text={s.means} />
                        </p>
                      </div>
                      <div>
                        <p className={LABEL}>{c.colNot}</p>
                        <p className="mt-1 text-body-sm text-fg-muted lg:mt-0">
                          <Rich text={s.not} />
                        </p>
                      </div>
                      <div>
                        <p className={LABEL}>{c.colWhere}</p>
                        <a
                          href={href(s.path)}
                          className="mt-1 inline-flex min-h-6 items-center text-body-sm text-link underline underline-offset-2 hover:text-link-hover lg:mt-0"
                        >
                          {s.where}
                        </a>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </Reveal>
          </section>

          <section id="stories" aria-labelledby="stories-h">
            <SectionHead id="stories-h" eyebrow={c.storiesEyebrow} title={title(c.storiesTitle)} lead={c.storiesLead} />
            <ul className="mt-8 grid gap-4 md:grid-cols-2">
              {c.cases.map((u, k) => (
                <li key={u.id}>
                  <Reveal delay={(k % 2) * 80} className="h-full">
                    <Card title={u.title} right={<Tag>{c.fictional}</Tag>} className="h-full">
                      <p className="text-body-sm text-fg-muted">
                        <Rich text={u.story} />
                      </p>
                      <div className="mt-4">
                        <p className="text-overline uppercase text-fg-subtle">{c.sequence}</p>
                        <ol className="mt-2 flex flex-wrap items-center gap-1.5">
                          {u.steps.map((id, i) => {
                            const s = status(id);
                            if (!s) return null;
                            return (
                              // biome-ignore lint/suspicious/noArrayIndexKey: the same status can appear twice in a sequence
                              <li key={`${id}-${i}`} className="flex items-center gap-1.5">
                                {i > 0 ? <Ic icon={ChevronRight} size={14} className="text-fg-subtle" /> : null}
                                <Badge tone={s.tone}>{s.label}</Badge>
                              </li>
                            );
                          })}
                        </ol>
                        <p className="mt-2 text-caption text-fg-muted">{u.note}</p>
                      </div>
                      <div className="mt-5">
                        <LinkButton variant="secondary" pill href={href(u.path)}>
                          {STATIC && u.path === "/app" ? t("runRecorded") : u.link}
                        </LinkButton>
                      </div>
                    </Card>
                  </Reveal>
                </li>
              ))}
            </ul>
          </section>

          <Reveal>
            <section aria-labelledby="keep-h">
              <h2 id="keep-h" className="font-display text-title text-fg">
                {c.keepGoing}
              </h2>
              <p className="mt-1 text-body-sm text-fg-muted">{c.keepLead}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <LinkButton variant="primary" pill href={href("/proof")}>
                  {c.linkProof}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/faq")}>
                  {c.linkFaq}
                </LinkButton>
              </div>
            </section>
          </Reveal>
        </div>
      </Continuation>
    </div>
  );
}
