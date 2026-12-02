import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { usd6 } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { useTheme } from "../theme-provider";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Hash,
  inputClass,
  KpiTile,
  LinkButton,
  Loading,
  ProvenanceBadge,
  Rich,
  stateTone,
  TableWrap,
  TD,
  TH,
  Unavailable,
} from "../ui";
import { AU } from "./audit/copy";
import {
  type Audit,
  beltCards,
  download,
  eventsCsv,
  exportJson,
  filterEvents,
  recordsCsv,
  stamp,
  useAudit,
} from "./audit/data";
import { ScannerScene } from "./audit/ScannerScene";

const PAGE = 25;

/**
 * Audit log (/audit). Template "Scanner Comparison" on top: a belt of the latest log entries scanned into their JSON. Below it
 * the real log: every event of every flow the node has run, newest first, with a search and a scenario filter and a working
 * export (JSON or CSV) of exactly what is on screen; then the ledger records the same way. The export is made in the browser
 * from the data already loaded. On the static site (no node) the log lists the payments of the recorded proof snapshot.
 */
export default function AuditPage() {
  const { lang } = useI18n();
  const { theme } = useTheme();
  const c = AU[lang];
  const audit = useAudit();
  const cardsKey = audit.events
    .slice(0, 6)
    .map((e) => `${e.flowId}|${e.seq}|${e.state}`)
    .join(";");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `cardsKey` stands for the six latest events
  const cards = useMemo(() => beltCards(audit.events), [cardsKey]);
  const title = (parts: readonly string[]) => (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
  return (
    <div>
      <ScannerScene cards={cards} />
      <Continuation id="audit-log" skin="scanner" seamFrom={theme === "light" ? "#eef0f2" : "var(--tp-bg)"} wide>
        <div className="space-y-24 pt-6">
          <EventLog audit={audit} title={title} />
          <Records audit={audit} title={title} />
          <Reveal>
            <section aria-labelledby="keep-h">
              <h2 id="keep-h" className="font-display text-title text-fg">
                {c.keepGoing}
              </h2>
              <p className="mt-1 text-body-sm text-fg-muted">{c.keepLead}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <LinkButton variant="primary" pill href={href("/verify")}>
                  {c.linkVerify}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/compliance")}>
                  {c.linkCompliance}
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

type Titler = (parts: readonly string[]) => React.ReactNode;

function EventLog({ audit, title }: { audit: Audit; title: Titler }) {
  const { lang } = useI18n();
  const c = AU[lang];
  const [query, setQuery] = useState("");
  const [scenario, setScenario] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const scenarios = useMemo(() => [...new Set(audit.events.map((e) => e.scenario))].sort(), [audit.events]);
  const filtered = useMemo(() => filterEvents(audit.events, { query, scenario }), [audit.events, query, scenario]);
  const visible = filtered.slice(0, limit);
  const source = audit.recorded ? "recorded" : "live";
  const save = (kind: "json" | "csv") => {
    const name = `travelpass-audit-events-${stamp()}.${kind}`;
    if (kind === "json")
      download(name, "application/json", exportJson("events", filtered, source, { query, scenario }));
    else download(name, "text/csv", eventsCsv(filtered));
  };
  const local = (at: string) =>
    new Date(at).toLocaleString(lang === "ko" ? "ko-KR" : "en-GB", { dateStyle: "short", timeStyle: "medium" });

  return (
    <section id="events" aria-labelledby="log-h">
      <SectionHead id="log-h" eyebrow={c.logEyebrow} title={title(c.logTitle)} lead={c.logLead} />
      <Reveal className="mt-8">
        <Card
          title={c.logEyebrow}
          right={
            <span className="flex flex-wrap justify-end gap-2">
              <Badge tone="neutral">{audit.recorded ? c.recorded : c.live}</Badge>
              {audit.mode ? (
                <Badge tone={audit.mode.startsWith("live") ? "real" : "simulated"}>{audit.mode}</Badge>
              ) : null}
            </span>
          }
        >
          {audit.recorded ? (
            <p className="mb-4 max-w-3xl text-body-sm text-fg-muted">
              {c.recordedNote}
              {audit.generatedAt ? (
                <>
                  {" "}
                  {c.generated}: <time dateTime={audit.generatedAt}>{audit.generatedAt}</time>.
                </>
              ) : null}
            </p>
          ) : null}
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-caption text-fg-muted">
              {c.searchLabel}
              <input
                type="search"
                className={`${inputClass} w-72 max-w-full`}
                value={query}
                placeholder={c.searchPlaceholder}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE);
                }}
              />
            </label>
            <label className="grid gap-1 text-caption text-fg-muted">
              {c.scenarioLabel}
              <select
                className={`${inputClass} w-48 max-w-full`}
                value={scenario}
                onChange={(e) => {
                  setScenario(e.target.value);
                  setLimit(PAGE);
                }}
              >
                <option value="">{c.allScenarios}</option>
                {scenarios.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <p role="status" className="pb-2 text-body-sm text-fg-muted">
              {c.shown(filtered.length, audit.events.length)}
            </p>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                icon={Download}
                disabled={!filtered.length}
                onClick={() => save("json")}
              >
                {c.exportJson}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={Download}
                disabled={!filtered.length}
                onClick={() => save("csv")}
              >
                {c.exportCsv}
              </Button>
            </div>
          </div>
          <p className="mt-2 max-w-3xl text-caption text-fg-muted">{c.exportNote}</p>

          <div className="mt-4">
            {audit.status === "loading" ? (
              <Loading rows={4} />
            ) : audit.status === "error" ? (
              <EmptyState title={c.error.replaceAll("`", "")} />
            ) : audit.events.length === 0 ? (
              <EmptyState title={c.none} />
            ) : filtered.length === 0 ? (
              <EmptyState title={c.noMatch} />
            ) : (
              <>
                <TableWrap label={c.logEyebrow}>
                  <table className="w-full min-w-[56rem] text-left text-body-sm">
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
                      {visible.map((e) => (
                        <tr key={`${e.flowId}-${e.seq}`} className="border-b border-line last:border-b-0">
                          <td className={`${TD} tp-num whitespace-nowrap text-fg-muted`}>
                            {e.at ? (
                              <time dateTime={e.at} title={e.at}>
                                {local(e.at)}
                              </time>
                            ) : (
                              <Unavailable />
                            )}
                          </td>
                          <td className={`${TD} whitespace-nowrap`}>
                            <a
                              href={href(`/flows/${e.flowId}`)}
                              className="tp-tap font-mono text-code text-link underline underline-offset-2 hover:text-link-hover"
                            >
                              {e.flowId}
                            </a>
                            <span className="ml-1.5 text-caption text-fg-subtle">{e.scenario}</span>
                          </td>
                          <td className={`${TD} text-fg`}>
                            {e.title[lang]}
                            {e.detail ? (
                              <p className="mt-0.5 line-clamp-2 text-caption text-fg-muted">{e.detail}</p>
                            ) : null}
                          </td>
                          <td className={`${TD} text-fg-muted`}>
                            {e.actor}
                            <div className="mt-1">
                              <ProvenanceBadge data={e.data} lang={lang} />
                            </div>
                          </td>
                          <td className={TD}>
                            <Badge tone={stateTone(e.state)}>{e.state}</Badge>
                          </td>
                          <td className={TD}>
                            {e.proof?.txHash ? <Hash value={e.proof.txHash} url={e.proof.url} /> : <Unavailable />}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
                {filtered.length > visible.length ? (
                  <div className="mt-4">
                    <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
                      {c.more(filtered.length - visible.length)}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </Card>
      </Reveal>
    </section>
  );
}

function Records({ audit, title }: { audit: Audit; title: Titler }) {
  const { lang } = useI18n();
  const c = AU[lang];
  const rows = audit.records ?? [];
  const save = (kind: "json" | "csv") => {
    const name = `travelpass-audit-records-${stamp()}.${kind}`;
    if (kind === "json") download(name, "application/json", exportJson("records", rows, "live"));
    else download(name, "text/csv", recordsCsv(rows));
  };
  return (
    <section aria-labelledby="rec-h">
      <SectionHead
        id="rec-h"
        eyebrow={c.recEyebrow}
        title={title(c.recTitle)}
        lead={audit.recorded ? <Rich text={c.recRecordedLead} /> : c.recLead}
      />
      <Reveal className="mt-8">
        {audit.recorded ? (
          audit.counters ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              {Object.keys(c.counters).map((k) => (
                <KpiTile key={k} value={audit.counters?.[k]} label={c.counters[k]} />
              ))}
            </div>
          ) : (
            <EmptyState title={c.recNone} />
          )
        ) : (
          <Card
            title={c.recEyebrow}
            right={
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Download}
                  disabled={!rows.length}
                  onClick={() => save("json")}
                >
                  {c.exportJson}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Download}
                  disabled={!rows.length}
                  onClick={() => save("csv")}
                >
                  {c.exportCsv}
                </Button>
              </div>
            }
          >
            {audit.records === null ? (
              <Loading rows={3} />
            ) : rows.length === 0 ? (
              <EmptyState title={c.recNone} />
            ) : (
              <TableWrap label={c.recEyebrow}>
                <table className="w-full min-w-[56rem] text-left text-body-sm">
                  <thead>
                    <tr className="border-b border-line">
                      {c.recHeads.map((h) => (
                        <th key={h} scope="col" className={TH}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.recordId} className="border-b border-line last:border-b-0">
                        <td className={TD}>
                          <Hash value={r.recordId} />
                        </td>
                        <td className={TD}>
                          <Badge tone={stateTone(r.status)}>{r.status}</Badge>
                        </td>
                        <td className={`${TD} whitespace-nowrap text-fg-muted`}>
                          {r.originatorInstitution} → {r.beneficiaryInstitution}
                        </td>
                        <td className={`${TD} tp-num text-fg`}>{usd6(r.amountUsd6)}</td>
                        <td className={`${TD} text-fg-muted`}>
                          {r.reasonText?.[lang] ?? (r.reasonCode || <Unavailable />)}
                        </td>
                        <td className={TD}>
                          <div className="flex flex-col gap-1">
                            {r.txs.length === 0 ? <Unavailable /> : null}
                            {r.txs.map((t) => (
                              <span key={t.hash} className="flex items-center gap-1.5">
                                <span className="text-caption text-fg-subtle">{t.kind}</span>
                                <Hash value={t.hash} url={t.url} />
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>
        )}
      </Reveal>
    </section>
  );
}
