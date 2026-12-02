import { type CSSProperties, useEffect, useState } from "react";
import { type LedgerRecord, STATIC, useJson, type World } from "../api";
import { useI18n } from "../i18n";
import { href, useRoute } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Badge, Card, Hash, Inline, KpiTile, LinkButton, Loading, Panel, type Tone } from "../ui";
import { ConsoleView, TAB_IDS, type Tab } from "./compliance/Console";
import { CF } from "./compliance/copy";
import { RetroScene } from "./compliance/RetroScene";
import { Watchlist } from "./compliance/Watchlist";
import { PR } from "./proof/copy";

/**
 * Compliance (/compliance). Template "Mainframe" on top; the Continuation holds the watchlist (deny list, frozen agents,
 * alerts), the working console (institutions, screening results, regulator view) and what the human gate means. The static
 * build shows the same scene over the recorded counters, with the live actions switched off.
 */
export default function CompliancePage() {
  return STATIC ? <RecordedCompliance /> : <LiveCompliance />;
}

const SCENE_VARS = { "--scene-h": "100svh" } as CSSProperties;
const SEAM = "#0b0b0e";

/** `?tab=` picks the console's tab (the scene's pills use it); a click in the console changes it as usual. */
function useTab(): [Tab, (t: Tab) => void] {
  const { query } = useRoute();
  const q = query.get("tab");
  const fromQuery = TAB_IDS.includes(q as Tab) ? (q as Tab) : null;
  const [tab, setTab] = useState<Tab>(fromQuery ?? "HANGANG-KR");
  useEffect(() => {
    if (fromQuery) setTab(fromQuery);
  }, [fromQuery]);
  return [tab, setTab];
}

function Title({ parts }: { parts: [string, string] | string[] }) {
  return (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
}

/** The four kinds of action, each waiting for a human. Static text: true to the console and to AGENTS rule 6. */
function Gate() {
  const { lang } = useI18n();
  const c = CF[lang];
  return (
    <div id="human-gate">
      <SectionHead eyebrow={c.gateEyebrow} title={<Title parts={c.gateTitle} />} lead={c.gateLead} />
      <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {c.gate.map(([title, body], i) => (
          <li key={title}>
            <Reveal delay={i * 60} className="h-full">
              <Panel className="h-full">
                <div className="mb-2 font-display text-display text-primary-fg">{i + 1}</div>
                <h3 className="mb-1 font-display text-title text-fg">{title}</h3>
                <p className="text-body-sm text-fg-muted">{body}</p>
              </Panel>
            </Reveal>
          </li>
        ))}
      </ol>
    </div>
  );
}

function LiveCompliance() {
  const { lang } = useI18n();
  const c = CF[lang];
  const world = useJson<World>("/api/world", 5_000);
  const records = useJson<LedgerRecord[]>("/api/records", 5_000);
  const [tab, setTab] = useTab();
  const w = world.data;
  return (
    <div style={SCENE_VARS}>
      <RetroScene ledgerAddress={w?.ledger.ledger ?? null} />
      <Continuation id="console" skin="retro" seamFrom={SEAM} wide>
        <SectionHead eyebrow={c.eyebrow} title={<Title parts={c.title} />} lead={c.lead} />
        {!w ? (
          <div className="mt-8">
            {world.error ? <Inline tone="refused">{`${c.loadError} (${world.error}).`}</Inline> : <Loading rows={4} />}
          </div>
        ) : (
          <div className="mt-8 space-y-16">
            <div id="watchlist">
              <SectionHead eyebrow={c.watchEyebrow} title={<Title parts={c.watchTitle} />} lead={c.watchLead} />
              <div className="mt-8">
                <Watchlist world={w} records={records.data ?? []} />
              </div>
            </div>
            <ConsoleView world={w} records={records.data ?? []} tab={tab} onTab={setTab} />
            <Gate />
          </div>
        )}
      </Continuation>
    </div>
  );
}

type Recorded = {
  generatedAt: string;
  mode: string;
  counters: Record<string, number>;
  contracts?: {
    chainId: number;
    registry: { address: string; url: string | null };
    ledger: { address: string; url: string | null };
  };
};

function RecordedCompliance() {
  const { lang } = useI18n();
  const c = CF[lang];
  const proof = useJson<Recorded>("./proof.json");
  const p = proof.data;
  const rail: Tone = p?.mode.startsWith("live") ? "real" : "simulated";
  return (
    <div style={SCENE_VARS}>
      <RetroScene recorded ledgerAddress={p?.contracts?.ledger.address ?? null} />
      <Continuation id="console" skin="retro" seamFrom={SEAM} wide>
        <SectionHead eyebrow={c.staticEyebrow} title={c.staticTitle} lead={c.staticLead} />
        <div className="mt-8 space-y-16">
          {!p ? (
            proof.error ? (
              <Inline tone="warning">{c.staticMissing}</Inline>
            ) : (
              <Loading rows={3} />
            )
          ) : (
            <div className="space-y-4">
              <Card title={c.staticCounters} right={<Badge tone={rail}>{p.mode}</Badge>}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {Object.entries(p.counters).map(([k, v]) => (
                    <KpiTile key={k} value={v} label={PR[lang].counterLabels[k] ?? k} />
                  ))}
                </div>
              </Card>
              {p.contracts ? (
                <Card title={c.staticContracts}>
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-body-sm sm:grid-cols-[10rem_1fr]">
                    <dt className="text-fg-muted">{c.registry}</dt>
                    <dd>
                      <Hash value={p.contracts.registry.address} url={p.contracts.registry.url} full />
                    </dd>
                    <dt className="text-fg-muted">{c.ledger}</dt>
                    <dd>
                      <Hash value={p.contracts.ledger.address} url={p.contracts.ledger.url} full />
                    </dd>
                  </dl>
                </Card>
              ) : null}
              <LinkButton variant="primary" pill href={href("/proof")}>
                {c.staticProof}
              </LinkButton>
            </div>
          )}
          <Gate />
        </div>
      </Continuation>
    </div>
  );
}
