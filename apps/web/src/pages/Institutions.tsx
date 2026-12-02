import { useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { scrollToId } from "../scene/motion";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { useTheme } from "../theme-provider";
import {
  Badge,
  Card,
  EmptyState,
  Hash,
  Inline,
  inputClass,
  LinkButton,
  Loading,
  stateTone,
  TableWrap,
  TD,
  TH,
  Unavailable,
} from "../ui";
import { CastScene } from "./institutions/CastScene";
import { IN } from "./institutions/copy";
import { type Institutions, type InstRow, useInstitutions } from "./institutions/data";

/**
 * Institutions (/institutions). Template "Cast and Render" on top: a clip the scroll scrubs, with three panels, one for each
 * institution of the demo world and one for the regulator. Below it the real directory: a plain, searchable list (name, role,
 * jurisdiction, status; every entry is labelled fictional) and one card for each of the three. The data is `/api/world` and the
 * regulator's access log; on the static site, which has no node, the names are the demo world's and everything else says so.
 */
export default function InstitutionsPage() {
  const { theme } = useTheme();
  const data = useInstitutions();
  return (
    <div>
      <CastScene rows={data.rows} />
      <Continuation id="institutions" skin="cast" seamFrom={theme === "light" ? "#f2f0ec" : "#101012"} wide>
        <div className="space-y-24 pt-6">
          <Directory data={data} />
          <Cards data={data} />
          <KeepGoing />
        </div>
      </Continuation>
    </div>
  );
}

const title = (parts: readonly string[]) => (
  <>
    <span className="tp-dim">{parts[0]}</span> {parts[1]}
  </>
);

function Directory({ data }: { data: Institutions }) {
  const { lang } = useI18n();
  const c = IN[lang];
  const [query, setQuery] = useState("");
  const role = (r: InstRow) => c.roles[r.id] ?? c.roleOther;
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data.rows;
    const t = IN[lang];
    return data.rows.filter((r) =>
      [
        r.name,
        r.legalName,
        t.roles[r.id] ?? t.roleOther,
        r.jurisdiction,
        r.town,
        r.status,
        r.openings === null ? null : t.openings(r.openings),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [data.rows, query, lang]);

  return (
    <section id="list" aria-labelledby="list-h">
      <SectionHead id="list-h" eyebrow={c.listEyebrow} title={title(c.listTitle)} lead={c.listLead} />
      <Reveal className="mt-8">
        <Card
          title={c.listEyebrow}
          right={
            <span className="flex flex-wrap justify-end gap-2">
              <Badge tone="simulated">{c.fictional}</Badge>
              <Badge tone={data.recorded ? "simulated" : "neutral"}>{data.recorded ? c.recorded : c.live}</Badge>
            </span>
          }
        >
          {data.recorded ? <p className="mb-4 max-w-3xl text-body-sm text-fg-muted">{c.recordedNote}</p> : null}
          {data.error ? <Inline tone="warning">{c.loadError}</Inline> : null}
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <label className="grid w-80 max-w-full gap-1 text-caption text-fg-muted">
              {c.searchLabel}
              <input
                type="search"
                className={inputClass}
                value={query}
                placeholder={c.searchPlaceholder}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <p role="status" className="pb-2 text-body-sm text-fg-muted">
              {c.shown(rows.length, data.rows.length)}
            </p>
          </div>
          <div className="mt-4">
            {data.loading ? (
              <Loading rows={3} />
            ) : rows.length === 0 ? (
              <EmptyState title={c.noMatch} />
            ) : (
              <>
                <div className="hidden sm:block">
                  <TableWrap label={c.listEyebrow}>
                    <table className="w-full min-w-[42rem] text-left text-body-sm">
                      <thead>
                        <tr className="border-b border-line">
                          {c.heads.map((h) => (
                            <th key={h} scope="col" className={TH}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id} className="border-b border-line last:border-b-0">
                            <td className={TD}>
                              <NameLink r={r} />
                            </td>
                            <td className={`${TD} text-fg-muted`}>{role(r)}</td>
                            <td className={`${TD} text-fg-muted`}>
                              <Place r={r} />
                            </td>
                            <td className={TD}>
                              <Status r={r} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                </div>
                <ul aria-label={c.listEyebrow} className="grid gap-3 sm:hidden">
                  {rows.map((r) => (
                    <li key={r.id} className="rounded-md border border-line bg-raised p-3 text-body-sm">
                      <NameLink r={r} />
                      <p className="mt-1 text-fg-muted">
                        {role(r)}
                        {r.jurisdiction ? (
                          <>
                            {" · "}
                            <Place r={r} />
                          </>
                        ) : null}
                      </p>
                      <div className="mt-2">
                        <Status r={r} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </Card>
      </Reveal>
    </section>
  );
}

function NameLink({ r }: { r: InstRow }) {
  return (
    <a
      href={`${href("/institutions")}#${r.slug}`}
      onClick={(e) => {
        e.preventDefault();
        scrollToId(r.slug);
      }}
      className="tp-tap font-medium text-link underline underline-offset-2 [overflow-wrap:anywhere] hover:text-link-hover"
    >
      {r.name}
    </a>
  );
}

function Place({ r }: { r: InstRow }) {
  return r.jurisdiction ? [r.town, r.jurisdiction].filter(Boolean).join(", ") : <Unavailable />;
}

function Status({ r }: { r: InstRow }) {
  const { lang } = useI18n();
  const c = IN[lang];
  if (r.kind === "regulator") {
    return r.openings === null ? <Unavailable /> : <Badge tone="neutral">{c.openings(r.openings)}</Badge>;
  }
  return r.status ? <Badge tone={stateTone(r.status)}>{r.status}</Badge> : <Unavailable />;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-caption text-fg-subtle sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 text-fg [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}

function Cards({ data }: { data: Institutions }) {
  const { lang } = useI18n();
  const c = IN[lang];
  return (
    <section aria-labelledby="cards-h">
      <SectionHead id="cards-h" eyebrow={c.cardsEyebrow} title={title(c.cardsTitle)} lead={c.cardsLead} />
      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        {data.rows.map((r, i) => (
          <Reveal key={r.id} delay={i * 80} className="h-full">
            <div id={r.slug} className="h-full">
              <InstitutionCard r={r} recorded={data.recorded} />
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function InstitutionCard({ r, recorded }: { r: InstRow; recorded: boolean }) {
  const { lang } = useI18n();
  const c = IN[lang];
  const when = (at: string) =>
    new Date(at).toLocaleString(lang === "ko" ? "ko-KR" : "en-GB", { dateStyle: "short", timeStyle: "medium" });
  return (
    <Card title={r.display} right={<Badge tone="simulated">{c.fictional}</Badge>} className="h-full">
      <p className="text-body-sm text-fg-muted">{c.about[r.id] ?? c.aboutOther}</p>
      <dl className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm sm:grid-cols-[auto_minmax(0,1fr)]">
        <Fact label={c.heads[0]}>{r.name}</Fact>
        <Fact label={c.heads[1]}>{c.roles[r.id] ?? c.roleOther}</Fact>
        {r.kind === "institution" ? (
          <>
            <Fact label={c.facts.legal}>{r.legalName ?? <Unavailable />}</Fact>
            <Fact label={c.facts.seat}>{r.town ?? <Unavailable />}</Fact>
            <Fact label={c.facts.jurisdiction}>{r.jurisdiction ?? <Unavailable />}</Fact>
            <Fact label={c.facts.lei}>
              {r.lei ? <span className="font-mono text-code">{r.lei}</span> : <Unavailable />}
            </Fact>
            <Fact label={c.facts.risk}>
              {r.riskTier ? <Badge tone="neutral">{r.riskTier}</Badge> : <Unavailable />}
            </Fact>
            <Fact label={c.facts.status}>
              {r.status ? <Badge tone={stateTone(r.status)}>{r.status}</Badge> : <Unavailable />}
            </Fact>
            <Fact label={c.facts.signer}>{r.signer ? <Hash value={r.signer} /> : <Unavailable />}</Fact>
          </>
        ) : (
          <>
            <Fact label={c.facts.opened}>{r.openings === null ? <Unavailable /> : r.openings}</Fact>
            <Fact label={c.facts.last}>
              {r.lastOpening ? <time dateTime={r.lastOpening}>{when(r.lastOpening)}</time> : <Unavailable />}
            </Fact>
          </>
        )}
      </dl>
      {r.kind === "institution" ? (
        <div className="mt-5">
          <h3 className="text-caption font-semibold text-fg-subtle">{c.facts.customers}</h3>
          {r.customers.length === 0 ? (
            <p className="mt-1 text-body-sm text-fg-muted">{recorded ? <Unavailable /> : c.facts.noCustomers}</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {r.customers.map((a) => (
                <li key={a.id} className="rounded-md border border-line bg-raised px-3 py-2 text-body-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={href(`/agents/${a.id}`)}
                      className="min-w-0 font-medium text-link underline underline-offset-2 [overflow-wrap:anywhere] hover:text-link-hover"
                      aria-label={c.agentLink(a.name)}
                    >
                      {a.name}
                    </a>
                    {a.status ? <Badge tone={stateTone(a.status)}>{a.status}</Badge> : null}
                  </div>
                  <p className="mt-0.5 text-caption text-fg-muted">
                    {a.role === "payer" ? c.buyer : c.seller} · {a.principal}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-5">
          <LinkButton variant="secondary" pill href={href("/compliance?tab=REGULATOR")}>
            {c.regulatorLink}
          </LinkButton>
        </div>
      )}
    </Card>
  );
}

function KeepGoing() {
  const { lang } = useI18n();
  const c = IN[lang];
  return (
    <Reveal>
      <section aria-labelledby="keep-h">
        <h2 id="keep-h" className="font-display text-title text-fg">
          {c.keepGoing}
        </h2>
        <p className="mt-1 text-body-sm text-fg-muted">{c.keepLead}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <LinkButton variant="primary" pill href={href("/agents")}>
            {c.linkAgents}
          </LinkButton>
          <LinkButton variant="secondary" pill href={href("/compliance")}>
            {c.linkCompliance}
          </LinkButton>
          <LinkButton variant="secondary" pill href={href("/how-it-works")}>
            {c.linkHow}
          </LinkButton>
        </div>
      </section>
    </Reveal>
  );
}
