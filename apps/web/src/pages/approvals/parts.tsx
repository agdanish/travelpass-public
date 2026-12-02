import { useEffect, useState } from "react";
import { type Approval, post, tokens } from "../../api";
import { useI18n } from "../../i18n";
import { Hash, Tick } from "../../ui";

/** Quote countdown: a timer (not a live region); turns to the warning colour under a minute. */
export function Countdown({ until }: { until?: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  if (!until) return null;
  const s = Math.max(0, Math.round((Date.parse(until) - now) / 1000));
  return (
    <span role="timer" className={`tp-num font-mono text-amount ${s < 60 ? "font-semibold text-warning" : "text-fg"}`}>
      {`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}
    </span>
  );
}

const row = "grid gap-x-4 gap-y-0.5 sm:grid-cols-[9.5rem_1fr]";

/** What the person is asked to approve: exactly the values the node will sign or submit. */
export function ApprovalFacts({ approval }: { approval: Approval }) {
  const { t } = useI18n();
  return (
    <dl className="space-y-3 text-body-sm">
      <div className={row}>
        <dt className="text-fg-muted">{t("recipient")}</dt>
        <dd>
          <Hash value={approval.shown.payTo} full />
        </dd>
      </div>
      <div className={row}>
        <dt className="text-fg-muted">{t("payer")}</dt>
        <dd>
          <Hash value={approval.shown.payer} full />
        </dd>
      </div>
      <div className={row}>
        <dt className="text-fg-muted">{t("raw")}</dt>
        <dd className="tp-num font-mono text-amount text-fg">{approval.shown.tokenTotalRaw}</dd>
      </div>
      <div className={row}>
        <dt className="text-fg-muted">{t("human")}</dt>
        <dd className="tp-num">
          <span className="text-body font-semibold">
            {approval.shown.tokenAmountHuman} · {approval.shown.usd} USD
          </span>
          {approval.shown.krwIndicative ? (
            <span className="block text-caption text-fg-muted">{approval.shown.krwIndicative}</span>
          ) : null}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-fg-muted">{t("network")}</dt>
        <dd>{approval.shown.network}</dd>
      </div>
      <div className={row}>
        <dt className="text-fg-muted">{t("merchant")}</dt>
        <dd>{approval.shown.merchantName}</dd>
      </div>
    </dl>
  );
}

/** The verify-before-sign checks the node ran. Approve stays disabled while any of them is red. */
export function ApprovalChecks({ approval }: { approval: Approval }) {
  const { t } = useI18n();
  return (
    <div>
      <div className="mb-1 text-overline font-semibold uppercase text-fg-subtle">{t("checks")}</div>
      <ul className="space-y-1">
        {approval.shown.checks.map((c) => (
          <Tick key={c.label} ok={c.ok}>
            {c.label}
          </Tick>
        ))}
      </ul>
    </div>
  );
}

/** A human's answer to one approval. The token is remembered for the next one (not needed in the sandbox). */
export async function decideApproval(id: string, action: "approve" | "decline", token: string) {
  tokens.set("approver", token);
  await post(`/api/approvals/${id}/${action}`, {}, token || undefined);
}
