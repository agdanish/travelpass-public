import { useI18n } from "../i18n";
import { href } from "../router";
import { scrollToId } from "../scene/motion";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Card, CodeBlock, LinkButton, Rich, TableWrap, TD, TH } from "../ui";
import {
  CARD_CODE,
  CARD_FETCH,
  CARD_JSON,
  CHECKS,
  HSP_CLIENT,
  LIVE,
  MANDATE_JSON,
  MANDATE_TYPES,
  MANDATE_USE,
  QUICKSTART,
} from "./developers/code";
import { DV } from "./developers/copy";
import { VoiceScene } from "./developers/VoiceScene";

/** A table with a visible header row, inside a labelled scroll region. Cells may carry `code` spans. */
function Grid({ label, head, rows }: { label: string; head: string[]; rows: string[][] }) {
  return (
    <TableWrap label={label}>
      <table className="w-full min-w-[40rem] text-left text-body-sm">
        <thead>
          <tr className="border-b border-line">
            {head.map((h) => (
              <th key={h} scope="col" className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-b border-line last:border-b-0">
              {r.map((cell, i) => (
                <td key={`${r[0]}:${head[i]}`} className={`${TD} ${i === 0 ? "font-medium text-fg" : "text-fg-muted"}`}>
                  <Rich text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

/**
 * Developers (/developers). Template "Vocari" on top: a talking dot-matrix equaliser behind a silhouette, with two small cards
 * (copy the quickstart command, walk through the four institution messages). Below it, the real material in the order a developer
 * needs it: the quickstart, the Agent Card, the A2A messages, the HSP tools, the mandate and the node's HTTP surface. Every sample
 * is taken from this repository (see developers/code.ts); values that differ per deployment are shown as <placeholders>.
 */
export default function DevelopersPage() {
  const { lang } = useI18n();
  const c = DV[lang];
  const title = (parts: readonly string[]) => (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
  const here = href("/developers");
  return (
    <div>
      <VoiceScene />
      <Continuation id="index" skin="dev" seamFrom="#080418" wide>
        <div className="space-y-24 pt-6">
          <nav aria-label={c.indexLabel}>
            <ul className="flex flex-wrap gap-2">
              {c.sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`${here}#${s.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      scrollToId(s.id);
                    }}
                    className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-4 text-body-sm text-fg transition-colors duration-150 hover:bg-hover"
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <section id="quickstart" aria-labelledby="quickstart-h">
            <SectionHead id="quickstart-h" eyebrow={c.qEyebrow} title={title(c.qTitle)} lead={c.qLead} />
            <p className="mt-4 max-w-3xl text-body-sm text-fg-muted">
              <Rich text={c.qNeeds} />
            </p>
            <Reveal className="mt-6">
              <div className="grid gap-4 lg:grid-cols-2">
                <CodeBlock title={c.qTitleRun} lang="bash" code={QUICKSTART} />
                <CodeBlock title={c.qTitleChecks} lang="bash" code={CHECKS} />
              </div>
            </Reveal>
            <Reveal className="mt-4">
              <Card title={c.qLiveTitle}>
                <p className="mb-4 max-w-3xl text-body-sm text-fg-muted">{c.qLive}</p>
                <CodeBlock title={c.qTitleLive} lang="bash" code={LIVE} />
              </Card>
            </Reveal>
          </section>

          <section id="agent-card" aria-labelledby="agent-card-h">
            <SectionHead id="agent-card-h" eyebrow={c.cEyebrow} title={title(c.cTitle)} lead={c.cLead} />
            <Reveal className="mt-6">
              <Card title={c.cEyebrow}>
                <dl className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-x-8">
                  {c.cFacts.map(([term, text]) => (
                    <div key={term} className="md:contents">
                      <dt className="text-body-sm font-medium text-fg">{term}</dt>
                      <dd className="m-0 mt-1 text-body-sm text-fg-muted md:mt-0">
                        <Rich text={text} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </Reveal>
            <Reveal className="mt-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <CodeBlock title={c.cTitleFetch} lang="bash" code={CARD_FETCH} />
                <CodeBlock title={c.cTitleClient} lang="ts" code={CARD_CODE} />
              </div>
            </Reveal>
            <Reveal className="mt-4">
              <CodeBlock title={c.cTitleJson} lang="json" code={CARD_JSON} />
              <p className="mt-2 text-caption text-fg-muted">{c.cNote}</p>
            </Reveal>
          </section>

          <section id="messages" aria-labelledby="messages-h">
            <SectionHead id="messages-h" eyebrow={c.mEyebrow} title={title(c.mTitle)} lead={c.mLead} />
            <Reveal className="mt-6">
              <Card title={c.mAgentsTitle}>
                <Grid label={c.mAgentsTitle} head={c.mAgentsHead} rows={c.mAgents} />
              </Card>
            </Reveal>
            <Reveal className="mt-4">
              <Card title={c.mInstTitle}>
                <p className="mb-3 max-w-3xl text-body-sm text-fg-muted">
                  <Rich text={c.mInstLead} />
                </p>
                <Grid label={c.mInstTitle} head={c.mInstHead} rows={c.mInst} />
              </Card>
            </Reveal>
          </section>

          <section id="mcp" aria-labelledby="mcp-h">
            <SectionHead id="mcp-h" eyebrow={c.tEyebrow} title={title(c.tTitle)} lead={c.tLead} />
            <Reveal className="mt-6">
              <Card title={c.tEyebrow}>
                <Grid label={c.tEyebrow} head={c.tHead} rows={c.tools} />
              </Card>
            </Reveal>
            <Reveal className="mt-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title={c.tRulesTitle}>
                  <ul className="list-disc space-y-2 pl-5 text-body-sm text-fg-muted marker:text-fg-subtle">
                    {c.tRules.map((rule) => (
                      <li key={rule}>
                        <Rich text={rule} />
                      </li>
                    ))}
                  </ul>
                </Card>
                <CodeBlock title={c.tTitleClient} lang="ts" code={HSP_CLIENT} />
              </div>
            </Reveal>
          </section>

          <section id="mandate" aria-labelledby="mandate-h">
            <SectionHead id="mandate-h" eyebrow={c.dEyebrow} title={title(c.dTitle)} lead={c.dLead} />
            <Reveal className="mt-6">
              <div className="grid gap-4 lg:grid-cols-2">
                <CodeBlock title={c.dTitleTypes} lang="ts" code={MANDATE_TYPES} />
                <CodeBlock title={c.dTitleJson} lang="json" code={MANDATE_JSON} />
              </div>
            </Reveal>
            <Reveal className="mt-4">
              <CodeBlock title={c.dTitleUse} lang="ts" code={MANDATE_USE} />
            </Reveal>
            <Reveal className="mt-4">
              <Card title={<Rich text={c.dChecksTitle} />}>
                <Grid label={c.dChecksTitle.replaceAll("`", "")} head={c.dChecksHead} rows={c.dChecks} />
              </Card>
            </Reveal>
          </section>

          <section id="api" aria-labelledby="api-h">
            <SectionHead id="api-h" eyebrow={c.aEyebrow} title={title(c.aTitle)} lead={c.aLead} />
            <Reveal className="mt-6">
              <Card title={c.aEyebrow}>
                <Grid label={c.aEyebrow} head={c.aHead} rows={c.api} />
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
                <LinkButton variant="primary" pill href={href("/use-cases")}>
                  {c.linkStatuses}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/trust")}>
                  {c.linkTrust}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/proof")}>
                  {c.linkProof}
                </LinkButton>
              </div>
            </section>
          </Reveal>
        </div>
      </Continuation>
    </div>
  );
}
