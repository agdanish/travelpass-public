import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { type AgentInfo, short, type World } from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { Reveal } from "../../scene/Scene";
import { Badge, EmptyState } from "../../ui";
import { AG } from "./copy";
import { agentStatus, matches } from "./status";

type RoleFilter = "all" | "payer" | "vendor";

function Tile({ a, world, index }: { a: AgentInfo; world: World; index: number }) {
  const { lang } = useI18n();
  const c = AG[lang];
  const st = agentStatus(a);
  const inst = world.institutions.find((i) => i.id === a.institutionId);
  return (
    <li>
      <Reveal delay={Math.min(index, 5) * 50} className="h-full">
        <article className="agl-tile h-full">
          <div className="agl-top">
            <span className="agl-role">{c.roles[a.role] ?? a.role}</span>
            <Badge tone={st.tone}>{c.status[st.key]}</Badge>
          </div>
          <h3 className="agl-name">
            <a className="agl-stretch" href={`${href(`/agents/${encodeURIComponent(a.id)}`)}#console`}>
              {a.name}
            </a>
          </h3>
          <p className="agl-meta">{inst ? `${inst.name} · ${inst.jurisdiction}` : a.institutionId}</p>
          <p className="agl-meta">
            {c.principal}: {a.principal.legalName}
          </p>
          <div className="agl-foot">
            <span className="agl-addr" title={a.address}>
              {short(a.address, 5)}
            </span>
            <span>{c.offers(a.offers.length)}</span>
            <span className="agl-open" aria-hidden="true">
              {c.open}
              <ArrowRight size={14} strokeWidth={1.6} />
            </span>
          </div>
        </article>
      </Reveal>
    </li>
  );
}

/** The roster: counts from the registry, a role filter, the scene's search, and one tile per agent that opens its record. */
export function Roster({ world, query, onClear }: { world: World; query: string; onClear: () => void }) {
  const { lang } = useI18n();
  const c = AG[lang];
  const [role, setRole] = useState<RoleFilter>("all");
  const instName = (id: string) => world.institutions.find((i) => i.id === id)?.name ?? id;
  const all = world.agents;
  const count = (k: string) => all.filter((a) => agentStatus(a).key === k).length;
  const shown = all.filter((a) => (role === "all" || a.role === role) && matches(a, instName(a.institutionId), query));
  const stats: [string, number][] = [
    [c.total, all.length],
    [c.active, count("active")],
    [c.frozen, count("frozen")],
    [c.denied, count("denied")],
  ];
  const roles: [RoleFilter, string][] = [
    ["all", c.filterAll],
    ["payer", c.filterPayer],
    ["vendor", c.filterVendor],
  ];
  return (
    <div className="space-y-6">
      <dl className="agl-summary">
        {stats.map(([label, n]) => (
          <div key={label} className="agl-stat">
            <dd className="m-0">
              <b>{n}</b>
            </dd>
            <dt className="m-0">
              <span>{label}</span>
            </dt>
          </div>
        ))}
      </dl>
      <div className="agl-bar">
        <fieldset className="agl-seg">
          <legend>{c.filterLabel}</legend>
          {roles.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={role === k} onClick={() => setRole(k)}>
              {label}
            </button>
          ))}
        </fieldset>
        <p role="status" className="m-0 text-body-sm text-fg-muted">
          {c.showing(shown.length, all.length)}
        </p>
        {query ? (
          <button type="button" className="agd-back" onClick={onClear}>
            {c.clearSearch}
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul className="agl-grid">
          {shown.map((a, i) => (
            <Tile key={a.id} a={a} world={world} index={i} />
          ))}
        </ul>
      ) : (
        <EmptyState title={c.none} />
      )}
    </div>
  );
}
