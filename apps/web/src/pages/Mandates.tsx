import { useState } from "react";
import { type FlowEvent, STATIC, useJson } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { scrollToId } from "../scene/motion";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import {
  Badge,
  Card,
  Chip,
  CodeBlock,
  EmptyState,
  Hash,
  Inline,
  LinkButton,
  Loading,
  stateTone,
  TableWrap,
  TD,
  TH,
  Unavailable,
} from "../ui";
import { MD } from "./mandates/copy";
import {
  FIELD_KEYS,
  type FieldKey,
  fieldValue,
  type Mandate,
  type MandateStatus,
  type Mandates,
  mandateStatus,
  type Payment,
  paymentJson,
  useMandates,
} from "./mandates/data";
import { lambdaAt, WAVES, wavelengthRgb } from "./mandates/optics";
import { PrismScene } from "./mandates/PrismScene";

const SWATCH = FIELD_KEYS.map((_, i) => {
  const c = wavelengthRgb(lambdaAt(Math.round(((i + 0.5) * WAVES) / 6)));
  return `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;
});

/**
 * Mandates (/mandates). Template "Halo Prism" on top: a glass prism splits one white beam into six colours, and the six
 * colours are the six fields of a mandate (payee, limit, expiry, nonce, signature, status). The Continuation is the console: the
 * mandate on file field by field and as JSON to copy, the payments the node has checked against it (each as JSON too), and a
 * card for each of the six fields. The data is `/api/world` and `/api/flows`; the static site has no node, so it says so.
 */
export default function MandatesPage() {
  const data = useMandates();
  const [picked, setPicked] = useState<string | null>(null);
  const selected = data.payments.find((p) => p.id === picked) ?? data.payments[0] ?? null;
  // the start of a payment's authorization signature, as the node's log keeps it (the selected payment, and the one the scene shows)
  const flow = useJson<{ events: FlowEvent[] }>(!STATIC && selected ? `/api/flows/${selected.id}` : null);
  const latestFlow = useJson<{ events: FlowEvent[] }>(!STATIC && data.latest ? `/api/flows/${data.latest.id}` : null);
  return (
    <div>
      <PrismScene
        mandate={data.mandate}
        latest={data.latest}
        signature={signatureOf(latestFlow.data?.events)}
        recorded={data.recorded}
      />
      <Continuation id="console" skin="halo" seamFrom="#151517" wide>
        <div className="space-y-24 pt-6">
          <Console data={data} />
          <Uses data={data} selected={selected} onPick={setPicked} signature={signatureOf(flow.data?.events)} />
          <Fields data={data} />
          <KeepGoing />
        </div>
      </Continuation>
    </div>
  );
}

const signatureOf = (events?: FlowEvent[]) => {
  const s = events?.find((e) => e.state === "SIGNED")?.data?.signature;
  return typeof s === "string" ? s : null;
};

const title = (parts: readonly string[]) => (
  <>
    <span className="tp-dim">{parts[0]}</span> {parts[1]}
  </>
);

const statusTone = (s: MandateStatus) => (s === "valid" ? "cleared" : s === "notYet" ? "pending" : "refused");

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-caption text-fg-subtle sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 text-fg [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}

function When({ at }: { at: string }) {
  const { lang } = useI18n();
  // the node's times are UTC, and so are the dates in the scene: show them as they are served
  return (
    <time dateTime={at} title={at}>
      {new Date(at).toLocaleString(lang === "ko" ? "ko-KR" : "en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      })}{" "}
      UTC
    </time>
  );
}

function Console({ data }: { data: Mandates }) {
  const { lang } = useI18n();
  const c = MD[lang];
  const m = data.mandate;
  return (
    <section aria-labelledby="console-h">
      <SectionHead id="console-h" eyebrow={c.consoleEyebrow} title={title(c.consoleTitle)} lead={c.consoleLead} />
      <Reveal className="mt-8">
        <Card
          title={m ? m.mandateId : c.consoleEyebrow}
          right={
            <span className="flex flex-wrap justify-end gap-2">
              <Badge tone="simulated">{lang === "ko" ? "가상" : "Fictional"}</Badge>
              <Badge tone={data.recorded ? "simulated" : "neutral"}>{data.recorded ? c.recorded : c.live}</Badge>
            </span>
          }
        >
          {data.recorded ? (
            <EmptyState title={c.unavailable} hint={c.recordedNote.replaceAll("`", "")} />
          ) : data.loading ? (
            <Loading rows={5} />
          ) : !m ? (
            <Inline tone="warning">{c.loadError.replaceAll("`", "")}</Inline>
          ) : (
            <MandateBody m={m} />
          )}
        </Card>
      </Reveal>
    </section>
  );
}

function MandateBody({ m }: { m: Mandate }) {
  const { lang } = useI18n();
  const c = MD[lang];
  const status = mandateStatus(m);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="min-w-0">
        <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm sm:grid-cols-[9.5rem_minmax(0,1fr)]">
          <Fact label={c.rows.id}>
            <span className="font-mono text-code">{m.mandateId}</span>
          </Fact>
          <Fact label={c.rows.principal}>
            <Hash value={m.principalSigner} />
          </Fact>
          <Fact label={c.rows.principalRef}>
            <Hash value={m.principalRef} />
          </Fact>
          <Fact label={c.rows.agent}>
            <Hash value={m.agent} />
          </Fact>
          <Fact label={c.rows.purposes}>
            <span className="flex flex-wrap gap-1.5">
              {m.purposes.map((p) => (
                <Chip key={p}>{p}</Chip>
              ))}
            </span>
          </Fact>
          <Fact label={c.rows.perPayment}>{m.maxPerPaymentUsd} USD</Fact>
          <Fact label={c.rows.perDay}>{m.dailyBudgetUsd} USD</Fact>
          <Fact label={c.rows.assets}>
            <span className="grid gap-1">
              {m.assets.map((a) => (
                <span key={`${a.chainId}:${a.token}`} className="flex flex-wrap items-center gap-2">
                  <Chip>{a.chainId}</Chip>
                  <Hash value={a.token} />
                </span>
              ))}
            </span>
          </Fact>
          <Fact label={c.rows.jurisdictions}>
            <span className="flex flex-wrap gap-1.5">
              {m.allowedJurisdictions.map((j) => (
                <Chip key={j}>{j}</Chip>
              ))}
            </span>
          </Fact>
          <Fact label={c.rows.presence}>{c.presence[m.humanPresence] ?? m.humanPresence}</Fact>
          <Fact label={c.rows.validFrom}>
            <When at={m.validFrom} />
          </Fact>
          <Fact label={c.rows.expires}>
            <When at={m.expiresAt} />
          </Fact>
          <Fact label={c.rows.signature}>
            <Hash value={m.signature} n={10} />
          </Fact>
          <Fact label={c.rows.status}>
            <Badge tone={statusTone(status)}>{c.statusLabel[status]}</Badge>
          </Fact>
        </dl>
        <div className="mt-6 rounded-md border border-line bg-raised p-3">
          <h3 className="font-display text-title text-fg">{c.checksTitle}</h3>
          <p className="mt-1 text-body-sm text-fg-muted">{c.checksLead}</p>
          <div className="mt-3">
            <LinkButton variant="secondary" size="sm" pill href={`${href("/developers")}#mandate`}>
              {c.checksLink}
            </LinkButton>
          </div>
        </div>
      </div>
      <div className="min-w-0">
        <CodeBlock title={c.jsonTitle} lang="json" code={JSON.stringify(m, null, 2)} />
        <p className="mt-2 text-caption text-fg-muted">{c.jsonHint.replaceAll("`", "")}</p>
      </div>
    </div>
  );
}

function Uses({
  data,
  selected,
  onPick,
  signature,
}: {
  data: Mandates;
  selected: Payment | null;
  onPick: (id: string) => void;
  signature: string | null;
}) {
  const { lang } = useI18n();
  const c = MD[lang];
  return (
    <section id="uses" aria-labelledby="uses-h">
      <SectionHead id="uses-h" eyebrow={c.usesEyebrow} title={title(c.usesTitle)} lead={c.usesLead} />
      <Reveal className="mt-8">
        <Card title={c.usesEyebrow}>
          {data.recorded ? (
            <EmptyState title={c.unavailable} hint={c.recordedNote.replaceAll("`", "")} />
          ) : data.flowsLoading ? (
            <Loading rows={3} />
          ) : data.payments.length === 0 ? (
            <EmptyState title={c.noPayments} />
          ) : (
            <>
              <TableWrap label={c.usesEyebrow}>
                <table className="w-full min-w-[52rem] text-left text-body-sm">
                  <thead>
                    <tr className="border-b border-line">
                      {c.heads.map((h) => (
                        <th key={h} scope="col" className={TH}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.payments.map((p) => {
                      const on = selected?.id === p.id;
                      return (
                        <tr key={p.id} className={`border-b border-line last:border-b-0 ${on ? "bg-hover" : ""}`}>
                          <td className={`${TD} whitespace-nowrap`}>
                            <button
                              type="button"
                              aria-current={on ? "true" : undefined}
                              aria-label={c.pick(p.id)}
                              onClick={() => {
                                onPick(p.id);
                                scrollToId("selected-payment");
                              }}
                              className="rounded-sm font-mono text-code text-link underline underline-offset-2 hover:text-link-hover"
                            >
                              {p.id}
                            </button>
                            <span className="ml-1.5 text-caption text-fg-subtle">{p.scenario}</span>
                            {on ? <span className="ml-2 text-caption text-fg-muted">{c.selected}</span> : null}
                          </td>
                          <td className={TD}>{p.payee ? <Hash value={p.payee} n={4} /> : <Unavailable />}</td>
                          <td className={`${TD} whitespace-nowrap`}>
                            {p.limitUsd ? `${p.limitUsd} USD` : <Unavailable />}
                            {p.stepUpUsd ? <span className="ml-1.5 text-caption text-fg-muted">{c.stepUp}</span> : null}
                          </td>
                          <td className={`${TD} whitespace-nowrap text-fg-muted`}>
                            {p.quoteExpiresAt ? <When at={p.quoteExpiresAt} /> : <Unavailable />}
                          </td>
                          <td className={TD}>{p.nonce ? <Hash value={p.nonce} n={4} /> : <Unavailable />}</td>
                          <td className={TD}>
                            <Badge tone={stateTone(p.state)}>{p.state}</Badge>
                            {p.reason ? <p className="mt-0.5 text-caption text-fg-muted">{p.reason}</p> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
              <div id="selected-payment" className="mt-6">
                {selected ? <Detail p={selected} m={data.mandate} signature={signature} /> : null}
              </div>
            </>
          )}
        </Card>
      </Reveal>
    </section>
  );
}

function Detail({ p, m, signature }: { p: Payment; m: Mandate | null; signature: string | null }) {
  const { lang } = useI18n();
  const c = MD[lang];
  return (
    <div>
      <h3 className="font-display text-title text-fg">{c.detailTitle}</h3>
      <div className="mt-3 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <dl className="grid h-fit grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm sm:grid-cols-[9.5rem_minmax(0,1fr)]">
          <Fact label={c.heads[0]}>
            <a
              href={href(`/flows/${p.id}`)}
              className="tp-tap font-mono text-code text-link underline underline-offset-2 hover:text-link-hover"
            >
              {p.id}
            </a>
          </Fact>
          <Fact label={c.amount}>{p.amountUsd ? `${p.amountUsd} USD` : <Unavailable />}</Fact>
          <Fact label={c.heads[2]}>{p.limitUsd ? `${p.limitUsd} USD` : <Unavailable />}</Fact>
          <Fact label={c.heads[1]}>{p.payee ? <Hash value={p.payee} /> : <Unavailable />}</Fact>
          <Fact label={c.heads[3]}>{p.quoteExpiresAt ? <When at={p.quoteExpiresAt} /> : <Unavailable />}</Fact>
          <Fact label={c.heads[4]}>{p.nonce ? <Hash value={p.nonce} n={8} /> : <Unavailable />}</Fact>
          <Fact label={c.detailSig}>
            {signature ? (
              <>
                <span className="font-mono text-code">{signature}</span>
                <p className="mt-0.5 text-caption text-fg-muted">{c.detailSigNote}</p>
              </>
            ) : (
              <Unavailable />
            )}
          </Fact>
          <Fact label={c.heads[5]}>
            <Badge tone={stateTone(p.state)}>{p.state}</Badge>
          </Fact>
        </dl>
        <CodeBlock title={c.jsonPayment} lang="json" code={paymentJson(p, m, signature)} />
      </div>
    </div>
  );
}

function Fields({ data }: { data: Mandates }) {
  const { lang } = useI18n();
  const c = MD[lang];
  return (
    <section aria-labelledby="fields-h">
      <SectionHead id="fields-h" eyebrow={c.fieldsEyebrow} title={title(c.fieldsTitle)} lead={c.fieldsLead} />
      <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FIELD_KEYS.map((key, i) => (
          <li key={key} id={`field-${key}`}>
            <Reveal delay={i * 50} className="h-full">
              <FieldCard k={key} i={i} data={data} />
            </Reveal>
          </li>
        ))}
      </ol>
    </section>
  );
}

function FieldCard({ k, i, data }: { k: FieldKey; i: number; data: Mandates }) {
  const { lang } = useI18n();
  const c = MD[lang];
  const f = c.fields[k];
  const value = fieldValue(k, data.mandate, data.latest, (s) => c.statusLabel[s]);
  return (
    <div className="tp-card h-full rounded-lg border border-line bg-surface p-(--tp-card-pad)">
      <div className="flex items-center gap-2.5">
        <i
          className="size-2.5 rounded-full"
          style={{ background: SWATCH[i], boxShadow: `0 0 10px 1px ${SWATCH[i]}` }}
          aria-hidden="true"
        />
        <h3 className="font-display text-title text-fg">{f.name}</h3>
      </div>
      <p className="mt-3 text-body-sm text-fg-muted">{f.what.replaceAll("`", "")}</p>
      <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
        <dt className="text-fg-subtle">{c.fromLabel}</dt>
        <dd className="min-w-0 font-mono text-code text-fg-muted [overflow-wrap:anywhere]">{f.from}</dd>
        <dt className="text-fg-subtle">{c.valueLabel}</dt>
        <dd className="min-w-0 font-mono text-code text-fg [overflow-wrap:anywhere]">{value ?? <Unavailable />}</dd>
      </dl>
    </div>
  );
}

function KeepGoing() {
  const { lang } = useI18n();
  const c = MD[lang];
  return (
    <Reveal>
      <section aria-labelledby="keep-h">
        <h2 id="keep-h" className="font-display text-title text-fg">
          {c.keepGoing}
        </h2>
        <p className="mt-1 text-body-sm text-fg-muted">{c.keepLead}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <LinkButton variant="primary" pill href={`${href("/developers")}#mandate`}>
            {c.linkDevelopers}
          </LinkButton>
          <LinkButton variant="secondary" pill href={href("/verify")}>
            {c.linkVerify}
          </LinkButton>
          <LinkButton variant="secondary" pill href={href("/agents")}>
            {c.linkAgents}
          </LinkButton>
        </div>
      </section>
    </Reveal>
  );
}
