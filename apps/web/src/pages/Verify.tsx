import { ArrowLeft, ArrowRight } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type FlowRow, get, STATIC, short, useJson } from "../api";
import { useI18n } from "../i18n";
import { href, useRoute } from "../router";
import { scrollToId, useMotion } from "../scene/motion";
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
  Tick,
  type Tone,
  Unavailable,
} from "../ui";
import { BundleVerifier } from "./verify/BundleVerifier";
import { VF } from "./verify/copy";
import { EyeScene } from "./verify/EyeScene";
import type { Tint } from "./verify/eye/engine";
import { type Outcome, type ProofDoc, type Result, tintOf, verifyLive, verifyRecorded } from "./verify/logic";

const TONE: Record<Outcome, Tone> = {
  verified: "verified",
  refused: "refused",
  open: "pending",
  mismatch: "refused",
  notfound: "warning",
  invalid: "warning",
};

/**
 * Verify Payment (/verify, /verify/:id). Template "UNIT/0" on top: the ASCII robot eye is the waiting time of a real
 * lookup, the three cards name what is checked, and the bar is the real input. Below it: the result, with every check as
 * a fact the node can show, the recent payments to try, and what "verified" means. Read-only: it only calls existing
 * endpoints; the static site searches the recorded proof.json.
 */
export default function VerifyPage() {
  const { params } = useRoute();
  const { lang } = useI18n();
  const { allowed } = useMotion();
  const c = VF[lang];
  const [query, setQuery] = useState(params.q ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState(false);
  const [tint, setTint] = useState<Tint | null>(null);
  const [skipIntro] = useState(Boolean(params.q));
  const seq = useRef(0);
  const follow = useRef(false);

  const run = useCallback(
    async (q: string, fromList = false) => {
      const id = ++seq.current;
      follow.current = fromList;
      setBusy(true);
      setResult(null);
      setFailed(false);
      setTint(null);
      try {
        const r = STATIC
          ? verifyRecorded(q, await get<ProofDoc>("./proof.json").catch(() => null))
          : await verifyLive(q);
        if (id !== seq.current) return;
        setResult(r);
        setTint(tintOf(r.outcome));
        if (fromList && !allowed) requestAnimationFrame(() => scrollToId("result"));
      } catch {
        if (id !== seq.current) return;
        setFailed(true);
        setTint("bad");
      } finally {
        if (id === seq.current) setBusy(false);
      }
    },
    [allowed],
  );

  const q = params.q;
  useEffect(() => {
    if (!q) return;
    setQuery(q);
    void run(q);
  }, [q, run]);

  const pill =
    !busy && (result || failed)
      ? {
          text: result ? (c.verdict[result.outcome][0] as string) : c.pillError,
          tint: tint ?? "bad",
          id: result ? (result.facts.flowId ?? short(result.query, 6)) : undefined,
        }
      : null;

  return (
    <div>
      <EyeScene
        query={query}
        setQuery={setQuery}
        busy={busy}
        tint={tint}
        skipIntro={skipIntro}
        pill={pill}
        onSubmit={(v) => void run(v)}
        onRevealed={() => {
          if (!follow.current) return;
          follow.current = false;
          scrollToId("result");
        }}
      />
      <Continuation id="result" skin="eye" seamFrom="#07070a">
        <SectionHead
          eyebrow={c.eyebrow}
          title={
            <>
              <span className="tp-dim">{c.title[0]}</span> {c.title[1]}
            </>
          }
          lead={STATIC ? c.recordedLead : c.lead}
        />
        <div className="mt-8 space-y-6">
          <div aria-live="polite">
            {busy ? (
              <Loading rows={3} />
            ) : failed ? (
              <Inline tone="warning">{c.error}</Inline>
            ) : result ? (
              <ResultCard r={result} />
            ) : (
              <Card>
                <EmptyState title={c.idleTitle} hint={c.idleBody} />
              </Card>
            )}
          </div>

          <BundleVerifier />
          <Recent
            onPick={(id) => {
              setQuery(id);
              if (allowed) scrollToId("intro");
              void run(id, true);
            }}
          />
        </div>

        <div className="mt-20">
          <SectionHead
            eyebrow={c.methodEyebrow}
            title={
              <>
                <span className="tp-dim">{c.methodTitle[0]}</span> {c.methodTitle[1]}
              </>
            }
            lead={c.methodLead}
          />
          <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {c.method.map(([title, body], i) => (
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
          <Inline tone="pending">{c.caveat}</Inline>
        </div>
      </Continuation>
    </div>
  );
}

function Row({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? <Unavailable />}</dd>
    </>
  );
}

function ResultCard({ r }: { r: Result }) {
  const { lang } = useI18n();
  const c = VF[lang];
  const [head, liveSub] = c.verdict[r.outcome] as [string, string];
  // The static site only looks the payment up in proof.json: it must not say that "every check" (ledger, attestation, on-chain) passed.
  const sub = r.recorded && r.outcome === "verified" ? c.recordedVerifiedSub : liveSub;
  const f = r.facts;
  const rail = r.mode === "live" ? <Badge tone="real">{c.live}</Badge> : <Badge tone="simulated">{c.simulated}</Badge>;
  return (
    <Reveal>
      <Card
        highlight={r.outcome === "verified"}
        title={c.factsTitle}
        right={
          <span className="flex gap-2">
            {r.recorded && <Chip>{c.recordedData}</Chip>}
            {rail}
          </span>
        }
      >
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <Badge tone={TONE[r.outcome]}>{head}</Badge>
          <p className="text-body text-fg">{sub}</p>
        </div>
        {r.checks.length > 0 && (
          <ul className="mb-6 space-y-1.5">
            {r.checks.map((ck) => (
              <Tick key={ck.key} ok={ck.ok}>
                {c.checks[ck.key]}
                {ck.detail ? (
                  <span className="text-fg-muted">
                    {" "}
                    ({ck.detail.startsWith("0x") ? short(ck.detail, 8) : ck.detail})
                  </span>
                ) : null}
              </Tick>
            ))}
          </ul>
        )}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-body-sm sm:grid-cols-[13rem_1fr]">
          {f.flowId && (
            <Row label={c.flow}>
              <Hash value={f.flowId} full />
            </Row>
          )}
          {f.scenario && <Row label={c.scenario}>{f.scenario}</Row>}
          {f.state && <Row label={c.state}>{f.state}</Row>}
          {f.recordId && (
            <Row label={c.record}>
              <Hash value={f.recordId} n={10} />
            </Row>
          )}
          {f.status && <Row label={c.status}>{f.status}</Row>}
          {f.usd && <Row label={c.amount}>{f.usd} USD</Row>}
          {f.raw && (
            <Row label={c.raw}>
              <span className="tp-num font-mono">{f.raw}</span>
            </Row>
          )}
          {f.reason && <Row label={c.reason}>{f.reason}</Row>}
          {f.hspStatus && <Row label={c.hspStatus}>{f.hspStatus}</Row>}
          {f.attribution !== undefined && f.attribution !== null && (
            <Row label={c.attribution}>{f.attribution ? c.yes : c.no}</Row>
          )}
          {f.txs.length > 0 && (
            <Row label={c.txs}>
              <ul className="space-y-1.5">
                {f.txs.map((x) => (
                  <li key={x.hash} className="flex flex-wrap items-center gap-2">
                    <Chip>{x.kind}</Chip>
                    <Hash value={x.hash} url={x.url} n={10} />
                  </li>
                ))}
              </ul>
            </Row>
          )}
        </dl>
        <div className="mt-6 flex flex-wrap gap-3">
          {f.flowId && f.bundleAvailable && !r.recorded && (
            <LinkButton variant="outline" pill href={`/api/proof/bundles/${encodeURIComponent(f.flowId)}`}>
              {lang === "ko" ? "증빙 다운로드" : "Download Proof Bundle"}
            </LinkButton>
          )}
          {f.flowId && (
            <LinkButton variant="primary" pill href={href(`/flows/${encodeURIComponent(f.flowId)}`)}>
              {c.openReceipt}
              <ArrowRight size={16} aria-hidden="true" />
            </LinkButton>
          )}
          <LinkButton variant="outline" pill href={href("/proof")}>
            {c.openProof}
          </LinkButton>
          <LinkButton
            variant="ghost"
            pill
            href={href("/verify")}
            onClick={(e) => {
              e.preventDefault();
              scrollToId("intro");
              window.setTimeout(() => document.getElementById("vf-q")?.focus(), 400);
            }}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {c.again}
          </LinkButton>
        </div>
      </Card>
    </Reveal>
  );
}

type Item = { id: string; scenario: string; state?: string };

function Recent({ onPick }: { onPick: (id: string) => void }) {
  const { lang } = useI18n();
  const c = VF[lang];
  const live = useJson<FlowRow[]>(STATIC ? null : "/api/flows", 8_000);
  const rec = useJson<ProofDoc>(STATIC ? "./proof.json" : null);
  const items: Item[] = STATIC
    ? (rec.data?.payments ?? []).map((p) => ({
        id: p.flowId,
        scenario: p.scenario,
        ...(p.status ? { state: p.status } : {}),
      }))
    : (live.data ?? []).map((f) => ({ id: f.id, scenario: f.scenario, state: f.state }));
  const error = STATIC ? rec.error : live.error;
  const loading = !error && (STATIC ? !rec.data : !live.data);
  return (
    <Reveal>
      <Card title={`${c.recentTitle[0]} ${c.recentTitle[1]}`}>
        <p className="mb-4 text-body-sm text-fg-muted">{STATIC ? c.recentHintRecorded : c.recentHint}</p>
        {error ? (
          <Inline tone="warning">{`${c.loadError} (${error}).`}</Inline>
        ) : loading ? (
          <Loading rows={2} />
        ) : items.length === 0 ? (
          <EmptyState title={c.recentNone} />
        ) : (
          <ul className="flex flex-wrap gap-2">
            {items.slice(0, 8).map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  className="inline-flex min-h-10 items-center gap-2 rounded-md border border-line-control bg-surface px-3 text-left font-mono text-code text-fg transition-colors hover:bg-hover"
                  onClick={() => onPick(it.id)}
                >
                  <Chip>{it.scenario}</Chip>
                  <span>{short(it.id, 8)}</span>
                  {it.state && <span className="text-fg-muted">{it.state}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Reveal>
  );
}
