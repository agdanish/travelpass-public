import { DEMO, STATIC, useJson } from "../api";
import { explorerTx } from "../explorer";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Badge, Card, Hash, Inline, KpiTile, Loading, Panel, TableWrap, TD, TH, type Tone, Unavailable } from "../ui";
import { PR } from "./proof/copy";
import { FacetScene, SCENE_VARS } from "./proof/FacetScene";

type Proof = {
  generatedAt: string;
  mode: string;
  merchantName: string;
  contracts: {
    chainId: number;
    registry: { address: string; url: string | null };
    ledger: { address: string; url: string | null };
    deployBlock: number;
    gitCommit: string;
  };
  counters: Record<string, number>;
  payments: {
    report: string;
    flowId: string;
    scenario: string;
    status?: string;
    attributionVerified?: boolean | null;
    txHash?: string | null;
    chainId?: number | null;
    paymentRequestId?: string | null;
    hspFlowId?: string | null;
  }[];
  smoke?: { at: string; status: string | null; txHash: string | null; verifiedOnChain: boolean }[];
};

/**
 * Proof (/proof). Template "Facet" on top (glass shards, the evidence printed on them); below it judge mode: counters,
 * every HSP payment with its flow id and transaction, the contracts, and what is real versus simulated. Works on the
 * static site too, from the recorded proof.json snapshot.
 */
export default function ProofPage() {
  const { lang } = useI18n();
  const c = PR[lang];
  const proof = useJson<Proof>(STATIC ? "./proof.json" : "/api/proof", 10_000);
  const p = proof.data;
  // The pill beside a payment follows the proof's own mode: a sandbox proof is never presented as live.
  const rail: Tone = p?.mode.startsWith("live") ? "real" : "simulated";
  return (
    <div style={SCENE_VARS}>
      <FacetScene modeLabel={p ? `${STATIC || DEMO ? `${c.recorded} · ` : ""}${p.mode}` : undefined} />
      <Continuation id="evidence" skin="glass" seamFrom="#050507">
        <SectionHead eyebrow={c.judgeEyebrow} title={c.judgeTitle} lead={c.judgeLead} />
        <Reveal className="mt-5 flex flex-wrap items-center gap-2">
          <Badge tone="neutral" icon={false}>
            {STATIC || DEMO ? c.recorded : c.live}
          </Badge>
          {p && <Badge tone={rail}>{p.mode}</Badge>}
          {p && (
            <span className="tp-num text-caption text-fg-muted">
              {c.generated} {p.generatedAt}
            </span>
          )}
        </Reveal>

        {!p ? (
          <div className="mt-8">
            {proof.error ? <Inline tone="warning">{`${c.loadError} (${proof.error}).`}</Inline> : <Loading rows={3} />}
          </div>
        ) : (
          <div className="mt-8 space-y-6">
            <section id="counters" aria-label={c.counters}>
              <Reveal>
                <Card title={c.counters}>
                  <p className="mb-4 max-w-3xl text-body-sm text-fg-muted">{c.countersHint}</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    {Object.entries(p.counters).map(([k, v]) => (
                      <KpiTile key={k} value={v} label={c.counterLabels[k] ?? k} />
                    ))}
                  </div>
                </Card>
              </Reveal>
            </section>

            <section id="payments" aria-label={c.payments}>
              <Reveal>
                <Card title={c.payments}>
                  <p className="mb-4 max-w-3xl text-body-sm text-fg-muted">{c.paymentsHint}</p>
                  {!p.payments.length && <p className="text-body-sm text-fg-muted">{c.noPayments}</p>}
                  <ul className="grid gap-3 md:grid-cols-2">
                    {p.payments.map((x) => (
                      <li key={x.flowId} className="min-w-0">
                        <Panel>
                          <div className="mb-3 flex flex-wrap items-center gap-2">
                            <Badge tone={rail}>{rail === "real" ? "real" : "simulated"}</Badge>
                            <span className="font-mono text-code text-fg-muted">{x.scenario}</span>
                            <Badge
                              tone={x.attributionVerified ? "verified" : "neutral"}
                              icon={Boolean(x.attributionVerified)}
                            >
                              {c.attribution}:{" "}
                              {x.attributionVerified === true
                                ? "true"
                                : x.attributionVerified === false
                                  ? "false"
                                  : c.unavailable}
                            </Badge>
                          </div>
                          <dl className="mb-3 grid gap-x-3 gap-y-1 text-body-sm sm:grid-cols-[10rem_1fr]">
                            <dt className="text-fg-muted">{c.flow}</dt>
                            <dd>
                              <Hash value={x.flowId} n={8} />
                            </dd>
                            <dt className="text-fg-muted">{c.status}</dt>
                            <dd>{x.status ?? <Unavailable />}</dd>
                            <dt className="text-fg-muted">{c.tx}</dt>
                            <dd>
                              <Hash value={x.txHash} url={explorerTx(x.chainId, x.txHash)} n={8} />
                            </dd>
                            {/* HSP's own identifiers, passed through unchanged (the names are HSP's field names). */}
                            <dt className="font-mono text-code text-fg-muted">payment_request_id</dt>
                            <dd>
                              <Hash value={x.paymentRequestId} n={12} />
                            </dd>
                            <dt className="font-mono text-code text-fg-muted">flow_id (HSP)</dt>
                            <dd>
                              <Hash value={x.hspFlowId} n={12} />
                            </dd>
                          </dl>
                          <TableWrap label={`${x.scenario} · flow ${x.flowId.slice(-8)}`}>
                            <pre className="font-mono text-code leading-5 text-fg">
                              {`${x.scenario} · flow ${x.flowId.slice(-8)}\n${x.report}`}
                            </pre>
                          </TableWrap>
                          {/* the browser demo replays sandbox runs only: a recorded live flow has no receipt page there */}
                          {DEMO ? null : (
                            <a
                              className="mt-3 inline-flex min-h-6 items-center gap-1 text-body-sm text-link underline underline-offset-2 hover:text-link-hover"
                              href={href(`/flows/${x.flowId}`)}
                              aria-label={`${c.openReceipt} ${x.flowId.slice(-8)}`}
                            >
                              {c.openReceipt}
                            </a>
                          )}
                        </Panel>
                      </li>
                    ))}
                  </ul>
                </Card>
              </Reveal>
            </section>

            <section id="contracts" aria-label={c.contracts}>
              <Reveal>
                <Card
                  title={`${c.contracts} · Chain ${p.contracts.chainId}`}
                  right={<Badge tone={rail}>{p.mode}</Badge>}
                >
                  <p className="mb-4 max-w-3xl text-body-sm text-fg-muted">{c.contractsHint}</p>
                  <dl className="grid gap-x-4 gap-y-2 text-body-sm sm:grid-cols-[12rem_1fr]">
                    <dt className="text-fg-muted">TravelPassRegistry</dt>
                    <dd>
                      <Hash value={p.contracts.registry.address} url={p.contracts.registry.url} n={10} />
                    </dd>
                    <dt className="text-fg-muted">ComplianceLedger</dt>
                    <dd>
                      <Hash value={p.contracts.ledger.address} url={p.contracts.ledger.url} n={10} />
                    </dd>
                    <dt className="text-fg-muted">{c.deployBlock}</dt>
                    <dd className="tp-num">
                      {p.contracts.deployBlock} · {p.contracts.gitCommit}
                    </dd>
                    <dt className="text-fg-muted">{c.team}</dt>
                    <dd>{p.merchantName}</dd>
                  </dl>
                </Card>
              </Reveal>
            </section>

            {p.smoke && p.smoke.length > 0 && (
              <section>
                <Reveal>
                  <Card title={c.smoke}>
                    <p className="mb-3 max-w-3xl text-body-sm text-fg-muted">{c.smokeHint}</p>
                    <TableWrap label={c.smoke}>
                      <table className="w-full min-w-[36rem] text-left text-body-sm">
                        <thead>
                          <tr className="border-b border-line">
                            <th className={TH}>UTC</th>
                            <th className={TH}>{c.status}</th>
                            <th className={TH}>{c.tx}</th>
                            <th className={TH}>
                              <span className="sr-only">{c.onchainCheck}</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {p.smoke.map((s) => (
                            <tr key={`${s.at}-${s.txHash ?? ""}`} className="border-b border-line last:border-b-0">
                              <td className={`${TD} tp-num font-mono text-code`}>{s.at}</td>
                              <td className={TD}>{s.status ?? <Unavailable />}</td>
                              <td className={TD}>
                                <Hash value={s.txHash} n={8} />
                              </td>
                              <td className={TD}>
                                <Badge tone={s.verifiedOnChain ? "verified" : "neutral"}>
                                  {s.verifiedOnChain ? c.verifiedOnChain : c.notVerified}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </TableWrap>
                  </Card>
                </Reveal>
              </section>
            )}
          </div>
        )}

        <div className="mt-6 space-y-6">
          <Reveal>
            <Card title={c.realTitle}>
              <p className="mb-3 max-w-3xl text-body-sm text-fg-muted">{c.realHint}</p>
              <TableWrap label={c.realTitle}>
                <table className="w-full min-w-[40rem] text-left text-body-sm">
                  <thead className="sr-only">
                    <tr>
                      <th>{c.colComponent}</th>
                      <th>{c.colWhat}</th>
                      <th>{c.colStatus}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.real.map(([what, how, kind]) => (
                      <tr key={what} className="border-b border-line last:border-b-0">
                        <td className={`${TD} font-medium text-fg`}>{what}</td>
                        <td className={`${TD} text-fg-muted`}>{how}</td>
                        <td className={`${TD} whitespace-nowrap`}>
                          <Badge tone={kind === "simulated" ? "simulated" : "real"}>{kind}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          </Reveal>
          <p className="max-w-3xl text-caption text-fg-muted">{c.caveat}</p>
        </div>
      </Continuation>
    </div>
  );
}
