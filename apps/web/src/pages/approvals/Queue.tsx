import { useState } from "react";
import type { Approval } from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { Reveal } from "../../scene/Scene";
import { Badge, Button, Inline, inputClass, LinkButton, Panel, type Tone } from "../../ui";
import { AP, type Kind } from "./copy";
import { ApprovalChecks, ApprovalFacts, Countdown, decideApproval } from "./parts";

const stamp = (iso: string | undefined, lang: string) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat(lang === "ko" ? "ko-KR" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
};

function RequestCard({
  approval,
  token,
  onDone,
}: {
  approval: Approval;
  token: string;
  onDone: (a: Approval, action: "approve" | "decline") => void;
}) {
  const { lang, t } = useI18n();
  const c = AP[lang];
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allOk = approval.shown.checks.every((x) => x.ok);
  const decide = async (action: "approve" | "decline") => {
    setBusy(action);
    setError(null);
    try {
      await decideApproval(approval.id, action, token);
      onDone(approval, action);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const titleId = `ixq-${approval.id}`;
  return (
    <li>
      <article className="ixq-card" aria-labelledby={titleId}>
        <header className="ixq-head">
          <div>
            <h3 id={titleId} className="ixq-kind">
              {c.kinds[approval.kind]}
            </h3>
            <p className="ixq-hint">{c.kindHints[approval.kind]}</p>
          </div>
          <div className="ixq-meta">
            <div>
              {c.flow}{" "}
              <a className="ixq-flow" href={href(`/flows/${approval.flowId}`)}>
                {approval.flowId}
              </a>
            </div>
            <div>
              {c.asked} {stamp(approval.createdAt, lang)}
            </div>
            {approval.shown.quoteExpiresAt ? (
              <div>
                {t("quoteExpires")} <Countdown until={approval.shown.quoteExpiresAt} />
              </div>
            ) : null}
          </div>
        </header>
        <div className="ixq-body">
          <ApprovalFacts approval={approval} />
          <ApprovalChecks approval={approval} />
        </div>
        {error ? <Inline tone="refused">{error}</Inline> : null}
        <footer className="ixq-foot">
          {!allOk ? <p className="ixq-red">{c.redNote}</p> : null}
          <div className="ixq-actions">
            <Button
              variant="primary"
              size="lg"
              disabled={!allOk || busy !== null}
              loading={busy === "approve"}
              onClick={() => void decide("approve")}
            >
              {t("approve")}
            </Button>
            <Button
              variant="danger-outline"
              size="lg"
              disabled={busy !== null}
              loading={busy === "decline"}
              onClick={() => void decide("decline")}
            >
              {t("decline")}
            </Button>
          </div>
        </footer>
      </article>
    </li>
  );
}

/** The requests waiting for a person, narrowed by the scene's kind pills. Every card is answered by a human click. */
export function RequestList({
  pending,
  hidden,
  token,
  onToken,
  onDone,
  onClear,
}: {
  pending: Approval[];
  /** Waiting requests the kind filter hides. */
  hidden: number;
  token: string;
  onToken: (v: string) => void;
  onDone: (a: Approval, action: "approve" | "decline") => void;
  onClear: () => void;
}) {
  const { lang, t } = useI18n();
  const c = AP[lang];
  if (!pending.length) {
    return (
      <div className="ixq-empty">
        <p className="ixq-empty-title">{hidden ? c.emptyFiltered(hidden) : c.emptyTitle}</p>
        {hidden ? (
          <Button variant="secondary" onClick={onClear}>
            {c.clearFilter}
          </Button>
        ) : (
          <>
            <p className="ixq-empty-body">{c.emptyBody}</p>
            <LinkButton variant="primary" href={href("/app")}>
              {c.emptyCta}
            </LinkButton>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <label className="ixq-token">
        <span>{t("token")}</span>
        <input
          className={inputClass}
          type="password"
          autoComplete="off"
          value={token}
          placeholder={c.tokenPlaceholder}
          onChange={(e) => onToken(e.target.value)}
        />
      </label>
      <ul className="ixq-list">
        {pending.map((a) => (
          <RequestCard key={a.id} approval={a} token={token} onDone={onDone} />
        ))}
      </ul>
    </div>
  );
}

const DECISION_TONE: Record<string, Tone> = { approved: "cleared", declined: "refused", expired: "warning" };

/** Requests a person (or, in the sandbox, the labelled auto-approver) already answered, newest first. */
export function History({ decided }: { decided: Approval[] | null }) {
  const { lang } = useI18n();
  const c = AP[lang];
  const [all, setAll] = useState(false);
  if (!decided) return null;
  if (!decided.length) return <p className="ixh-none">{c.histNone}</p>;
  const rows = all ? decided : decided.slice(0, 8);
  return (
    <div className="space-y-3">
      <ol className="ixh-list">
        {rows.map((a) => (
          <li key={a.id} className="ixh-row">
            <span className="ixh-kind">{c.kinds[a.kind]}</span>
            <span className="ixh-what">
              <a className="ixq-flow" href={href(`/flows/${a.flowId}`)}>
                {a.flowId}
              </a>
              <span className="ixh-amount">
                {a.shown.tokenAmountHuman} · {a.shown.usd} USD
              </span>
            </span>
            <span>
              <Badge tone={DECISION_TONE[a.status] ?? "neutral"}>{c.decisions[a.status] ?? a.status}</Badge>
            </span>
            <span className="ixh-by">
              {c.by} {a.decidedBy ?? "-"}
            </span>
            <time className="ixh-time" dateTime={a.decidedAt ?? a.createdAt}>
              {stamp(a.decidedAt ?? a.createdAt, lang)}
            </time>
          </li>
        ))}
      </ol>
      {decided.length > 8 ? (
        <Button variant="secondary" onClick={() => setAll(!all)}>
          {all ? c.showFewer : c.showAll(decided.length)}
        </Button>
      ) : null}
    </div>
  );
}

/** What each kind of approval means, and the rule that no AI answers one. Static text, true to the node. */
export function Meaning() {
  const { lang } = useI18n();
  const c = AP[lang];
  const kinds: Kind[] = ["pre-sign", "pre-submit", "step-up"];
  const items: [string, string][] = [
    ...kinds.map((k): [string, string] => [c.kinds[k], c.kindHints[k]]),
    [c.noAiTitle, c.noAiBody],
  ];
  return (
    <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(([title, body], i) => (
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
  );
}
