import { CircleCheck, CircleX, Minus, Snowflake, TriangleAlert } from "lucide-react";
import { useState } from "react";
import {
  type FlowEvent,
  type FlowRow,
  get,
  type LedgerRecord,
  post,
  tokens,
  usd6,
  useJson,
  type World,
} from "../../api";
import { useI18n } from "../../i18n";
import { Badge, Button, Card, Hash, Ic, Inline, inputClass, Panel, stateTone, TableWrap, TD, TH, Tick } from "../../ui";
import { AP } from "../approvals/copy";
import { CF } from "./copy";

type Report = {
  verdict: string;
  reasonCode?: string;
  screeningInstitutionId: string;
  subjectRole: string;
  checks: { id: string; result: string; detail: string }[];
  explanation?: { en: string; ko: string };
};

/** One screening check result: icon + text, so PASS / WARN / FAIL are never only a colour. */
function CheckResult({ result }: { result: string }) {
  if (result === "PASS")
    return (
      <span className="flex items-center gap-1 text-success">
        <Ic icon={CircleCheck} size={14} />
        {result}
      </span>
    );
  if (result === "SKIP")
    return (
      <span className="flex items-center gap-1 text-fg-subtle">
        <Ic icon={Minus} size={14} />
        {result}
      </span>
    );
  if (result === "WARN")
    return (
      <span className="flex items-center gap-1 text-warning">
        <Ic icon={TriangleAlert} size={14} />
        {result}
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-danger">
      <Ic icon={CircleX} size={14} />
      {result}
    </span>
  );
}

function ScreeningReport({ r }: { r: Report }) {
  const { lang } = useI18n();
  return (
    <Panel>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-body-sm">
          <span className="font-semibold">{r.screeningInstitutionId}</span>{" "}
          <span className="text-fg-muted">
            {lang === "ko" ? `${r.subjectRole} 심사` : `screened the ${r.subjectRole}`}
          </span>
        </div>
        <Badge tone={stateTone(r.verdict)}>
          {r.verdict}
          {r.reasonCode ? ` · ${r.reasonCode}` : ""}
        </Badge>
      </div>
      <ul className="space-y-1">
        {r.checks.map((c) => (
          <li key={c.id} className="grid grid-cols-[9rem_4.5rem_1fr] items-start gap-2 text-caption">
            <span className="font-mono text-fg-muted">{c.id}</span>
            <CheckResult result={c.result} />
            <span className="text-fg">{c.detail}</span>
          </li>
        ))}
      </ul>
      {r.explanation && <p className="mt-2 text-caption text-fg-muted">{r.explanation[lang]}</p>}
    </Panel>
  );
}

function RecordsTable({
  records,
  onPick,
  action,
  label,
}: {
  records: LedgerRecord[];
  onPick?: (r: LedgerRecord) => void;
  action?: string;
  label: string;
}) {
  const { lang } = useI18n();
  const ko = lang === "ko";
  return (
    <TableWrap label={label}>
      <table className="w-full min-w-[44rem] text-left text-body-sm">
        <thead>
          <tr className="border-b border-line">
            <th className={TH}>{ko ? "기록" : "record"}</th>
            <th className={TH}>{ko ? "상태" : "status"}</th>
            <th className={TH}>{ko ? "경로" : "route"}</th>
            <th className={`${TH} text-right`}>USD</th>
            <th className={TH}>{ko ? "HSK 트랜잭션" : "HSK txs"}</th>
            {action && (
              <th className={TH}>
                <span className="sr-only">{action}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.recordId} className="border-b border-line last:border-b-0 hover:bg-hover">
              <td className={TD}>
                <Hash value={r.recordId} />
              </td>
              <td className={TD}>
                <Badge tone={stateTone(r.status)}>{r.status}</Badge>
                {r.reasonCode && <div className="mt-1 font-mono text-caption text-danger">{r.reasonCode}</div>}
              </td>
              <td className={`${TD} text-caption text-fg-muted`}>
                {r.originatorInstitution} → {r.beneficiaryInstitution || "-"}
              </td>
              <td className={`${TD} tp-num text-right`}>{usd6(r.amountUsd6)}</td>
              <td className={TD}>
                <div className="flex flex-col gap-1">
                  {r.txs.map((t) => (
                    <span key={t.hash} className="inline-flex items-center gap-1 text-caption text-fg-muted">
                      {t.kind} <Hash value={t.hash} url={t.url} n={4} />
                    </span>
                  ))}
                </div>
              </td>
              {action && (
                <td className={`${TD} text-right`}>
                  <Button variant="outline" size="sm" onClick={() => onPick?.(r)}>
                    {action}
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

function InstitutionTab({ id, world, records }: { id: string; world: World; records: LedgerRecord[] }) {
  const { t, lang } = useI18n();
  const cf = CF[lang];
  const [token, setToken] = useState(tokens.get("admin"));
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [reportError, setReportError] = useState(false);
  const flows = useJson<FlowRow[]>("/api/flows");
  const agents = world.agents.filter((a) => a.institutionId === id);
  const mine = records.filter((r) => r.originatorInstitution === id || r.beneficiaryInstitution === id);
  const setStatus = async (address: string, status: "Frozen" | "Active") => {
    setMsg(null);
    tokens.set("admin", token);
    try {
      const r = await post<{ txHash: string; blockTime: string }>(
        `/api/institutions/${id}/agents/${address}/status`,
        { status, reason: "SUSPICIOUS_ACTIVITY" },
        token || undefined,
      );
      // Name the chain the node really wrote to: on the sandbox that is a local anvil chain, never "HSK".
      const chain = world.ledger.label.startsWith("HSK") ? "HSK" : world.ledger.label;
      setMsg({ text: `${status} on ${chain} - tx ${r.txHash.slice(0, 12)}… at ${r.blockTime}`, ok: true });
    } catch (e) {
      setMsg({ text: (e as Error).message, ok: false });
    }
  };
  const pick = async (r: LedgerRecord) => {
    setReportError(false);
    const f = flows.data?.find(
      (x) => (x.data as { recordId?: string }).recordId?.toLowerCase() === r.recordId.toLowerCase(),
    );
    if (!f) return setReports([]);
    try {
      const detail = await get<{ events: FlowEvent[] }>(`/api/flows/${f.id}`);
      const out: Report[] = [];
      for (const e of detail.events) {
        const d = e.data ?? {};
        for (const k of ["beneficiaryScreening", "originatorScreening", "report"]) if (d[k]) out.push(d[k] as Report);
      }
      setReports(out);
    } catch {
      // A failed read is said, never a button that silently does nothing.
      setReports(null);
      setReportError(true);
    }
  };
  return (
    <div className="space-y-4">
      <Card title={t("agents")}>
        <ul className="divide-y divide-line">
          {agents.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0">
              <div className="min-w-[220px] flex-1">
                <div className="font-medium text-fg">{a.name}</div>
                <div className="text-caption text-fg-muted">{a.principal.legalName}</div>
                <Hash value={a.address} url={a.addressUrl ?? null} />
              </div>
              <Badge tone={a.onchain.denyReason ? "refused" : stateTone(a.onchain.status)}>
                {a.onchain.denyReason ? `DENY-LISTED · ${a.onchain.denyReason}` : a.onchain.status}
              </Badge>
              {a.freeze && <span className="text-caption text-fg-muted">frozen at {a.freeze.blockTime}</span>}
              <Button
                variant="danger-outline"
                size="sm"
                icon={Snowflake}
                disabled={a.onchain.status === "Frozen"}
                onClick={() => void setStatus(a.address, "Frozen")}
              >
                {t("freeze")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={a.onchain.status !== "Frozen"}
                onClick={() => void setStatus(a.address, "Active")}
              >
                {t("unfreeze")}
              </Button>
            </li>
          ))}
        </ul>
        <label className="mt-3 block text-body-sm font-medium text-fg-muted">
          {t("token")}
          <input
            className={`mt-1 md:w-80 ${inputClass}`}
            type="password"
            value={token}
            placeholder={AP[lang].tokenPlaceholder}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        {msg && <Inline tone={msg.ok ? "cleared" : "refused"}>{msg.text}</Inline>}
      </Card>
      <Card title={t("records")}>
        <RecordsTable records={mine} onPick={(r) => void pick(r)} action="Screening" label={t("records")} />
      </Card>
      {reportError ? <Inline tone="refused">{cf.screeningFailed}</Inline> : null}
      {reports && (
        <Card title={cf.screeningTitle}>
          <p className="mb-3 text-body-sm text-fg-muted">{cf.screeningNote}</p>
          {reports.length ? (
            <div className="grid gap-3 md:grid-cols-2">
              {reports.map((r) => (
                <ScreeningReport key={`${r.screeningInstitutionId}-${r.subjectRole}`} r={r} />
              ))}
            </div>
          ) : (
            <p className="text-body-sm text-fg-muted">
              {lang === "ko"
                ? "이 노드의 기록에는 이 기록에 대한 심사 결과가 없습니다."
                : "No screening for this record in this node's history."}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}

type Opened = {
  checks: { label: string; ok: boolean }[];
  allChecksPass: boolean;
  status: string;
  originator: unknown;
  beneficiary: unknown;
  mandate: Record<string, unknown> | null;
};

function RegulatorTab({ records }: { records: LedgerRecord[] }) {
  const { t, lang } = useI18n();
  const [token, setToken] = useState(tokens.get("regulator"));
  const [opened, setOpened] = useState<Opened | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const log = useJson<{ recordId: string; at: string; who: string; allChecksPass: boolean }[]>(
    "/api/regulator/log",
    5_000,
  );
  const open = async (r: LedgerRecord) => {
    setErr(null);
    tokens.set("regulator", token);
    try {
      setOpened(await post<Opened>("/api/regulator/open", { recordId: r.recordId }, token || undefined));
      void log.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="space-y-4">
      <Card title={`${t("regulator")} - Demo Supervisory Authority (fictional)`}>
        <p className="mb-3 text-body-sm text-fg-muted">
          {lang === "ko"
            ? "API는 무결성 확인 후 선택한 기록을 반환하고 접근을 기록합니다. 공유 감독기관 키는 다른 기록도 복호화할 수 있어, 기록별 암호학적 권한 제한은 아닙니다."
            : "The API checks a selected record before disclosure and logs access. The shared regulator key can decrypt other available records; this is not per-record cryptographic authorization."}
        </p>
        <label className="mb-3 block text-body-sm font-medium text-fg-muted">
          {t("token")}
          <input
            className={`mt-1 md:w-80 ${inputClass}`}
            type="password"
            value={token}
            placeholder={AP[lang].tokenPlaceholder}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <RecordsTable records={records} onPick={(r) => void open(r)} action={t("open")} label={t("records")} />
        {err && <Inline tone="refused">{err}</Inline>}
      </Card>
      {opened && (
        <Card
          title={lang === "ko" ? "무결성 검사와 복호화된 내용" : "Integrity checks + decrypted view"}
          right={
            <Badge tone={opened.allChecksPass ? "verified" : "refused"}>
              {opened.allChecksPass ? "ALL CHECKS PASS" : "CHECK FAILED"}
            </Badge>
          }
        >
          <ul className="mb-4 space-y-1">
            {opened.checks.map((c) => (
              <Tick key={c.label} ok={c.ok}>
                {c.label}
              </Tick>
            ))}
          </ul>
          <div className="grid gap-3 md:grid-cols-3">
            {[
              ["Originator (IVMS101 + KR profile)", opened.originator],
              ["Beneficiary", opened.beneficiary],
              ["Signed mandate (KYA)", opened.mandate],
            ].map(([label, v]) => (
              <Panel key={String(label)}>
                <div className="mb-1 text-overline font-semibold uppercase text-fg-subtle">{String(label)}</div>
                <TableWrap label={String(label)}>
                  <pre className="max-h-72 whitespace-pre-wrap break-all font-mono text-code text-fg">
                    {JSON.stringify(v, null, 2)}
                  </pre>
                </TableWrap>
              </Panel>
            ))}
          </div>
        </Card>
      )}
      <Card title={t("accessLog")}>
        <ul className="divide-y divide-line text-body-sm">
          {log.data?.map((l) => (
            <li key={`${l.recordId}-${l.at}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0">
              <span className="tp-num font-mono text-code text-fg-subtle">{l.at}</span>
              <Hash value={l.recordId} />
              <span className="text-fg">{l.who}</span>
              <Badge tone={l.allChecksPass ? "verified" : "refused"}>{l.allChecksPass ? "verified" : "mismatch"}</Badge>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export type Tab = "HANGANG-KR" | "HARBOUR-HK" | "REGULATOR";
export const TAB_IDS: Tab[] = ["HANGANG-KR", "HARBOUR-HK", "REGULATOR"];
const TABS: readonly (readonly [Tab, string])[] = [
  ["HANGANG-KR", "Hangang Custody (KR)"],
  ["HARBOUR-HK", "Harbourline Securities (HK)"],
  ["REGULATOR", "Regulator"],
];

/** The working console: institution switcher, the agents with Freeze / Unfreeze, the records with their screening, the regulator view. */
export function ConsoleView({
  world,
  records,
  tab,
  onTab,
}: {
  world: World;
  records: LedgerRecord[];
  tab: Tab;
  onTab: (t: Tab) => void;
}) {
  return (
    <div className="space-y-4">
      {/* Segmented control: buttons with aria-pressed (the tests click them as buttons), not role="tab". */}
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">Institution</legend>
        {TABS.map(([id, label]) => (
          <Button
            key={id}
            variant={tab === id ? "tonal" : "ghost"}
            pill
            aria-pressed={tab === id}
            onClick={() => onTab(id)}
          >
            {label}
          </Button>
        ))}
      </fieldset>
      {tab === "REGULATOR" ? (
        <RegulatorTab records={records} />
      ) : (
        <InstitutionTab key={tab} id={tab} world={world} records={records} />
      )}
    </div>
  );
}
