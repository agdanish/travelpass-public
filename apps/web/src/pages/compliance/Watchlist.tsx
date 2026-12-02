import { Ban, Snowflake, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { type LedgerRecord, usd6, type World } from "../../api";
import { useI18n } from "../../i18n";
import { Reveal } from "../../scene/Scene";
import { Badge, Card, EmptyState, Hash, Ic } from "../../ui";
import { CF } from "./copy";

function Count({ n, tone }: { n: number; tone: "refused" | "frozen" | "neutral" }) {
  return (
    <Badge tone={n ? tone : "neutral"} icon={false}>
      {n}
    </Badge>
  );
}

/** One watchlist panel: a count in the header, one sentence of what it means, then the entries or an empty state. */
function Panel3({
  title,
  hint,
  count,
  tone,
  none,
  children,
}: {
  title: string;
  hint: string;
  count: number;
  tone: "refused" | "frozen" | "neutral";
  none: string;
  children: ReactNode;
}) {
  return (
    <Card title={title} right={<Count n={count} tone={tone} />} className="h-full">
      <p className="mb-4 text-body-sm text-fg-muted">{hint}</p>
      {count ? <ul className="space-y-4">{children}</ul> : <EmptyState title={none} />}
    </Card>
  );
}

/**
 * Deny list, frozen agents and alerts, read from the registry (`/api/world`) and the ledger (`/api/records`). The entries
 * name the agent's principal, not the agent: the console below owns the agent rows (Freeze / Unfreeze) and tests pin them.
 */
export function Watchlist({ world, records }: { world: World; records: LedgerRecord[] }) {
  const { lang } = useI18n();
  const c = CF[lang];
  const denied = world.agents.filter((a) => a.onchain.denyReason);
  const frozen = world.agents.filter((a) => a.onchain.status === "Frozen");
  const alerts = records.filter((r) => r.status === "Refused" || r.status === "Voided");
  // Newest first by the ledger's own timestamp; without one, keep the reader's order (newest first on the real node).
  const shownAlerts = [...alerts]
    .sort((a, b) => (b.createdAt && a.createdAt ? Date.parse(b.createdAt) - Date.parse(a.createdAt) : 0))
    .slice(0, 5);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Reveal className="h-full">
        <Panel3 title={c.denyTitle} hint={c.denyHint} count={denied.length} tone="refused" none={c.denyNone}>
          {denied.map((a) => (
            <li key={a.id} className="space-y-1.5">
              <div className="flex items-center gap-2 font-medium text-fg">
                <Ic icon={Ban} size={16} className="text-danger" />
                {a.principal.legalName}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-caption text-fg-muted">
                <Badge tone="refused" icon={false}>
                  {a.onchain.denyReason}
                </Badge>
                <Hash value={a.address} url={a.addressUrl ?? null} />
              </div>
            </li>
          ))}
        </Panel3>
      </Reveal>
      <Reveal delay={70} className="h-full">
        <Panel3 title={c.frozenTitle} hint={c.frozenHint} count={frozen.length} tone="frozen" none={c.frozenNone}>
          {frozen.map((a) => (
            <li key={a.id} className="space-y-1.5">
              <div className="flex items-center gap-2 font-medium text-fg">
                <Ic icon={Snowflake} size={16} className="text-info" />
                {a.principal.legalName}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-caption text-fg-muted">
                <Badge tone="frozen" icon={false}>
                  {a.institutionId}
                </Badge>
                {a.freeze ? (
                  <>
                    <span>
                      {c.frozenAt} <time dateTime={a.freeze.blockTime}>{a.freeze.blockTime}</time>
                    </span>
                    <Hash value={a.freeze.txHash} n={5} />
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </Panel3>
      </Reveal>
      <Reveal delay={140} className="h-full">
        <Panel3 title={c.alertsTitle} hint={c.alertsHint} count={alerts.length} tone="refused" none={c.alertsNone}>
          {shownAlerts.map((r) => (
            <li key={r.recordId} className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Ic icon={TriangleAlert} size={16} className="text-warning" />
                <span className="font-mono text-code text-fg">{r.reasonCode || r.status}</span>
                <span className="tp-num text-caption text-fg-muted">{usd6(r.amountUsd6)} USD</span>
              </div>
              {r.reasonText ? <p className="text-caption text-fg-muted">{r.reasonText[lang]}</p> : null}
              <div className="flex flex-wrap items-center gap-2 text-caption text-fg-muted">
                <span>
                  {r.originatorInstitution} → {r.beneficiaryInstitution || "-"}
                </span>
                <Hash value={r.recordId} n={5} />
              </div>
            </li>
          ))}
        </Panel3>
      </Reveal>
    </div>
  );
}
