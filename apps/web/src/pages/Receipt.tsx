import { ArrowLeft, ArrowRight } from "lucide-react";
import type { CSSProperties } from "react";
import { type Approval, type FlowEvent, type FlowRow, STATIC, useJson, type World } from "../api";
import { explorerTx } from "../explorer";
import { useI18n } from "../i18n";
import { href, useRoute } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  Hash,
  Inline,
  LinkButton,
  Loading,
  Panel,
  stateTone,
  TableWrap,
  Tick,
  type Tone,
  Unavailable,
} from "../ui";
import { EventRow, SCENARIOS } from "./control-room/Console";
import { RC } from "./receipt/copy";
import { HandsScene } from "./receipt/HandsScene";
import { MandateValue, mandateEntries, Row } from "./receipt/mandate";

type FlowDetail = FlowRow & { events?: FlowEvent[]; approvals?: Approval[]; hspCalls?: unknown[] };
type Recorded = {
  generatedAt: string;
  mode: string;
  payments: {
    report: string;
    flowId: string;
    scenario: string;
    status?: string;
    attributionVerified?: boolean | null;
    txHash?: string | null;
    chainId?: number | null;
  }[];
};

const SCENE_VARS = { "--scene-h": "100svh" } as CSSProperties;

/**
 * Payment receipt (/flows/:id). Template "Kindred" on top (two hands settling, drawn as a live dot-matrix); below it the
 * receipt itself: summary, mandate, checks, timeline, HSP identifiers and transactions, all read from the node's record of
 * the flow. The static site shows what the recorded proof.json holds for the payment.
 */
export default function ReceiptPage() {
  const { params } = useRoute();
  const id = params.id ?? "";
  return STATIC ? <RecordedReceipt key={id} id={id} /> : <LiveReceipt key={id} id={id} />;
}

/** A row of the summary list: a missing value is "unavailable", never a guess. */
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

function LiveReceipt({ id }: { id: string }) {
  const { lang } = useI18n();
  const c = RC[lang];
  const flow = useJson<FlowDetail>(`/api/flows/${encodeURIComponent(id)}`, 5_000);
  const world = useJson<World>("/api/world");
  const f = flow.data;
  const notFound = flow.error?.startsWith("404");
  return (
    <div style={SCENE_VARS}>
      <HandsScene
        routePath={`/flows/${encodeURIComponent(id)}`}
        flowLine={f ? `${c.eyebrow} · ${f.scenario} · ${f.id.slice(-8)}` : undefined}
        anchoredOn={world.data?.mode === "live" ? "hsk" : "sandbox"}
      />
      <Continuation id="receipt" skin="dots" seamFrom="var(--tp-surface)">
        <SectionHead
          eyebrow={c.eyebrowTitle}
          title={
            <>
              <span className="tp-dim">{c.title[0]}</span> {c.title[1]}
            </>
          }
          lead={c.lead}
        />
        <div className="mt-8 space-y-6">
          {!f ? (
            notFound ? (
              <Card title={c.notFoundTitle}>
                <p className="mb-4 text-body-sm text-fg-muted">{c.notFoundBody}</p>
                <Actions />
              </Card>
            ) : flow.error ? (
              <Inline tone="warning">{`${c.loadError} (${flow.error}).`}</Inline>
            ) : (
              <Loading rows={4} />
            )
          ) : (
            <ReceiptBody f={f} world={world.data} />
          )}
        </div>
      </Continuation>
    </div>
  );
}

function Actions({ flowId }: { flowId?: string }) {
  const { lang } = useI18n();
  const c = RC[lang];
  return (
    <div className="flex flex-wrap gap-3">
      <LinkButton variant="primary" pill href={href("/app")}>
        <ArrowLeft size={16} aria-hidden="true" />
        {c.back}
      </LinkButton>
      <LinkButton variant="outline" pill href={href("/proof")}>
        {c.proof}
        <ArrowRight size={16} aria-hidden="true" />
      </LinkButton>
      {flowId && (
        <LinkButton variant="outline" pill href={href(`/verify/${encodeURIComponent(flowId)}`)}>
          {c.verifyIt}
          <ArrowRight size={16} aria-hidden="true" />
        </LinkButton>
      )}
    </div>
  );
}

function ReceiptBody({ f, world }: { f: FlowDetail; world: World | null }) {
  const { lang } = useI18n();
  const c = RC[lang];
  const kindLabel: Record<Approval["kind"], string> = {
    "step-up": c.kindStepUp,
    "pre-sign": c.kindPreSign,
    "pre-submit": c.kindPreSubmit,
  };
  const statusLabel: Record<string, string> = {
    approved: c.approved,
    pending: c.pending,
    declined: c.declined,
    expired: c.expired,
  };
  const tone = stateTone(f.state);
  const sc = SCENARIOS.find((s) => s.id === f.scenario);
  const approvals = f.approvals ?? [];
  const approval = approvals.find((a) => a.kind === "pre-sign") ?? approvals[0];
  const shown = approval?.shown;
  const data = f.data as { recordId?: unknown; verification?: { ok?: unknown } };
  const recordId = str(data.recordId);
  const verified = typeof data.verification?.ok === "boolean" ? data.verification.ok : undefined;
  const events = [...(f.events ?? [])].sort((a, b) => a.seq - b.seq);
  const txs = events
    .filter((e) => e.proof?.txHash)
    .map((e) => ({
      kind: e.proof?.kind ?? "tx",
      hash: e.proof?.txHash as string,
      url: e.proof?.url ?? null,
      chainId: e.proof?.chainId,
    }));
  const hsp = events.filter((e) => e.proof?.paymentRequestId || e.proof?.flowIdHsp);
  const mandate = world?.mandate && Object.keys(world.mandate).length ? world.mandate : null;

  return (
    <>
      <Reveal>
        <Card highlight className="tp-ticket">
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <Badge tone={tone}>{f.reason ?? f.state}</Badge>
            <Chip>{f.scenario}</Chip>
            {sc && <span className="text-body-sm text-fg-muted">{sc[lang]}</span>}
          </div>
          <div className="mb-6">
            <div className="tp-num font-display text-display text-fg">
              {shown ? `${shown.usd} USD` : <Unavailable />}
            </div>
            {shown?.krwIndicative && <div className="text-caption text-fg-muted">{shown.krwIndicative}</div>}
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-body-sm sm:grid-cols-[13rem_1fr]">
            <Row label={c.flow}>
              <Hash value={f.id} full />
            </Row>
            <Row label={c.status}>{f.state}</Row>
            <Row label={c.created}>
              <time dateTime={f.createdAt} className="tp-num">
                {f.createdAt}
              </time>
            </Row>
            {f.reason && <Row label={c.reason}>{f.reason}</Row>}
            <Row label={c.payee}>{shown ? <Hash value={shown.payTo} full /> : undefined}</Row>
            <Row label={c.payer}>{shown ? <Hash value={shown.payer} full /> : undefined}</Row>
            <Row label={c.raw}>
              {shown ? <span className="tp-num font-mono">{shown.tokenTotalRaw}</span> : undefined}
            </Row>
            <Row label={c.network}>{shown?.network}</Row>
            <Row label={c.team}>{shown?.merchantName}</Row>
            <Row label={c.record}>{recordId ? <Hash value={recordId} n={10} /> : undefined}</Row>
            <Row label={c.verified}>
              {verified === undefined ? undefined : (
                <Badge tone={verified ? "verified" : "refused"}>{verified ? c.yes : c.no}</Badge>
              )}
            </Row>
          </dl>
        </Card>
      </Reveal>

      <div className="grid gap-6 lg:grid-cols-2">
        <Reveal>
          <Card title={c.mandate} className="h-full">
            <p className="mb-3 text-body-sm text-fg-muted">{c.mandateHint}</p>
            {mandate ? (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-body-sm sm:grid-cols-[10rem_1fr]">
                {mandateEntries(mandate).map(([k, v]) => (
                  <Row key={k} label={c.mandateLabels[k] ?? k}>
                    <MandateValue k={k} v={v} />
                  </Row>
                ))}
              </dl>
            ) : (
              <Unavailable />
            )}
          </Card>
        </Reveal>
        <Reveal delay={80}>
          <Card title={c.checks} className="h-full">
            <p className="mb-3 text-body-sm text-fg-muted">{c.checksHint}</p>
            {!approvals.length ? (
              <EmptyState title={c.noApprovals} />
            ) : (
              <div className="space-y-4">
                {approvals.map((a) => (
                  <Panel key={a.id}>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="font-display text-title text-fg">{kindLabel[a.kind]}</span>
                      <Badge
                        tone={a.status === "approved" ? "cleared" : a.status === "pending" ? "pending" : "neutral"}
                      >
                        {statusLabel[a.status] ?? a.status}
                      </Badge>
                    </div>
                    <ul className="space-y-1">
                      {a.shown.checks.map((ck) => (
                        <Tick key={ck.label} ok={ck.ok}>
                          {ck.label}
                        </Tick>
                      ))}
                    </ul>
                  </Panel>
                ))}
              </div>
            )}
          </Card>
        </Reveal>
      </div>

      <Reveal>
        <Card title={c.timeline}>
          {!events.length ? (
            <EmptyState title={c.noEvents} />
          ) : (
            <ol>
              {events.map((e) => (
                <EventRow key={`${e.flowId}-${e.seq}`} e={e} />
              ))}
            </ol>
          )}
        </Card>
      </Reveal>

      <div className="grid gap-6 lg:grid-cols-2">
        <Reveal>
          <Card title={c.hsp} className="h-full">
            <p className="mb-3 text-body-sm text-fg-muted">{c.hspHint}</p>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-body-sm sm:grid-cols-[10rem_1fr]">
              {hsp.length ? (
                hsp.flatMap((e) => [
                  <Row key={`${e.seq}-p`} label="payment_request_id">
                    {e.proof?.paymentRequestId ? <Hash value={e.proof.paymentRequestId} n={12} /> : undefined}
                  </Row>,
                  <Row key={`${e.seq}-f`} label="flow_id">
                    {e.proof?.flowIdHsp ? <Hash value={e.proof.flowIdHsp} n={12} /> : undefined}
                  </Row>,
                ])
              ) : (
                <Row label="flow_id" />
              )}
              <Row label={c.hspCalls}>
                {f.hspCalls ? <span className="tp-num">{f.hspCalls.length}</span> : undefined}
              </Row>
            </dl>
          </Card>
        </Reveal>
        <Reveal delay={80}>
          <Card title={c.txs} className="h-full">
            <p className="mb-3 text-body-sm text-fg-muted">{c.txsHint}</p>
            {!txs.length ? (
              <EmptyState title={c.noTxs} />
            ) : (
              <ul className="space-y-2">
                {txs.map((x) => (
                  <li key={x.hash} className="flex flex-wrap items-center gap-2 text-body-sm">
                    <Chip>{x.kind}</Chip>
                    {x.chainId !== undefined && (
                      <span className="tp-num text-caption text-fg-muted">chain {x.chainId}</span>
                    )}
                    <Hash value={x.hash} url={x.url} n={10} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </Reveal>
      </div>

      <Actions flowId={f.id} />
    </>
  );
}

function RecordedReceipt({ id }: { id: string }) {
  const { lang } = useI18n();
  const c = RC[lang];
  const proof = useJson<Recorded>("./proof.json");
  const p = proof.data;
  const pay = p?.payments.find((x) => x.flowId === id);
  const rail: Tone = p?.mode.startsWith("live") ? "real" : "simulated";
  return (
    <div style={SCENE_VARS}>
      <HandsScene
        routePath={`/flows/${encodeURIComponent(id)}`}
        flowLine={pay ? `${c.eyebrow} · ${pay.scenario} · ${id.slice(-8)}` : undefined}
      />
      <Continuation id="receipt" skin="dots" seamFrom="var(--tp-surface)">
        <SectionHead
          eyebrow={c.eyebrowTitle}
          title={
            <>
              <span className="tp-dim">{c.title[0]}</span> {c.title[1]}
            </>
          }
          lead={c.recordedLead}
        />
        <div className="mt-8 space-y-6">
          {!p ? (
            proof.error ? (
              <Inline tone="warning">{`${c.loadError} (${proof.error}).`}</Inline>
            ) : (
              <Loading rows={3} />
            )
          ) : !pay ? (
            <Card title={c.notFoundTitle}>
              <p className="mb-4 text-body-sm text-fg-muted">{c.notFoundBody}</p>
              <Actions />
            </Card>
          ) : (
            <Reveal>
              <Card highlight className="tp-ticket" title={c.recorded} right={<Badge tone={rail}>{p.mode}</Badge>}>
                <dl className="mb-5 grid grid-cols-1 gap-x-6 gap-y-2.5 text-body-sm sm:grid-cols-[13rem_1fr]">
                  <Row label={c.flow}>
                    <Hash value={pay.flowId} full />
                  </Row>
                  <Row label={c.scenario}>{pay.scenario}</Row>
                  <Row label={c.status}>{pay.status}</Row>
                  <Row label={c.attribution}>
                    {pay.attributionVerified === undefined || pay.attributionVerified === null
                      ? undefined
                      : pay.attributionVerified
                        ? c.yes
                        : c.no}
                  </Row>
                  <Row label={c.txs}>
                    {pay.txHash ? (
                      <Hash value={pay.txHash} url={explorerTx(pay.chainId, pay.txHash)} n={10} />
                    ) : undefined}
                  </Row>
                </dl>
                <div className="mb-2 text-overline font-semibold uppercase text-fg-subtle">{c.report}</div>
                <TableWrap label={c.report}>
                  <pre className="font-mono text-code leading-5 text-fg">{pay.report}</pre>
                </TableWrap>
              </Card>
            </Reveal>
          )}
          <Actions {...(pay ? { flowId: pay.flowId } : {})} />
        </div>
      </Continuation>
    </div>
  );
}
