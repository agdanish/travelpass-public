import { ExternalLink, Info, TriangleAlert } from "lucide-react";
import { STATIC } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { scrollToId } from "../scene/motion";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Badge, Card, Ic, LinkButton, Panel, Rich } from "../ui";
import { type Cell, type Point, type Ref, RG, SOURCES } from "./regulation/copy";
import { SignalScene } from "./regulation/SignalScene";

type Lang = "en" | "ko";

/** Numbered source marks after a fact: each one jumps to its entry in the list of sources at the end of the page. */
function Refs({ ids, lang }: { ids?: Ref[]; lang: Lang }) {
  if (!ids?.length) return null;
  const word = RG[lang].sourceWord;
  const here = href("/regulation");
  return (
    <span className="ml-1 whitespace-nowrap">
      {ids.map((id) => {
        const s = SOURCES.find((x) => x.id === id);
        if (!s) return null;
        return (
          <a
            key={id}
            href={`${here}#src-${id}`}
            onClick={(e) => {
              e.preventDefault();
              scrollToId(`src-${id}`);
            }}
            aria-label={`${word} ${s.n}: ${s.by[lang]}`}
            className="tp-inline inline-flex min-h-6 min-w-6 items-center justify-center text-caption text-link underline underline-offset-2 hover:text-link-hover"
          >
            [{s.n}]
          </a>
        );
      })}
    </span>
  );
}

function Fact({ p, lang }: { p: Point | Cell; lang: Lang }) {
  return (
    <>
      <Rich text={p.t} />
      <Refs ids={p.r} lang={lang} />
    </>
  );
}

/**
 * Regulation map (/regulation). Template "Data Signal" on top: a cinematic video with the headline at the bottom left and the
 * two jurisdictions as glass cards at the bottom right. Below it, the real map: the two rules side by side, one card per rule
 * (what it asks, with numbered sources, and how the demo answers it) and the list of sources. Korea's zero threshold is marked
 * "approved, not yet enforced" because that is what the sources say. All of it is static text (the facts were checked on
 * 2026-11-25; the TravelPass side is read from the code), so the live site and the static site show the same page.
 */
export default function RegulationPage() {
  const { lang, t } = useI18n();
  const c = RG[lang];
  const title = (parts: readonly string[]) => (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
  const jurisdictions = [c.kr, c.hk];
  return (
    <div>
      <SignalScene />
      <Continuation id="rules" skin="signal" seamFrom="#000" wide>
        <div className="space-y-24 pt-6">
          <section aria-labelledby="glance-h">
            <SectionHead id="glance-h" eyebrow={c.glanceEyebrow} title={title(c.glanceTitle)} lead={c.glanceLead} />
            <Reveal className="mt-6">
              <div role="note" className="flex gap-3 rounded-lg border border-warning-line bg-warning-bg p-4">
                <Ic icon={TriangleAlert} size={20} className="mt-0.5 shrink-0 text-warning" />
                <div>
                  <p className="text-body-sm font-medium text-fg">{c.noteTitle}</p>
                  <p className="mt-1 text-body-sm text-fg-muted">{c.note}</p>
                </div>
              </div>
            </Reveal>
            <div className="mt-6 space-y-4">
              {c.glance.map(([label, ...cells], k) => (
                <Reveal key={label} delay={k * 60}>
                  <Card title={label}>
                    <dl className="grid gap-5 lg:grid-cols-3">
                      {cells.map((cell, i) => (
                        <div key={c.glanceHead[i]} className="min-w-0">
                          <dt className="text-overline uppercase text-fg-subtle">{c.glanceHead[i]}</dt>
                          <dd className="m-0 mt-1 text-body-sm text-fg-muted">
                            <Fact p={cell} lang={lang} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </Card>
                </Reveal>
              ))}
            </div>
          </section>

          <section aria-labelledby="jur-h">
            <SectionHead id="jur-h" eyebrow={c.jurEyebrow} title={title(c.jurTitle)} lead={c.jurLead} />
            <div className="mt-8 grid gap-4 xl:grid-cols-2">
              {jurisdictions.map((j, k) => (
                <div key={j.id} id={j.id} className="min-w-0">
                  <Reveal delay={k * 80} className="h-full">
                    <Card title={j.title} className="h-full">
                      <div className="flex flex-wrap gap-1.5">
                        {j.badges.map((b) => (
                          <Badge key={b.t} tone={b.tone}>
                            {b.t}
                          </Badge>
                        ))}
                      </div>
                      <h3 className="mt-5 text-overline uppercase text-fg-subtle">{c.whatTitle}</h3>
                      <ul className="mt-2 list-disc space-y-3 pl-5 text-body-sm text-fg-muted marker:text-fg-subtle">
                        {j.what.map((p) => (
                          <li key={p.t}>
                            <Fact p={p} lang={lang} />
                          </li>
                        ))}
                      </ul>
                      <h3 className="mt-6 text-overline uppercase text-fg-subtle">{c.howTitle}</h3>
                      <Panel className="mt-2">
                        <ul className="list-disc space-y-3 pl-5 text-body-sm text-fg marker:text-fg-subtle">
                          {j.how.map((t) => (
                            <li key={t}>
                              <Rich text={t} />
                            </li>
                          ))}
                        </ul>
                      </Panel>
                      <h3 className="mt-6 text-overline uppercase text-fg-subtle">{c.notTitle}</h3>
                      <p className="mt-2 flex gap-2 text-body-sm text-fg-muted">
                        <Ic icon={Info} size={16} className="mt-0.5 shrink-0 text-fg-subtle" />
                        <span>
                          <Rich text={j.not} />
                        </span>
                      </p>
                    </Card>
                  </Reveal>
                </div>
              ))}
            </div>
          </section>

          <section id="sources" aria-labelledby="src-h">
            <SectionHead id="src-h" eyebrow={c.srcEyebrow} title={title(c.srcTitle)} lead={c.srcLead} />
            <Reveal className="mt-8">
              <Card title={c.srcEyebrow}>
                <ol className="divide-y divide-line">
                  {SOURCES.map((s) => (
                    <li key={s.id} id={`src-${s.id}`} className="flex gap-4 py-4 first:pt-0 last:pb-0">
                      <span className="w-7 shrink-0 font-mono text-code text-fg-subtle">[{s.n}]</span>
                      <div className="min-w-0">
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-start gap-1.5 text-body-sm font-medium text-link underline underline-offset-2 hover:text-link-hover"
                        >
                          <span className="wrap-anywhere">{s.title[lang]}</span>
                          <Ic icon={ExternalLink} size={14} className="mt-1 shrink-0" />
                          <span className="sr-only">({c.newTab})</span>
                        </a>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-fg-muted">
                          <span>{s.by[lang]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{s.date[lang]}</span>
                          <Badge tone="neutral" icon={false}>
                            {c.kinds[s.kind]}
                          </Badge>
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>
            </Reveal>
          </section>

          <Reveal>
            <section aria-labelledby="keep-h">
              <h2 id="keep-h" className="font-display text-title text-fg">
                {c.keepGoing}
              </h2>
              <p className="mt-1 text-body-sm text-fg-muted">{c.keepLead}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <LinkButton variant="primary" pill href={href("/app")}>
                  {STATIC ? t("runRecorded") : c.linkRun}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/trust")}>
                  {c.linkTrust}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/developers")}>
                  {c.linkDevelopers}
                </LinkButton>
              </div>
            </section>
          </Reveal>
        </div>
      </Continuation>
    </div>
  );
}
