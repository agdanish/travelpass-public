import { ArrowLeft, ExternalLink } from "lucide-react";
import { type AgentInfo, type LedgerRecord, usd6, useJson, type World } from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { Badge, Card, Chip, EmptyState, Hash, Ic, Inline, Loading, stateTone } from "../../ui";
import { RC } from "../receipt/copy";
import { MandateValue, mandateEntries, Row } from "../receipt/mandate";
import { AG } from "./copy";
import { agentStatus } from "./status";

type CardJson = {
  name?: string;
  description?: string;
  version?: string;
  provider?: { organization?: string; url?: string };
  supportedInterfaces?: { url?: string; protocolBinding?: string; protocolVersion?: string }[];
  skills?: { id?: string; name?: string; description?: string; tags?: string[] }[];
  capabilities?: {
    extensions?: { uri?: string; description?: string; required?: boolean; params?: Record<string, unknown> }[];
  };
};

/** The card is fetched through the app's own API base, whatever host the node put in the URL. */
const cardPath = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
};

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** The agent's own A2A card. Every string in it is untrusted data: it is shown as plain text and never followed or executed. */
function CardView({ a }: { a: AgentInfo }) {
  const { lang } = useI18n();
  const c = AG[lang];
  const path = cardPath(a.cardUrl);
  const card = useJson<CardJson>(path);
  const j = card.data;
  if (!path || card.error)
    return (
      <div className="space-y-2">
        <Inline tone="warning">{c.cardError}</Inline>
        <a className="agd-back" href={a.cardUrl} target="_blank" rel="noopener noreferrer">
          {c.cardOpen}
          <Ic icon={ExternalLink} size={14} />
        </a>
      </div>
    );
  if (!j) return <Loading rows={3} />;
  const endpoint = j.supportedInterfaces?.[0];
  const exts = j.capabilities?.extensions ?? [];
  return (
    <div className="space-y-4">
      <dl className="agd-list">
        <Row label={c.cardDescription}>{str(j.description)}</Row>
        <Row label={c.cardVersion}>{str(j.version)}</Row>
        <Row label={c.cardProvider}>{str(j.provider?.organization)}</Row>
        <Row label={c.cardEndpoint}>
          {endpoint?.url ? (
            <span className="font-mono text-code [overflow-wrap:anywhere]">
              {endpoint.url}
              {endpoint.protocolBinding ? ` (${endpoint.protocolBinding} ${endpoint.protocolVersion ?? ""})` : ""}
            </span>
          ) : undefined}
        </Row>
      </dl>
      {j.skills?.length ? (
        <div>
          <h4 className="mb-2 text-overline font-semibold uppercase text-fg-subtle">{c.cardSkills}</h4>
          <ul className="agd-skills">
            {j.skills.map((s, i) => (
              <li key={s.id ?? i} className="agd-skill">
                <b>{s.name ?? s.id}</b>
                <span>{s.description}</span>
                {s.tags?.length ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {s.tags.map((t) => (
                      <Chip key={t}>{t}</Chip>
                    ))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {exts.length ? (
        <div>
          <h4 className="mb-2 text-overline font-semibold uppercase text-fg-subtle">{c.cardExtensions}</h4>
          <ul className="agd-skills">
            {exts.map((x, i) => {
              const p = x.params as
                | { institutionId?: string; registry?: { chainId?: number; address?: string }; kya?: boolean }
                | undefined;
              return (
                <li key={x.uri ?? i} className="agd-skill">
                  <b className="[overflow-wrap:anywhere]">
                    {x.uri}
                    {x.required ? <span className="ml-2 font-normal text-fg-muted">({c.cardRequired})</span> : null}
                  </b>
                  <span>{x.description}</span>
                  {p ? (
                    <dl className="agd-list mt-2">
                      {p.institutionId ? <Row label={c.cardInstitution}>{p.institutionId}</Row> : null}
                      {p.registry?.address ? (
                        <Row label={c.cardRegistry}>
                          <Hash value={p.registry.address} n={8} />
                          {p.registry.chainId !== undefined ? <Chip>chain {p.registry.chainId}</Chip> : null}
                        </Row>
                      ) : null}
                      {p.kya ? <Row label={c.cardKya}>{c.cardKyaYes}</Row> : null}
                    </dl>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-4">
        <a className="agd-back" href={a.cardUrl} target="_blank" rel="noopener noreferrer">
          {c.cardOpen}
          <Ic icon={ExternalLink} size={14} />
        </a>
      </div>
      <details>
        <summary className="cursor-pointer text-body-sm font-medium text-fg-muted">{c.cardRaw}</summary>
        <pre className="agd-raw mt-2">{JSON.stringify(j, null, 2)}</pre>
      </details>
    </div>
  );
}

/** One agent's record: identity, on-chain status, authority (a payer's mandate or a vendor's offers), its card and its ledger records. */
export function AgentDetail({ world, id, records }: { world: World; id: string; records: LedgerRecord[] | null }) {
  const { lang } = useI18n();
  const c = AG[lang];
  const rc = RC[lang];
  const a = world.agents.find((x) => x.id === id);
  const back = (
    <a className="agd-back" href={`${href("/agents")}#console`}>
      <Ic icon={ArrowLeft} size={16} />
      {c.back}
    </a>
  );
  if (!a)
    return (
      <div className="space-y-4">
        {back}
        <EmptyState title={c.notFoundTitle} hint={c.notFoundBody} />
      </div>
    );
  const st = agentStatus(a);
  const inst = world.institutions.find((i) => i.id === a.institutionId);
  const mandate =
    a.role === "payer" &&
    world.mandate &&
    typeof world.mandate.agent === "string" &&
    world.mandate.agent.toLowerCase() === a.address.toLowerCase()
      ? world.mandate
      : null;
  const mine = (records ?? [])
    .filter((r) => [r.originatorAgent, r.beneficiaryAgent].some((x) => x?.toLowerCase() === a.address.toLowerCase()))
    .sort((x, y) => Date.parse(y.createdAt ?? "") - Date.parse(x.createdAt ?? ""))
    .slice(0, 6);
  return (
    <div className="space-y-6">
      {back}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={st.tone}>{c.status[st.key]}</Badge>
          <Chip>{c.roles[a.role] ?? a.role}</Chip>
          <span className="text-body-sm text-fg-muted">{c.fictionalTag}</span>
        </div>
        <h2 className="tp-h2">{a.name}</h2>
      </header>
      <div className="agd-grid">
        <Card title={c.identity}>
          <dl className="agd-list">
            <Row label={c.address}>
              <Hash value={a.address} url={a.addressUrl} full />
            </Row>
            <Row label={c.institution}>{inst ? `${inst.name} · ${inst.jurisdiction}` : a.institutionId}</Row>
            <Row label={c.principalOwner}>{a.principal.legalName}</Row>
            <Row label={c.role}>{c.roles[a.role] ?? a.role}</Row>
          </dl>
        </Card>
        <Card title={c.statusTitle} right={<Badge tone={st.tone}>{c.status[st.key]}</Badge>}>
          <dl className="agd-list">
            <Row label={c.registryStatus}>{a.onchain.status}</Row>
            <Row label={c.denyReason}>{a.onchain.denyReason ? <Chip>{a.onchain.denyReason}</Chip> : c.denyNone}</Row>
            {a.freeze ? (
              <>
                <Row label={c.frozenBy}>{a.freeze.by}</Row>
                <Row label={c.frozenAt}>{a.freeze.blockTime}</Row>
                <Row label={c.frozenTx}>
                  <Hash value={a.freeze.txHash} n={10} />
                </Row>
              </>
            ) : null}
          </dl>
          <p className="mt-3 text-caption text-fg-muted">{c.statusHint}</p>
        </Card>
        {mandate ? (
          <Card title={c.authority} className="agd-wide">
            <p className="mb-3 text-body-sm text-fg-muted">{c.mandateHint}</p>
            <dl className="agd-list">
              {mandateEntries(mandate).map(([k, v]) => (
                <Row key={k} label={rc.mandateLabels[k] ?? k}>
                  <MandateValue k={k} v={v} />
                </Row>
              ))}
            </dl>
          </Card>
        ) : (
          <Card title={c.offersTitle} className="agd-wide">
            <p className="mb-3 text-body-sm text-fg-muted">{c.offersHint}</p>
            {a.offers.length ? (
              <ul className="agd-skills">
                {a.offers.map((o) => (
                  <li key={o.sku} className="agd-skill">
                    <b>{lang === "ko" && o.labelKo ? o.labelKo : o.label}</b>
                    <span className="tp-num">{o.usd} USD</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      <Chip>
                        {c.sku} {o.sku}
                      </Chip>
                      {o.purpose ? <Chip>{o.purpose}</Chip> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-body-sm text-fg-muted">{c.noOffers}</p>
            )}
          </Card>
        )}
        <Card title={c.card} className="agd-wide">
          <p className="mb-3 text-body-sm text-fg-muted">{c.cardHint}</p>
          <CardView a={a} />
        </Card>
        <Card title={c.records} className="agd-wide">
          <p className="mb-3 text-body-sm text-fg-muted">{c.recordsHint}</p>
          {records === null ? (
            <Loading rows={2} />
          ) : mine.length ? (
            <ul className="agd-rec">
              {mine.map((r) => (
                <li key={r.recordId}>
                  <span>
                    <Hash value={r.recordId} n={8} />{" "}
                    <span className="text-body-sm text-fg-muted">
                      {r.originatorAgent?.toLowerCase() === a.address.toLowerCase() ? c.asOriginator : c.asBeneficiary}
                    </span>
                  </span>
                  <span>
                    <Badge tone={stateTone(r.status)}>{r.status}</Badge>
                  </span>
                  <span className="tp-num text-body-sm text-fg-muted">
                    {usd6(r.amountUsd6)} USD
                    {r.reasonCode ? ` · ${r.reasonText?.[lang] ?? r.reasonCode}` : ""}
                  </span>
                  <a className="agd-back" href={href(`/verify/${r.recordId}`)}>
                    {c.verify}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-body-sm text-fg-muted">{c.recordsNone}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
