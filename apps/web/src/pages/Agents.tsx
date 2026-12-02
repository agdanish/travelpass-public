import { useState } from "react";
import { type LedgerRecord, STATIC, useJson, type World } from "../api";
import { useI18n } from "../i18n";
import { href, useRoute } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { useTheme } from "../theme-provider";
import { Inline, LinkButton, Loading, Panel } from "../ui";
import { AG } from "./agents/copy";
import { AgentDetail } from "./agents/Detail";
import { RegistryScene } from "./agents/RegistryScene";
import { Roster } from "./agents/Roster";

/**
 * Agent registry (/agents and /agents/:id). Template "IntelligentX" on top, one scene for both routes; the Continuation is
 * the roster (counts from the registry, role filter, the scene's search) or, under an id, one agent's record: identity,
 * on-chain status, authority (a payer's mandate or a vendor's offers), its Agent Card and its ledger records. The static
 * build shows the scene and what a registry entry holds, because the roster lives in the node.
 */
export default function AgentsPage() {
  return STATIC ? <RecordedAgents /> : <LiveAgents />;
}

/** The scene's own ground, so the seam below it has no edge: the template's page colour in light, the page ground in dark. */
const useGround = () => {
  const { theme } = useTheme();
  return { seam: theme === "light" ? "#edeef5" : "var(--tp-bg)", cls: theme === "light" ? "reg-light" : "" };
};

function Title({ parts }: { parts: readonly string[] }) {
  return (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
}

function LiveAgents() {
  const { lang } = useI18n();
  const c = AG[lang];
  const { params } = useRoute();
  const { seam, cls } = useGround();
  const world = useJson<World>("/api/world", 5_000);
  const records = useJson<LedgerRecord[]>("/api/records", 5_000);
  const [query, setQuery] = useState("");
  const w = world.data;
  const id = params.id;
  return (
    <div>
      <RegistryScene query={query} onQuery={setQuery} registryLabel={w?.ledger.label ?? null} recorded={false} />
      <Continuation id="console" skin="registry" className={cls} seamFrom={seam} wide>
        {id ? null : <SectionHead eyebrow={c.eyebrow} title={<Title parts={c.title} />} lead={c.lead} />}
        <div className="mt-8">
          {!w ? (
            world.error ? (
              <Inline tone="refused">{`${c.loadError} (${world.error}).`}</Inline>
            ) : (
              <Loading rows={4} />
            )
          ) : id ? (
            <AgentDetail world={w} id={id} records={records.data} />
          ) : (
            <Roster world={w} query={query} onClear={() => setQuery("")} />
          )}
        </div>
      </Continuation>
    </div>
  );
}

function RecordedAgents() {
  const { lang } = useI18n();
  const c = AG[lang];
  const { seam, cls } = useGround();
  return (
    <div>
      <RegistryScene query="" onQuery={() => {}} registryLabel={null} recorded />
      <Continuation id="console" skin="registry" className={cls} seamFrom={seam} wide>
        <SectionHead eyebrow={c.staticEyebrow} title={c.staticTitle} lead={c.staticLead} />
        <div className="mt-8 space-y-6">
          <SectionHead eyebrow={c.holdsEyebrow} title={<Title parts={c.holdsTitle} />} />
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {c.holds.map(([title, body], i) => (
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
          <LinkButton variant="primary" pill href={href("/proof")}>
            {c.proofLink}
          </LinkButton>
        </div>
      </Continuation>
    </div>
  );
}
