import { ArrowLeftRight, Bot, Landmark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type Approval,
  DEMO,
  type FlowEvent,
  type FlowRow,
  get,
  post,
  tokens,
  useEvents,
  useJson,
  type World,
} from "../../api";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  Hash,
  Ic,
  Inline,
  inputClass,
  Loading,
  ProvenanceBadge,
  stateTone,
  TONE_DOT,
} from "../../ui";
import { AP } from "../approvals/copy";
import { ApprovalChecks, ApprovalFacts, Countdown, decideApproval } from "../approvals/parts";
import { RC } from "../receipt/copy";
import { CR } from "./copy";

export const SCENARIOS = [
  {
    id: "S1",
    en: "Cross-border happy path - Mirae (KR) buys Kowloon's dataset (HK)",
    ko: "국경 간 정상 흐름 - 미래(한국)가 카오룽(홍콩) 데이터 구매",
  },
  {
    id: "S2",
    en: "Cheapest vendor is deny-listed - refused before the payer signs",
    ko: "최저가 판매자가 거래금지 - 지급인 서명 전에 거절",
  },
  {
    id: "S3",
    en: "Compromised vendor agent changes the payee - caught twice",
    ko: "판매 에이전트 탈취로 수취인 변경 - 이중 차단",
  },
  {
    id: "S5",
    en: "2.00 USD feed above the 1.00 USD mandate - one-time step-up",
    ko: "1.00 USD 위임 초과 2.00 USD - 1회 추가 승인",
  },
  { id: "S5b", en: "Four 0.30 USD slices in seconds - STRUCTURING", ko: "몇 초 만에 0.30 USD 4건 - 분할 결제 탐지" },
  {
    id: "VETO",
    en: "Receiving institution freezes its agent - the payment is refused",
    ko: "수취 기관이 자사 에이전트 동결 - 결제 거절",
  },
  {
    id: "PROCURE",
    en: "AI procurement - a plain-language objective becomes a bounded purchase",
    ko: "AI 조달 - 자연어 목표가 한도 내 구매로",
  },
] as const;

/**
 * Buttons on the console. The browser demo offers the runs captured from the real sandbox node: S5 and S5b (domestic,
 * same-institution payments) are left out because the payer signer requires two distinct institutions and voids them.
 * The node itself takes no VETO scenario (a freeze is done on /institutions) and starts PROCURE from /api/flows/objective.
 */
const RUNNABLE = SCENARIOS.filter((s) =>
  DEMO ? ["S1", "S2", "S3", "VETO", "PROCURE"].includes(s.id) : !["VETO", "PROCURE"].includes(s.id),
);

/** The human gate: a non-modal sheet with exactly what will be signed or submitted. Its body is shared with /approvals. */
function ApprovalDrawer({ approval, onDone }: { approval: Approval; onDone: () => void }) {
  const { t, lang } = useI18n();
  const [token, setToken] = useState(tokens.get("approver"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const allOk = approval.shown.checks.every((c) => c.ok);
  // A human decision is needed: move focus to the drawer when it opens (the page stays interactive: it is not modal).
  useEffect(() => heading.current?.focus(), []);
  const decide = async (action: "approve" | "decline") => {
    setBusy(true);
    setError(null);
    try {
      await decideApproval(approval.id, action, token);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const kind = {
    "step-up": "Step-up (over the mandate limit)",
    "pre-sign": "Before Signing",
    "pre-submit": "Before Submitting",
  }[approval.kind];
  return (
    <dialog
      open
      aria-labelledby="approval-title"
      className="fixed inset-x-0 bottom-0 z-30 m-0 max-h-[85vh] w-full max-w-none overflow-y-auto rounded-t-xl border-t border-primary-line bg-overlay p-0 text-fg shadow-lg md:inset-x-auto md:right-4 md:bottom-4 md:w-[460px] md:rounded-xl md:border"
    >
      <div className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-overline font-semibold uppercase text-primary-fg">{t("approvalNeeded")}</div>
            <h3 id="approval-title" ref={heading} tabIndex={-1} className="font-display text-h3 text-fg outline-none">
              {kind}
            </h3>
          </div>
          {approval.shown.quoteExpiresAt && (
            <div className="text-right text-caption text-fg-muted">
              {t("quoteExpires")}
              <div>
                <Countdown until={approval.shown.quoteExpiresAt} />
              </div>
            </div>
          )}
        </div>
        <ApprovalFacts approval={approval} />
        <ApprovalChecks approval={approval} />
        <label className="block text-body-sm font-medium text-fg-muted">
          {t("token")}
          <input
            className={`mt-1 ${inputClass}`}
            type="password"
            value={token}
            placeholder={AP[lang].tokenPlaceholder}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        {error && <Inline tone="refused">{error}</Inline>}
        {/* The decision stays in view on a small screen: the sheet scrolls, this bar does not. */}
        <div className="sticky bottom-0 -mx-5 -mb-5 space-y-2 border-t border-line bg-overlay px-5 py-4">
          {!allOk && <p className="text-caption text-danger">{AP[lang].redNote}</p>}
          <div className="flex gap-2">
            <Button
              variant="primary"
              className="flex-1"
              disabled={!allOk}
              loading={busy}
              onClick={() => void decide("approve")}
            >
              {t("approve")}
            </Button>
            <Button variant="danger-outline" className="flex-1" disabled={busy} onClick={() => void decide("decline")}>
              {t("decline")}
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

function CorridorSide({ world, id, city }: { world: World; id: string; city: string }) {
  const { t } = useI18n();
  const inst = world.institutions.find((i) => i.id === id);
  return (
    <div className="flex-1 rounded-lg border border-line bg-raised p-4">
      <div className="flex items-center gap-2 text-caption text-fg-muted">
        <Ic icon={Landmark} size={14} />
        {city} · {t("fictionalTag")}
      </div>
      <div className="mt-1 font-display text-title text-fg">{inst?.name}</div>
      <ul className="mt-3 space-y-2">
        {world.agents
          .filter((a) => a.institutionId === id)
          .map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 text-body-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Ic icon={Bot} className="text-fg-subtle" />
                <span className="truncate">{a.name.replace(" (fictional)", "")}</span>
              </span>
              <Badge tone={a.onchain.denyReason ? "refused" : stateTone(a.onchain.status)}>
                {a.onchain.denyReason ? "DENY-LISTED" : a.onchain.status}
              </Badge>
            </li>
          ))}
      </ul>
    </div>
  );
}

function Corridor({ world }: { world: World }) {
  return (
    <div className="flex flex-col items-stretch gap-4 md:flex-row md:items-center md:gap-0">
      <CorridorSide world={world} id="HANGANG-KR" city="Seoul · KR" />
      <div className="relative flex flex-col items-center gap-2 px-2 py-1 text-center text-caption text-fg-muted md:min-w-64 md:px-6">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-1/2 hidden border-t-2 border-dashed border-line-strong md:block"
        />
        <div className="relative flex items-center gap-1 rounded-pill border border-primary-line bg-surface px-3 py-1 font-display font-medium text-primary-fg">
          <Ic icon={ArrowLeftRight} /> A2A
        </div>
        <div className="relative bg-surface px-2">Travel Rule + signed mandate</div>
        {/* The labels name the chain the node really uses: a local anvil chain and the mock HSP are never shown as HSK Chain or HashKey HSP. */}
        <div className="relative rounded-sm border border-line bg-surface px-2 py-1">Ledger · {world.ledger.label}</div>
        <div className="relative rounded-sm border border-line bg-surface px-2 py-1">
          {world.mode === "live" ? "HashKey HSP QA" : "Simulated HSP"} · {world.settlement.label}
        </div>
      </div>
      <CorridorSide world={world} id="HARBOUR-HK" city="Hong Kong · HK" />
    </div>
  );
}

export function EventRow({ e }: { e: FlowEvent }) {
  const { lang } = useI18n();
  const ai = e.proof?.kind === "ai-rationale";
  const tone = stateTone(e.state);
  return (
    <li className="relative border-l-2 border-line pb-5 pl-5 last:border-l-transparent last:pb-0 motion-safe:animate-tp-enter">
      <span
        aria-hidden="true"
        className={`absolute top-1.5 -left-[7px] size-3 rounded-full ring-4 ring-surface ${TONE_DOT[tone]}`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <time dateTime={e.at} title={e.at} className="tp-num font-mono text-code text-fg-subtle">
          {e.at.slice(11, 19)} UTC
        </time>
        <Badge tone={tone}>{e.state}</Badge>
        <span className="text-caption text-fg-muted">{e.actor}</span>
        <ProvenanceBadge data={e.data} lang={lang} />
        {ai && (
          <Badge tone="neutral" icon={false}>
            AI · advisory
          </Badge>
        )}
      </div>
      <div className="mt-1 text-body-sm font-medium text-fg">{e.title[lang]}</div>
      {e.detail && <div className="break-words text-caption text-fg-muted">{e.detail}</div>}
      {e.proof?.txHash && (
        <div className="mt-2">
          <Chip>
            {e.proof.kind}
            <Hash value={e.proof.txHash} url={e.proof.url ?? null} />
          </Chip>
        </div>
      )}
      {e.proof?.paymentRequestId && (
        <div className="mt-2 flex flex-wrap gap-1">
          <Chip>payment_request_id {e.proof.paymentRequestId}</Chip>
          {e.proof.flowIdHsp && <Chip>flow_id {e.proof.flowIdHsp}</Chip>}
        </div>
      )}
    </li>
  );
}

/** All state of the console (data, selection, timeline, run). The page owns it so the scene's CTA can run a scenario too. */
export function useConsoleState() {
  const world = useJson<World>("/api/world", 5_000);
  const flows = useJson<FlowRow[]>("/api/flows", 4_000);
  const approvals = useJson<Approval[]>("/api/approvals?status=pending", 1_000);
  const [selected, setSelected] = useState<string | null>(null);
  const [events, setEvents] = useState<FlowEvent[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  // Events from the stream and from snapshots are merged (never replaced), so a snapshot that is
  // older than an event already received over SSE cannot drop that event from the timeline.
  const addEvents = (list: FlowEvent[]) =>
    setEvents((prev) => {
      const seen = new Set(prev.map((p) => `${p.flowId}:${p.seq}`));
      const fresh = list.filter((e) => !seen.has(`${e.flowId}:${e.seq}`));
      return fresh.length ? [...prev, ...fresh] : prev;
    });

  useEvents((e) => {
    addEvents([e]);
    if (!selected) setSelected(e.flowId);
    if (["DONE", "REFUSED", "FAILED", "VOIDED"].includes(e.state)) void flows.reload();
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh re-reads the snapshot on purpose
  useEffect(() => {
    if (!selected) return;
    void get<{ events: FlowEvent[] }>(`/api/flows/${selected}`)
      .then((f) => addEvents(f.events ?? []))
      .catch(() => undefined); // the stream and the next poll bring the events: a failed snapshot is not an action of the visitor
  }, [selected, refresh]);

  const shown = useMemo(
    () => events.filter((e) => e.flowId === selected).sort((a, b) => a.seq - b.seq),
    [events, selected],
  );
  const pending = approvals.data?.[0];

  /** Starts a scenario. A refusal by the node (budget, signer, validation) is kept in `runError`, never swallowed: the button must not look dead. */
  const run = async (scenario: string) => {
    setBusy(true);
    setRunError(null);
    try {
      const r = await post<{ flowId: string }>("/api/flows", { scenario });
      setSelected(r.flowId);
      setRefresh((n) => n + 1);
      void flows.reload();
    } catch (e) {
      setRunError(`${scenario}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return { world, flows, approvals, selected, setSelected, shown, pending, busy, run, runError };
}

export type ConsoleState = ReturnType<typeof useConsoleState>;

/** The working console: corridor, scenarios, recent flows, live timeline and the approval drawer. */
export function ConsoleView({ c }: { c: ConsoleState }) {
  const { t, lang } = useI18n();
  const { world, flows, approvals, selected, setSelected, shown, pending, busy, run, runError } = c;

  if (world.error)
    return (
      <Card title="API">
        {lang === "ko" ? "노드 서비스에 연결할 수 없습니다" : "The node service is not reachable"} ({world.error}).{" "}
        {lang === "ko" ? "다음 명령으로 시작하세요:" : "Start it with"} <code>pnpm demo</code>
        {lang === "ko" ? "" : "."}
      </Card>
    );
  if (!world.data) return <Loading rows={4} />;
  const w = world.data;

  return (
    <div className="space-y-4">
      <Card title={`${w.institutions.length} institutions · ${w.agents.length} agents · team "${w.merchantName}"`}>
        <Corridor world={w} />
      </Card>
      {runError ? <Inline tone="refused">{`${CR[lang].runFailed} (${runError})`}</Inline> : null}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[360px_1fr]">
        <div className="min-w-0 space-y-4">
          <Card title={t("scenarios")}>
            <ul className="space-y-3">
              {RUNNABLE.map((s) => (
                <li key={s.id} className="flex items-start gap-3">
                  <Button variant="tonal" size="sm" className="shrink-0" disabled={busy} onClick={() => void run(s.id)}>
                    {t("run")} {s.id}
                  </Button>
                  <span className="pt-1 text-body-sm text-fg">{s[lang]}</span>
                </li>
              ))}
              <li className="text-caption text-fg-muted">
                {lang === "ko" ? "S4: " : "S4: freeze the Kowloon agent in "}
                <a className="text-link underline underline-offset-2 hover:text-link-hover" href="#/compliance">
                  {lang === "ko" ? "컴플라이언스" : "Compliance"}
                </a>
                {lang === "ko"
                  ? "에서 카오룽 에이전트를 동결한 뒤 S1을 실행합니다(차단까지 걸린 시간). S6: 감독기관으로 기록 하나를 엽니다."
                  : ", then run S1 (time-to-stop). S6: open a record as the Regulator."}
              </li>
            </ul>
          </Card>
          <Card title={t("flows")}>
            {!flows.data?.length && <EmptyState title={t("noFlows")} />}
            <ul className="max-h-[360px] space-y-1 overflow-y-auto">
              {flows.data?.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(f.id)}
                    aria-current={selected === f.id ? "true" : undefined}
                    data-flow={f.id}
                    data-scenario={f.scenario}
                    data-state={f.state}
                    data-reason={f.reason ?? ""}
                    className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-body-sm transition-colors duration-150 hover:bg-hover ${selected === f.id ? "bg-hover" : ""}`}
                  >
                    <span className="font-mono text-code text-fg-muted">{f.scenario}</span>
                    <span className="flex-1 truncate font-mono text-code text-fg-subtle">{f.id.slice(-8)}</span>
                    <Badge tone={stateTone(f.state)}>{f.reason ?? f.state}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card
          title={t("timeline")}
          right={
            selected ? (
              <span className="flex items-center gap-3">
                <Chip>{selected.slice(-8)}</Chip>
                <a
                  className="text-body-sm text-link underline underline-offset-2 hover:text-link-hover"
                  href={href(`/flows/${selected}`)}
                  aria-label={`${RC[lang].openReceipt} ${selected.slice(-8)}`}
                >
                  {RC[lang].openReceipt}
                </a>
              </span>
            ) : null
          }
        >
          {!shown.length ? (
            <EmptyState title={t("noFlows")} />
          ) : (
            <div role="log" aria-label={t("timeline")}>
              <ol>
                {shown.map((e) => (
                  <EventRow key={`${e.flowId}-${e.seq}`} e={e} />
                ))}
              </ol>
            </div>
          )}
        </Card>
      </div>
      {pending && <ApprovalDrawer key={pending.id} approval={pending} onDone={() => void approvals.reload()} />}
    </div>
  );
}
