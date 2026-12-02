import { Anchor, FileSignature, type LucideIcon, ScanSearch } from "lucide-react";
import { STATIC, useJson } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Badge, Card, Ic, Inline, KpiTile, LinkButton, Loading, Panel, TableWrap, TD, TH } from "../ui";
import { AB } from "./about/copy";
import { StairScene } from "./about/StairScene";
import { PR } from "./proof/copy";

type Snapshot = { generatedAt: string; mode: string; counters: Record<string, number> };

/**
 * The counters of the proof snapshot, as a strip. They are read, never typed in: the live node's /api/proof, or on the static
 * site the recorded proof.json, which says so. The labels, the "recorded" and "live" words and the load error are Proof's own,
 * so the two pages cannot disagree.
 */
function Counters() {
  const { lang } = useI18n();
  const c = AB[lang].counters;
  const pr = PR[lang];
  const proof = useJson<Snapshot>(STATIC ? "./proof.json" : "/api/proof", STATIC ? undefined : 10_000);
  const p = proof.data;
  return (
    <section id="counters" aria-labelledby="ac-counters-h">
      <SectionHead
        id="ac-counters-h"
        eyebrow={c.eyebrow}
        title={
          <>
            {c.title[0]} <span className="ac-acc">{c.title[1]}</span>
          </>
        }
        lead={c.lead}
      />
      <Reveal className="mt-5 flex flex-wrap items-center gap-2">
        <Badge tone="neutral" icon={false}>
          {STATIC ? pr.recorded : pr.live}
        </Badge>
        {p && <Badge tone={p.mode.startsWith("live") ? "real" : "simulated"}>{p.mode}</Badge>}
        {p && (
          <span className="tp-num text-caption text-fg-muted">
            {pr.generated} {p.generatedAt}
          </span>
        )}
      </Reveal>
      <div className="mt-6">
        {!p ? (
          proof.error ? (
            <Inline tone="warning">{`${pr.loadError} (${proof.error}).`}</Inline>
          ) : (
            <Loading rows={2} />
          )
        ) : (
          <Reveal>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(p.counters).map(([k, v]) => (
                <KpiTile key={k} value={v} label={pr.counterLabels[k] ?? k} />
              ))}
            </div>
          </Reveal>
        )}
      </div>
    </section>
  );
}

/**
 * About (/about). Template "Targo Hero + About" on top, in full: a staircase headline over a cinematic render, and the about
 * block with a second render tinted violet. Below it the page that was here before, kept: what TravelPass is, the six
 * Know-Your-Agent questions with their live answers, how it works, what is new, the roadmap and the honest scope, now with a
 * strip of counters read from the proof snapshot and the way on to Proof and Trust. The English is the old page word for word
 * (the e2e test pins its heading); the Korean is a draft. On the static site this is the landing route.
 */
export default function About() {
  const { t, lang } = useI18n();
  const c = AB[lang];
  const i = c.intro;
  const trust: [LucideIcon, string][] = [
    [ScanSearch, t("trustScreened")],
    [FileSignature, t("trustCosigned")],
    [Anchor, t("trustAnchored")],
  ];
  return (
    <div>
      <StairScene />
      <Continuation id="evidence" skin="stair" seamFrom="var(--ab-ground-2)">
        <div className="space-y-16 pt-6">
          <Counters />

          <Reveal>
            <section aria-labelledby="ac-intro-h" className="tp-hero rounded-2xl border border-line p-6 md:p-10">
              <div className="text-overline font-semibold uppercase text-primary-fg">{i.eyebrow}</div>
              <h2 id="ac-intro-h" className="ac-title mt-3 max-w-4xl text-h1 text-fg md:text-display">
                {i.title[0]}
                <span className="text-primary-fg">{i.title[1]}</span>
                {i.title[2]}
              </h2>
              <p className="mt-4 max-w-3xl text-body-lg text-fg-muted">{i.lede}</p>
              <p className="mt-3 max-w-3xl text-fg-muted">{i.rule}</p>
              <ul className="mt-6 flex flex-wrap items-center gap-y-2 font-display text-body-sm font-medium text-fg">
                {trust.map(([icon, label], n) => (
                  <li
                    key={label}
                    className={`flex items-center gap-2 ${n > 0 ? "ml-4 border-l border-line-strong pl-4" : ""}`}
                  >
                    <Ic icon={icon} className="text-verified" />
                    {label}
                  </li>
                ))}
              </ul>
              <div className="mt-6 flex flex-wrap gap-3">
                <LinkButton variant="primary" size="lg" href={href("/proof")}>
                  {i.proof}
                </LinkButton>
                <LinkButton size="lg" variant="outline" external href="https://dorahacks.io/build/51746">
                  {i.buidl}
                </LinkButton>
                <LinkButton size="lg" variant="outline" external href="https://github.com/agdanish/travelpass-public">
                  {i.source}
                </LinkButton>
              </div>
            </section>
          </Reveal>

          <Reveal>
            <Card title={c.questions.title}>
              <TableWrap label={c.questions.label}>
                <table className="w-full min-w-[40rem] text-left text-body-sm">
                  <thead className="sr-only">
                    <tr>
                      {c.questions.heads.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {c.questions.rows.map(([q, a, d]) => (
                      <tr key={q} className="border-b border-line last:border-b-0">
                        <td className={`${TD} w-56 font-medium text-fg`}>{q}</td>
                        <td className={`${TD} text-fg-muted`}>{a}</td>
                        <td className={`${TD} whitespace-nowrap text-caption text-primary-fg`}>{d}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          </Reveal>

          <Reveal>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title={c.how.title}>
                <ol className="space-y-3 text-body-sm text-fg-muted">
                  {c.how.steps.map((s, n) => (
                    <li key={s} className="flex gap-3">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-caption font-semibold text-primary-fg"
                      >
                        {n + 1}
                      </span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
              </Card>
              <Card title={c.fresh.title}>
                <TableWrap label={c.fresh.title}>
                  <table className="w-full min-w-[30rem] text-left text-body-sm">
                    <thead>
                      <tr className="border-b border-line">
                        <th className={TH}>
                          <span className="sr-only">{c.fresh.aspect}</span>
                        </th>
                        <th className={TH}>{c.fresh.typical}</th>
                        <th className={TH}>{c.fresh.ours}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.fresh.rows.map(([k, a, b]) => (
                        <tr key={k} className="border-b border-line last:border-b-0">
                          <td className={`${TD} font-medium text-fg`}>{k}</td>
                          <td className={`${TD} text-fg-muted`}>{a}</td>
                          <td className={`${TD} text-fg`}>{b}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </Card>
            </div>
          </Reveal>

          <Reveal>
            <Card title={c.roadmap.title}>
              <div className="grid gap-3 md:grid-cols-3">
                {c.roadmap.items.map(([h, b]) => (
                  <Panel key={h}>
                    <h3 className="font-display text-title text-fg">{h}</h3>
                    <p className="mt-1 text-body-sm text-fg-muted">{b}</p>
                  </Panel>
                ))}
              </div>
            </Card>
          </Reveal>

          <Reveal>
            <Card title={c.scope.title}>
              <p className="text-body-sm text-fg-muted">{c.scope.text}</p>
            </Card>
          </Reveal>

          <Reveal>
            <section aria-labelledby="ac-keep-h">
              <h2 id="ac-keep-h" className="font-display text-title text-fg">
                {c.keep.title}
              </h2>
              <p className="mt-1 max-w-2xl text-body-sm text-fg-muted">{c.keep.lead}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <LinkButton variant="primary" href={href("/proof")}>
                  {t("proofLink")}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/trust")}>
                  {t("trust")}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/how-it-works")}>
                  {t("howItWorks")}
                </LinkButton>
                <LinkButton variant="secondary" href={href("/faq")}>
                  {t("faq")}
                </LinkButton>
              </div>
            </section>
          </Reveal>
        </div>
      </Continuation>
    </div>
  );
}
