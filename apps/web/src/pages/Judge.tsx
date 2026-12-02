import { ArrowRight, ChevronDown, ChevronsDownUp, ChevronsUpDown, Download, RotateCcw } from "lucide-react";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { useMotion } from "../scene/motion";
import { Badge, Button, Card, Hash, Ic, Inline, LinkButton, Panel, TableWrap, TD, TH, Tick, type Tone } from "../ui";
import { type ArmResult, type Capability, type Category, categoryOf, REPORT, refused } from "./judge/compare";
import { JG, SCENARIO_NAMES } from "./judge/copy";
import { useAfterBuild, useStagedCount } from "./judge/defer";
import {
  addressUrl,
  CLASS_TONE,
  currentReleaseRecorded,
  type EvidenceEntry,
  type EvidenceItem,
  entryByKey,
  GROUPS,
  itemsOf,
  MANIFEST,
  mainnetEntries,
  mainnetEntry,
  recordedLiveRun,
  STATUS_TONE,
  txUrl,
} from "./judge/evidence";
import { FeatureTabs } from "./judge/FeatureTabs";
import { ST } from "./judge/story-copy";
import { type HeroFacts, TearHero } from "./judge/TearHero";
import { failingIds, TAMPERS, type Tamper, tamperBundle, type Verdict, verify } from "./judge/tamper";

const BUNDLE = `${import.meta.env.BASE_URL}proof-bundles/sandbox.json`;

const OUTCOME_TONE = (a: ArmResult): Tone =>
  refused(a) ? "refused" : a.outcome.startsWith("settled") ? "cleared" : "warning";
const CATEGORY_TONE: Record<Category, Tone> = {
  only: "verified",
  careful: "neutral",
  all: "neutral",
  evidence: "verified",
  none: "neutral",
};

/** The hash of the run's transaction of one kind, with its explorer link (null when the manifest has none). */
function txOf(
  e: EvidenceEntry | null,
  kind: EvidenceEntry["transactions"][number]["kind"],
): [string | null, string | null] {
  const t = e?.transactions.find((x) => x.kind === kind);
  return t ? [t.hash, txUrl(t.chainId, t.hash)] : [null, null];
}

/** The HSK mainnet slot, driven by the manifest's E09 entry: it stays visibly pending until that entry is recorded. */
function MainnetCard() {
  const { lang } = useI18n();
  const c = JG[lang];
  const l = c.live;
  const e = mainnetEntry();
  const status = e?.status ?? "pending";
  const pending = status === "pending";
  return (
    <Card
      className="jg-feature jg-glow"
      title={
        <span id="mainnet" className="scroll-mt-24">
          {l.mainnetTitle}
        </span>
      }
      right={
        <span data-evidence="mainnet">
          <Badge tone={pending ? "pending" : "verified"}>{pending ? c.labels.mainnet : c.labels.mainnetRecorded}</Badge>
        </span>
      }
    >
      <div className="grid gap-x-8 gap-y-3 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="min-w-0">
          <dl>
            <dt className="sr-only">{l.mainnetTitle}</dt>
            <dd className="font-display text-h3 text-fg" data-mainnet-status={status}>
              {pending ? l.mainnetStatus : c.ev.statuses[status]}
            </dd>
          </dl>
          <p className="mt-2 text-body-sm text-fg-muted [overflow-wrap:anywhere]">
            {pending ? l.mainnetBody : l.mainnetRecordedBody}
          </p>
        </div>
        {!pending && e && (
          <ul className="min-w-0 space-y-2 lg:border-l lg:border-line lg:pl-8">
            {mainnetEntries()
              .filter((x) => x.status !== "pending")
              .flatMap((x) => x.transactions)
              .map((t) => (
                <li key={t.hash} className="text-caption text-fg-muted">
                  {t.label}: <Hash value={t.hash} url={txUrl(t.chainId, t.hash)} n={8} />
                </li>
              ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function LiveEvidence() {
  const { lang } = useI18n();
  const c = JG[lang];
  const l = c.live;
  const run = recordedLiveRun();
  const ledger = run?.contracts.find((x) => /ledger/i.test(x.name));
  const [settlement, settlementUrl] = txOf(run, "settlement");
  const [attest, attestUrl] = txOf(run, "clearance");
  const [settle, settleUrl] = txOf(run, "countersigned-settlement");
  const rows: [string, string | null, string | null, string][] = [
    [l.settlement, settlement, settlementUrl, l.settlementNote],
    [l.attest, attest, attestUrl, l.attestNote],
    [l.settle, settle, settleUrl, l.settleNote],
    [l.ledger, ledger?.address ?? null, ledger ? addressUrl(ledger.chainId, ledger.address) : null, l.ledgerNote],
  ];
  // The run's proof result, from the entry of the same flow and class that records it.
  const proof = MANIFEST.items
    .flatMap((i) => i.entries)
    .find((e) => run && e.flowId === run.flowId && e.class === run.class && e.proof && e.proofVersion);
  return (
    <section id="live" aria-labelledby="jg-live-h" className="grid gap-4">
      <MainnetCard />
      <Card
        title={<span id="jg-live-h">{l.title}</span>}
        right={
          <span data-evidence="live">
            <Badge tone="real">{c.labels.live}</Badge>
          </span>
        }
      >
        <p className="text-body-sm text-fg-muted">{l.lead}</p>
        <dl className="mt-4 grid gap-x-8 gap-y-3 lg:grid-cols-2">
          {rows.map(([term, value, url, note]) => (
            <div key={term} className="grid gap-1 sm:grid-cols-[minmax(0,15rem)_1fr] sm:gap-3">
              <dt className="text-body-sm font-semibold text-fg">{term}</dt>
              <dd className="min-w-0">
                <Hash value={value} url={url} n={8} />
                <p className="text-caption text-fg-muted">{note}</p>
              </dd>
            </div>
          ))}
          <div className="grid gap-1 sm:grid-cols-[minmax(0,15rem)_1fr] sm:gap-3 lg:col-span-2">
            <dt className="text-body-sm font-semibold text-fg">{l.bundle}</dt>
            <dd className="text-caption text-fg-muted">
              {proof?.proof && proof.proofVersion
                ? `${l.bundleNote(proof.proof.checksPassed, proof.proof.checksTotal, proof.proofVersion)} `
                : ""}
              {currentReleaseRecorded() ? l.currentRecorded : l.currentPending}
            </dd>
          </div>
        </dl>
      </Card>
    </section>
  );
}

function EntryRow({ entry: e }: { entry: EvidenceEntry }) {
  const { lang } = useI18n();
  const v = JG[lang].ev;
  const meta = [
    e.releaseCommit ? `${v.commit} ${e.releaseCommit}` : "",
    e.executedAt ? `${v.run} ${e.executedAt.slice(0, 10)}` : "",
    e.network ?? "",
    e.flowId ? `${v.flow} ${e.flowId}` : "",
  ].filter(Boolean);
  const proof = e.proof
    ? [
        e.proofVersion ?? "",
        v.checks(e.proof.checksPassed, e.proof.checksTotal),
        e.proof.assurance ? `${v.assurance}: ${e.proof.assurance}` : v.noAssurance,
      ].filter(Boolean)
    : [];
  const facts = [
    e.hspStatus ? `HSP ${e.hspStatus}` : "",
    e.settlementAsset ? v.amount(e.settlementAsset.amountRaw, e.settlementAsset.symbol) : "",
    proof.join(", "),
    e.spendingAudit ? v.audit(e.spendingAudit.matched, e.spendingAudit.unexplained) : "",
  ].filter(Boolean);
  const artifacts = e.links.filter((x) => !/^https?:/i.test(x.href));
  return (
    <li
      className="jg-run grid gap-x-8 border-t border-line pt-3 first:border-0 first:pt-0 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]"
      data-entry={e.key}
      data-class={e.class}
      data-status={e.status}
    >
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span data-class-badge={e.class}>
            <Badge tone={CLASS_TONE[e.class]}>{v.classes[e.class]}</Badge>
          </span>
          <span data-status-badge={e.status}>
            <Badge tone={STATUS_TONE[e.status]}>{v.statuses[e.status]}</Badge>
          </span>
          <span className="text-body-sm font-semibold text-fg">{e.label}</span>
        </p>
        {meta.length > 0 && (
          <p className="mt-1 font-mono text-caption text-fg-subtle [overflow-wrap:anywhere]">{meta.join(" · ")}</p>
        )}
        {e.status === "pending" && <p className="mt-1 text-caption text-fg-muted">{v.nothing}</p>}
      </div>
      <div className="min-w-0">
        {(e.transactions.length > 0 || e.contracts.length > 0) && (
          <ul className="mt-2 space-y-1 lg:mt-0">
            {e.transactions.map((t) => (
              <li key={t.hash} className="text-caption text-fg-muted" data-tx={t.hash}>
                {t.label}: <Hash value={t.hash} url={txUrl(t.chainId, t.hash)} n={8} />
              </li>
            ))}
            {e.contracts.map((x) => (
              <li key={x.address} className="text-caption text-fg-muted">
                {x.name}: <Hash value={x.address} url={addressUrl(x.chainId, x.address)} n={8} />
              </li>
            ))}
          </ul>
        )}
        {facts.length > 0 && (
          <p
            className="mt-1 text-caption text-fg-muted [overflow-wrap:anywhere]"
            data-assurance={e.proof?.assurance ?? undefined}
          >
            {facts.join(" · ")}
          </p>
        )}
        {e.modelRun && <ModelRunOutcomes entry={e} />}
        {e.integritySha256 && (
          <p className="mt-1 font-mono text-caption text-fg-subtle [overflow-wrap:anywhere]">
            SHA-256 {e.integritySha256}
          </p>
        )}
        <details className="mt-2">
          <summary className="cursor-pointer text-caption font-semibold text-fg">{v.details}</summary>
          <div className="mt-1 space-y-1 text-caption text-fg-muted">
            <p>
              <strong>{v.scope}:</strong> {e.verificationScope}
            </p>
            {e.limitations.length > 0 && (
              <>
                <p>
                  <strong>{v.limitations}:</strong>
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  {e.limitations.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </>
            )}
            {artifacts.length > 0 && (
              <p className="[overflow-wrap:anywhere]">
                <strong>{v.artifacts}:</strong>{" "}
                {artifacts.map((x, k) => (
                  <span key={x.href}>
                    {k > 0 && ", "}
                    {x.label} (<code className="font-mono">{x.href}</code>)
                  </span>
                ))}
              </p>
            )}
          </div>
        </details>
      </div>
    </li>
  );
}

/** One date formatter per locale: constructing an Intl.DateTimeFormat per entry is the costly part of rendering a list. */
const RUN_DATE = new Map<string, Intl.DateTimeFormat>();
function runDate(locale: string): Intl.DateTimeFormat {
  let f = RUN_DATE.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    RUN_DATE.set(locale, f);
  }
  return f;
}

/** The recorded AI scenarios: what the model prioritised, which offer the engine selected, what the mandate policy decided. */
function ModelRunOutcomes({ entry: e }: { entry: EvidenceEntry }) {
  const { lang } = useI18n();
  const v = JG[lang].ev;
  const m = e.modelRun;
  if (!m) return null;
  const date = e.executedAt ? runDate(v.dateLocale).format(new Date(e.executedAt)) : "";
  // Name the model after the provider unless the label already spells it out (the local model's label does).
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9.]/g, "");
  const model = m.model && !norm(m.providerLabel).includes(norm(m.model)) ? ` ${m.model}` : "";
  return (
    <div className="mt-2">
      {e.class === "model-execution" && (
        <p data-genuine-run={m.provider}>
          <Badge tone="real">{`${v.genuineRun}: ${m.providerLabel}${model}, ${date}`}</Badge>
          <span className="ml-2 text-caption text-fg-subtle">{v.runs(m.runs)}</span>
        </p>
      )}
      <p className="mt-2 text-caption font-semibold text-fg">{v.scenariosLabel}</p>
      <ol className="mt-1 space-y-1">
        {m.scenarios.map((s) => (
          <li
            key={s.id}
            className="text-caption text-fg-muted [overflow-wrap:anywhere]"
            data-scenario={s.id}
            data-authorization={s.authorization}
          >
            <span className="font-semibold text-fg">
              {s.id} · {s.title}
            </span>
            : {v.priority} <code className="font-mono">{s.priority}</code> →{" "}
            {s.selectedOfferId ? (
              <>
                <code className="font-mono">{s.selectedOfferId}</code>
                {s.usd ? ` (${s.usd} USD)` : ""}
              </>
            ) : (
              v.noOffer
            )}{" "}
            →{" "}
            <Badge tone={s.authorization.startsWith("refused") ? "refused" : "cleared"} icon={false}>
              {s.authorization}
            </Badge>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * One claim of the register as an explorer row: identity, claim and the classes of its recorded entries stay on the row;
 * the entries (transactions, contracts, hashes, scope) open under it. Every entry stays in the document either way, so
 * search, deep links and machine checks see the whole register; rows never sit side by side, so no row waits for a taller
 * neighbour.
 */
function ItemRow({ item }: { item: EvidenceItem }) {
  const { lang } = useI18n();
  const v = JG[lang].ev;
  const classes = [...new Set(item.entries.map((e) => e.class))];
  return (
    <li data-item={item.id} className="jg-ev-row">
      <details className="group">
        <summary className="jg-ev-sum jg-glow">
          <span className="min-w-0">
            <h4 className="text-body font-semibold text-fg">
              {item.id} · {lang === "ko" ? item.titleKo : item.title}
            </h4>
            <span className="mt-0.5 block text-body-sm text-fg-muted">{lang === "ko" ? item.claimKo : item.claim}</span>
          </span>
          <span className="jg-ev-meta">
            {classes.map((k) => (
              <Badge key={k} tone={CLASS_TONE[k]}>
                {v.classes[k]}
              </Badge>
            ))}
            <span className="font-mono text-caption text-fg-subtle tabular-nums">{v.entries(item.entries.length)}</span>
          </span>
          <Ic icon={ChevronDown} size={20} className="jg-ev-chev text-fg-subtle" />
        </summary>
        <ul className="jg-ev-runs space-y-3">
          {item.entries.map((e) => (
            <EntryRow key={e.key} entry={e} />
          ))}
        </ul>
      </details>
    </li>
  );
}

/** Every claim E01–E18, grouped by the product sentence, each entry with its class and status badge. */
function EvidenceRegister() {
  const { lang } = useI18n();
  const v = JG[lang].ev;
  // About four fifths of the page's elements: built one group per task once the page is up (its section is skipped by
  // layout until it is near the viewport, so the anchors and sections below it do not move while it fills in).
  const shown = useStagedCount(GROUPS.length);
  const reg = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const runs = MANIFEST.items.reduce((n, i) => n + i.entries.length, 0);
  const toggleAll = () => {
    const open = !all;
    setAll(open);
    for (const d of reg.current?.querySelectorAll("details.group") ?? []) (d as HTMLDetailsElement).open = open;
  };
  return (
    <section id="evidence" aria-labelledby="jg-ev-h" className="jg-deferred jg-deferred-ev">
      <Card
        title={<span id="jg-ev-h">{v.title}</span>}
        right={
          <span className="font-mono text-caption text-fg-subtle">
            {v.updated} {MANIFEST.updatedAt}
          </span>
        }
      >
        <p className="text-body-sm text-fg-muted [overflow-wrap:anywhere]">{v.lead}</p>
        <p className="mt-2 text-body text-fg" data-testid="product-sentence">
          {v.product}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-y border-line py-2.5">
          <p className="font-mono text-caption text-fg-subtle tabular-nums">{v.records(MANIFEST.items.length, runs)}</p>
          <button
            type="button"
            onClick={toggleAll}
            aria-expanded={all}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line px-3 text-caption font-semibold text-fg transition-colors hover:bg-hover"
          >
            <Ic icon={all ? ChevronsDownUp : ChevronsUpDown} size={14} />
            {all ? v.collapseAll : v.expandAll}
          </button>
        </div>
        <div ref={reg} className="mt-5 space-y-7" data-testid="evidence-register">
          {GROUPS.slice(0, shown).map((g, gi) => (
            <div key={g} data-group={g} className="jg-ev-group">
              <div className="flex items-baseline gap-3">
                <span className="font-mono text-caption text-primary-text tabular-nums" aria-hidden="true">
                  0{gi + 1}
                </span>
                <h3 className="font-display text-h3 text-fg">{v.groups[g]}</h3>
              </div>
              <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                {itemsOf(g).map((item) => (
                  <ItemRow key={item.id} item={item} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
    </section>
  );
}

function CapabilityList({ title, items, testid }: { title: string; items: Capability[]; testid: string }) {
  return (
    <Panel>
      <h3 className="text-body-sm font-semibold text-fg">{title}</h3>
      <ul className="mt-2 space-y-1" data-testid={testid}>
        {items.map((i) => (
          <li key={`${i.evidenceRow}:${i.capability}`} className="text-caption text-fg-muted">
            {i.capability} <span className="font-mono text-fg-subtle">({i.evidenceRow})</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Comparison() {
  const { lang } = useI18n();
  const c = JG[lang].cmp;
  const rows = REPORT.rows;
  const cats = rows.map(categoryOf);
  const only = cats.filter((x) => x === "only").length;
  const careful = cats.filter((x) => x === "careful").length;
  const catLabel: Record<Category, string> = {
    only: c.catOnly,
    careful: c.catCareful,
    all: c.catAll,
    evidence: c.catEvidence,
    none: c.catNone,
  };
  const cls = REPORT.capabilityClassification;
  const cell = (a: ArmResult, arm: string) => (
    <td className={TD} data-arm={arm} data-outcome={a.outcome}>
      <Badge tone={OUTCOME_TONE(a)} icon={false}>
        {a.outcome}
      </Badge>
      {a.applicability?.startsWith("no-mechanism") && <p className="mt-1 text-caption text-fg-subtle">no-mechanism</p>}
    </td>
  );
  return (
    <section id="comparison" aria-labelledby="jg-cmp-h" className="jg-deferred jg-deferred-cmp">
      <Card
        title={<span id="jg-cmp-h">{c.title}</span>}
        right={
          <span data-evidence="local">
            <Badge tone="simulated">{JG[lang].labels.local}</Badge>
          </span>
        }
      >
        <p className="text-body-sm text-fg-muted [overflow-wrap:anywhere]">{c.lead}</p>
        <p className="mt-1 font-mono text-caption text-fg-subtle" data-experiment={REPORT.experiment}>
          {REPORT.experiment} · {c.generated} {REPORT.generatedAt} · {REPORT.environment}
        </p>
        <div className="mt-4 space-y-2">
          <Inline tone="cleared">{c.onlyTp(only, rows.length)}</Inline>
          <Inline tone="pending">{c.sharedCareful(careful)}</Inline>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <CapabilityList title={c.uniqueTitle} items={cls.uniquelyDemonstratedByTravelPass} testid="cap-unique" />
          <CapabilityList title={c.sharedTitle} items={cls.sharedByCarefulBaselineAndTravelPass} testid="cap-careful" />
          <CapabilityList title={c.allTitle} items={cls.sharedByAllArms} testid="cap-all" />
        </div>
        <div className="mt-4">
          <TableWrap label={c.tableLabel}>
            <table className="w-full min-w-[46rem] text-body-sm" data-testid="comparison-table">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>{c.thScenario}</th>
                  <th className={TH}>{c.thMinimal}</th>
                  <th className={TH}>{c.thCareful}</th>
                  <th className={TH}>{c.thTp}</th>
                  <th className={TH}>{c.thCategory}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, k) => {
                  const cat = cats[k] as Category;
                  return (
                    <tr
                      key={r.scenario}
                      className="border-b border-line last:border-0"
                      data-scenario={r.scenario}
                      data-category={cat}
                    >
                      <td className={TD}>
                        <span className="text-fg">{SCENARIO_NAMES[r.scenario]?.[lang] ?? r.scenario}</span>
                        <span className="block font-mono text-caption text-fg-subtle">{r.scenario}</span>
                      </td>
                      {cell(r.baseline, "baseline")}
                      {cell(r.baselineCareful, "baselineCareful")}
                      {cell(r.travelpass, "travelpass")}
                      <td className={TD}>
                        <Badge tone={CATEGORY_TONE[cat]} icon={cat === "only" || cat === "evidence"}>
                          {catLabel[cat]}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-body-sm font-semibold text-fg">{c.limitsTitle}</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-caption text-fg-muted">
            {REPORT.limitations.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      </Card>
    </section>
  );
}

function VerdictPanel({ label, verdict, testid }: { label: string; verdict: Verdict | null; testid: string }) {
  const { lang } = useI18n();
  const t = JG[lang].tamper;
  if (!verdict) return null;
  const failing = failingIds(verdict);
  return (
    <Panel>
      <div data-testid={testid} data-verdict={verdict.ok ? "PASS" : "FAIL"} data-assurance={verdict.assurance}>
        <p className="text-caption text-fg-muted">{label}</p>
        <p className="mt-1 flex flex-wrap items-center gap-2">
          <Badge tone={verdict.ok ? "cleared" : "refused"}>{verdict.ok ? t.pass : t.fail}</Badge>
          <span className="text-body-sm text-fg">
            {t.assurance}: <strong>{verdict.assurance}</strong>
          </span>
        </p>
        <p className="mt-2 text-caption text-fg-muted">
          {t.failing}:{" "}
          {failing.length ? (
            <span data-testid={`${testid}-failing`}>
              {failing.map((id) => (
                <code key={id} className="mr-1 rounded-sm bg-danger-bg px-1 font-mono text-danger">
                  {id}
                </code>
              ))}
            </span>
          ) : (
            t.none
          )}
        </p>
      </div>
    </Panel>
  );
}

function TamperDemo() {
  const { lang } = useI18n();
  const c = JG[lang];
  const t = c.tamper;
  const [original, setOriginal] = useState<unknown>(null);
  const [base, setBase] = useState<Verdict | null>(null);
  const [error, setError] = useState(false);
  const [reseal, setReseal] = useState(true);
  const [kind, setKind] = useState<Tamper | null>(null);
  const [result, setResult] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  // The bundle is verified after the page is built and the transition has ended: the verifier's hashing and signature
  // recovery never land in the task that builds the page or under the scan.
  const booted = useAfterBuild();

  useEffect(() => {
    if (!booted) return;
    let live = true;
    fetch(BUNDLE)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(async (json: unknown) => {
        const v = await verify(json);
        if (!live) return;
        setOriginal(json);
        setBase(v);
      })
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [booted]);

  useEffect(() => {
    if (!original || !kind) {
      setResult(null);
      return;
    }
    let live = true;
    setBusy(true);
    verify(tamperBundle(original, kind, reseal))
      .then((v) => live && setResult(v))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [original, kind, reseal]);

  return (
    <section id="tamper" aria-labelledby="jg-tamper-h">
      <Card
        title={<span id="jg-tamper-h">{t.title}</span>}
        right={
          <span data-evidence="synthetic">
            <Badge tone="simulated">{c.labels.synthetic}</Badge>
          </span>
        }
      >
        <p className="text-body-sm text-fg-muted">{t.lead}</p>
        {error ? (
          <Inline tone="warning">{t.loadError}</Inline>
        ) : !base ? (
          <p className="mt-3 text-body-sm text-fg-muted" role="status">
            {t.loading}
          </p>
        ) : (
          <>
            <fieldset className="mt-4 flex flex-wrap gap-2">
              <legend className="sr-only">{t.title}</legend>
              {TAMPERS.map((k) => (
                <Button
                  key={k}
                  variant={kind === k ? "primary" : "outline"}
                  aria-pressed={kind === k}
                  data-tamper={k}
                  onClick={() => setKind(k)}
                >
                  {t[k]}
                </Button>
              ))}
              <Button variant="ghost" icon={RotateCcw} disabled={!kind} onClick={() => setKind(null)}>
                {t.reset}
              </Button>
            </fieldset>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button
                variant={reseal ? "tonal" : "outline"}
                size="sm"
                className="min-h-11"
                role="switch"
                aria-checked={reseal}
                aria-describedby="jg-reseal-note"
                onClick={() => setReseal((v) => !v)}
              >
                {t.resealLabel}: {reseal ? t.on : t.off}
              </Button>
              <p id="jg-reseal-note" className="min-w-0 flex-1 text-caption text-fg-muted">
                {t.reseal}
              </p>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2" aria-live="polite" aria-busy={busy || undefined}>
              <VerdictPanel label={t.original} verdict={base} testid="verdict-original" />
              {kind && result ? (
                <div>
                  <VerdictPanel
                    label={`${t.tampered}: ${t.changed[kind]}`}
                    verdict={result}
                    testid="verdict-tampered"
                  />
                </div>
              ) : (
                <Panel>
                  <p className="text-body-sm text-fg-muted">{t.pick}</p>
                </Panel>
              )}
            </div>
            {kind && result && (
              <details className="mt-4">
                <summary className="cursor-pointer text-body-sm font-semibold text-fg">{t.allChecks}</summary>
                <ul className="mt-2 space-y-2">
                  {result.checks.map((x) => (
                    <Tick key={x.id} ok={x.ok}>
                      {x.id}: {x.detail}
                    </Tick>
                  ))}
                </ul>
              </details>
            )}
            <LinkButton className="mt-4" variant="outline" size="sm" icon={Download} href={BUNDLE} download>
              {t.download}
            </LinkButton>
          </>
        )}
      </Card>
    </section>
  );
}

function Levels() {
  const { lang } = useI18n();
  const l = JG[lang].levels;
  const items: [string, string, Tone][] = [
    [l.full, l.fullBody, "verified"],
    [l.partial, l.partialBody, "pending"],
    [l.failed, l.failedBody, "refused"],
  ];
  return (
    <section id="assurance" aria-labelledby="jg-levels-h">
      <Card title={<span id="jg-levels-h">{l.title}</span>}>
        <dl className="grid gap-3 md:grid-cols-3">
          {items.map(([term, body, tone]) => (
            <Panel key={term}>
              <dt>
                <Badge tone={tone}>{term}</Badge>
              </dt>
              <dd className="mt-2 text-caption text-fg-muted">{body}</dd>
            </Panel>
          ))}
        </dl>
      </Card>
    </section>
  );
}

/**
 * Reviewer path (/judge). One page a reviewer reads in order, with no install and no backend: the value in one sentence, the
 * recorded live evidence with explorer links and the mainnet slot, the evidence register E01–E18 (both rendered from the
 * validated docs/release/evidence/manifest.json, so new owner results need no frontend change), the paired comparison from
 * BASELINE_COMPARISON.json, and a tamper demo that runs the browser verifier on altered copies of the synthetic sandbox
 * bundle. Every block names its evidence class. Read-only: no payment, approval or admin control exists here.
 */
/** The mainnet payment run (E09) the opening illustration and its facts are drawn from. */
const E09 = entryByKey("e09-mainnet-run");
const CLEARANCE = E09?.transactions.find((t) => t.kind === "clearance") ?? null;
/** The other HSK mainnet records of that day (countersigned settlement, S2 refusal), named only when the manifest holds them. */
const MAINNET_ALSO =
  Boolean(E09?.transactions.some((t) => t.kind === "countersigned-settlement")) &&
  entryByKey("e04-mainnet-s2-refusal")?.status === "verified";
/** Distinct HSK mainnet (chain 177) transactions recorded in the manifest's mainnet entries: counted, never typed in. */
const MAINNET_RECORDS = new Set(
  mainnetEntries()
    .filter((x) => x.status !== "pending")
    .flatMap((x) => x.transactions)
    .filter((t) => t.chainId === 177)
    .map((t) => t.hash),
).size;
const HERO_FACTS: HeroFacts = {
  // The payee of the recorded mainnet payment (Kowloon's registered address); the anchor is its HSK clearance.
  pairs: [["pay_to", "0x0653…BEC7"]],
  anchor: CLEARANCE ? `HSK 177 · ${CLEARANCE.hash.slice(0, 14)}…${CLEARANCE.hash.slice(-6)}  ` : "HSK 177",
};

/** The opening: what TravelPass is for, in one sentence and one tearable payment, with the recorded facts beside it. */
function Hero() {
  const { lang } = useI18n();
  const c = JG[lang];
  const h = ST[lang].hero;
  return (
    <section
      aria-labelledby="jg-title"
      className="jg-hero grid items-center gap-8 pt-6 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] lg:pt-10"
    >
      <div className="min-w-0 space-y-4">
        <p className="tp-eyebrow">{c.eyebrow}</p>
        {/* masked reveal: each word rises out of its own line mask as the paper opens (instant without motion) */}
        <h1 id="jg-title" className="jg-display font-display text-fg">
          {c.title.split(" ").map((w, i, all) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a title's words are fixed and may repeat; position is identity
            <span key={`${w}-${i}`}>
              <span className="tp-mask">
                <span style={{ "--i": i } as CSSProperties}>{w}</span>
              </span>
              {i < all.length - 1 ? " " : null}
            </span>
          ))}
        </h1>
        <p className="tp-rise font-display text-title text-primary-text" style={{ "--i": 0 } as CSSProperties}>
          {h.kicker}
        </p>
        <p
          className="tp-rise max-w-3xl text-body-lg text-fg"
          style={{ "--i": 1 } as CSSProperties}
          data-testid="value-sentence"
        >
          {c.value}
        </p>
        <ol
          className="flex flex-wrap items-center gap-x-1.5 gap-y-2"
          aria-label={c.ev.product}
          data-testid="hero-sentence"
        >
          {h.sentence.map((step, i) => (
            <li
              key={step}
              className="tp-rise flex items-center gap-1.5"
              style={{ "--i": 2 + i * 0.5 } as CSSProperties}
            >
              <span className="rounded-full border border-primary-line bg-primary-subtle px-2.5 py-1 text-caption font-medium text-primary-text">
                {step}
              </span>
              {i < h.sentence.length - 1 ? <Ic icon={ArrowRight} size={14} className="text-fg-subtle" /> : null}
            </li>
          ))}
        </ol>
        <div className="tp-rise flex flex-wrap gap-3 pt-1" style={{ "--i": 5 } as CSSProperties}>
          <LinkButton variant="primary" href={href("/app#console")} icon={ArrowRight} className="jg-press">
            <Roll>{h.tryIt}</Roll>
          </LinkButton>
          <LinkButton variant="outline" href="#/judge#mainnet" className="jg-press">
            <Roll>{h.seeProof}</Roll>
          </LinkButton>
        </div>
        {E09?.proof ? (
          <dl className="jg-stats tp-rise" style={{ "--i": 5.5 } as CSSProperties} data-testid="hero-stats">
            {[
              [`${E09.proof.checksPassed}/${E09.proof.checksTotal}`, h.stats.checks],
              [String(MAINNET_RECORDS), h.stats.mainnet],
              ["2/2", h.stats.approvals],
              [String(MANIFEST.items.length), h.stats.claims],
            ].map(([n, label]) => (
              <div key={label}>
                <dt className="sr-only">{label}</dt>
                <dd>
                  <span className="jg-stat-n">{n}</span>
                  <span className="jg-stat-l">{label}</span>
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      <figure className="min-w-0 space-y-3">
        <TearHero facts={HERO_FACTS} />
        {E09 && E09.status === "verified" ? (
          <figcaption
            className="tp-rise rounded-lg border border-line bg-surface p-3"
            style={{ "--i": 6 } as CSSProperties}
            data-testid="hero-facts"
          >
            <p className="text-overline font-semibold uppercase text-fg-subtle">{h.facts.title}</p>
            <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-body-sm sm:grid-cols-[auto_minmax(0,1fr)]">
              <dt className="text-fg-muted">{h.facts.payment}</dt>
              <dd className="text-fg">{h.facts.paymentValue(E09.settlementAsset?.amountRaw ?? "-")}</dd>
              <dt className="text-fg-muted">{h.facts.consents}</dt>
              <dd className="text-fg">{h.facts.consentsValue}</dd>
              {CLEARANCE ? (
                <>
                  <dt className="text-fg-muted">{h.facts.anchor}</dt>
                  <dd className="min-w-0">
                    <Hash value={CLEARANCE.hash} url={txUrl(CLEARANCE.chainId, CLEARANCE.hash)} n={10} />
                  </dd>
                </>
              ) : null}
              {MAINNET_ALSO ? (
                <>
                  <dt className="text-fg-muted">{h.facts.ledger}</dt>
                  <dd className="text-fg">{h.facts.ledgerValue}</dd>
                </>
              ) : null}
              {E09.proof ? (
                <>
                  <dt className="text-fg-muted">{h.facts.proof}</dt>
                  <dd className="text-fg">{h.facts.proofValue(E09.proof.checksPassed, E09.proof.checksTotal)}</dd>
                </>
              ) : null}
            </dl>
          </figcaption>
        ) : null}
      </figure>
    </section>
  );
}

/**
 * Sections below the hero rise into place as they reach the viewport (the app's own .tp-reveal). Without motion,
 * without IntersectionObserver or once seen, they simply stay in place; a section is never hidden while a reader is on it.
 */
function useSectionReveal() {
  const root = useRef<HTMLDivElement>(null);
  const { allowed } = useMotion();
  useEffect(() => {
    const el = root.current;
    if (!el || !allowed || typeof IntersectionObserver === "undefined") return;
    const items = [...el.children].slice(1) as HTMLElement[];
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es)
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.06 },
    );
    for (const it of items) {
      const r = it.getBoundingClientRect();
      if (r.top < window.innerHeight) continue; // already on screen at load: leave it as it is
      it.classList.add("tp-reveal");
      io.observe(it);
    }
    return () => {
      io.disconnect();
      for (const it of items) it.classList.remove("tp-reveal", "is-in");
    };
  }, [allowed]);
  return root;
}

/**
 * The header's hover language carried into the page: the label slides up out of its own mask and an identical copy
 * rises in its place. The copy is CSS generated content with empty alternative text, so names and tests read one label.
 */
function Roll({ children }: { children: string }) {
  return (
    <span className="jg-roll" data-label={children}>
      <span>{children}</span>
    </span>
  );
}

/** The section a reader is in, for the sticky step bar: one IntersectionObserver over the five sections. */
/** One pointer handler for every .jg-glow surface: writes the pointer position into the surface it is over (rAF-coalesced). */
function useGlow(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let raf = 0;
    let target: HTMLElement | null = null;
    let x = 0;
    let y = 0;
    const move = (e: PointerEvent) => {
      const t = (e.target as Element | null)?.closest?.(".jg-glow") as HTMLElement | null;
      if (!t) return;
      const r = t.getBoundingClientRect();
      target = t;
      x = e.clientX - r.left;
      y = e.clientY - r.top;
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          target?.style.setProperty("--gx", `${Math.round(x)}px`);
          target?.style.setProperty("--gy", `${Math.round(y)}px`);
        });
    };
    const out = (e: PointerEvent) => {
      const t = (e.target as Element | null)?.closest?.(".jg-glow") as HTMLElement | null;
      if (t && !t.contains(e.relatedTarget as Node | null)) {
        t.style.removeProperty("--gx");
        t.style.removeProperty("--gy");
      }
    };
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerout", out, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerout", out);
    };
  }, [root]);
}

function useCurrentSection(ids: string[]): string | null {
  const [cur, setCur] = useState<string | null>(null);
  const key = ids.join(",");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) setCur(e.target.id);
      },
      { rootMargin: "-40% 0px -55% 0px" },
    );
    for (const id of key.split(",")) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [key]);
  return cur;
}

export default function JudgePage() {
  const { lang } = useI18n();
  const c = JG[lang];
  const ids = ["decisions", "live", "evidence", "comparison", "tamper"];
  const root = useSectionReveal();
  const current = useCurrentSection(ids);
  useGlow(root);
  return (
    <div ref={root} className="space-y-10">
      <Hero />
      <div className="space-y-3">
        <p className="max-w-3xl text-body-sm text-fg-muted">{c.howToRead}</p>
        <div className="flex flex-wrap gap-2" data-testid="evidence-legend">
          <Badge tone="simulated">{c.labels.synthetic}</Badge>
          <Badge tone="real">{c.labels.live}</Badge>
          <Badge tone="verified">{c.labels.testnet}</Badge>
          {mainnetEntry()?.status === "verified" ? (
            <Badge tone="verified">{c.labels.mainnetRecorded}</Badge>
          ) : (
            <Badge tone="pending">{c.labels.mainnet}</Badge>
          )}
          <Badge tone="simulated">{c.labels.local}</Badge>
        </div>
      </div>
      <nav aria-label={c.eyebrow} className="jg-steps">
        {c.steps.map((s, k) => (
          <a
            key={s}
            href={`#/judge#${ids[k]}`}
            aria-current={current === ids[k] ? "location" : undefined}
            className="jg-step"
          >
            <Roll>{`${k + 1}. ${s}`}</Roll>
          </a>
        ))}
      </nav>
      <FeatureTabs />
      <LiveEvidence />
      <EvidenceRegister />
      <Comparison />
      <TamperDemo />
      <Levels />
      <div className="flex flex-wrap gap-3">
        <LinkButton variant="tonal" href={href("/verify")} icon={ArrowRight}>
          {c.next.verify}
        </LinkButton>
        <LinkButton variant="outline" href={href("/proof")} icon={ArrowRight}>
          {c.next.proof}
        </LinkButton>
      </div>
    </div>
  );
}
