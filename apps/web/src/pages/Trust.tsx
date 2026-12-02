import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Badge, Card, LinkButton, TableWrap, TD } from "../ui";
import { PR } from "./proof/copy";
import { CloudScene } from "./trust/CloudScene";
import { TC } from "./trust/copy";

/**
 * Trust and limits (/trust). Template "Axon" on top: a stirred particle cloud and a thin monospace layer whose chips and
 * cards open the four sections below. The sections are the honest scope in one place: what is real and what is simulated (the
 * same rows as Proof), what is on-chain and what is not, the threat model and the limits. All of it is static text taken from
 * the design document, so the live site and the static site show the same page.
 */
export default function TrustPage() {
  const { lang } = useI18n();
  const c = TC[lang];
  const p = PR[lang];
  const counts = {
    real: p.real.length,
    chain: c.on.length + c.off.length,
    threats: c.threats.length,
    limits: c.limits.length,
  };
  const title = (parts: readonly string[]) => (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
  return (
    <div>
      <CloudScene counts={counts} />
      <Continuation id="console" skin="trust" seamFrom="#000" wide>
        <div className="space-y-20 pt-6">
          <section id="real" aria-labelledby="real-h">
            <SectionHead id="real-h" eyebrow={c.realEyebrow} title={title(c.realTitle)} lead={c.realLead} />
            <Reveal className="mt-8">
              <Card title={p.realTitle}>
                <p className="mb-3 max-w-3xl text-body-sm text-fg-muted">{p.realHint}</p>
                <TableWrap label={p.realTitle}>
                  <table className="w-full min-w-[40rem] text-left text-body-sm">
                    <thead className="sr-only">
                      <tr>
                        <th>{p.colComponent}</th>
                        <th>{p.colWhat}</th>
                        <th>{p.colStatus}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.real.map(([what, how, kind]) => (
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
          </section>

          <section id="chain" aria-labelledby="chain-h">
            <SectionHead id="chain-h" eyebrow={c.chainEyebrow} title={title(c.chainTitle)} lead={c.chainLead} />
            <div className="mt-8 grid gap-4 lg:grid-cols-2">
              {(
                [
                  [c.onTitle, c.onSub, c.on],
                  [c.offTitle, c.offSub, c.off],
                ] as const
              ).map(([heading, sub, items], k) => (
                <Reveal key={heading} delay={k * 80} className="h-full">
                  <Card
                    title={heading}
                    right={<span className="text-caption text-fg-muted">{sub}</span>}
                    className="h-full"
                  >
                    <dl className="space-y-3 text-body-sm">
                      {items.map(([what, body]) => (
                        <div key={what} className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[10rem_1fr]">
                          <dt className="font-medium text-fg">{what}</dt>
                          <dd className="m-0 text-fg-muted">{body}</dd>
                        </div>
                      ))}
                    </dl>
                  </Card>
                </Reveal>
              ))}
            </div>
          </section>

          <section id="threats" aria-labelledby="threats-h">
            <SectionHead id="threats-h" eyebrow={c.threatsEyebrow} title={title(c.threatsTitle)} lead={c.threatsLead} />
            <Reveal className="mt-8">
              <Card title={c.threatsEyebrow}>
                <TableWrap label={c.threatsEyebrow}>
                  <table className="w-full min-w-[40rem] text-left text-body-sm">
                    <thead className="sr-only">
                      <tr>
                        <th>{c.colThreat}</th>
                        <th>{c.colStops}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.threats.map(([threat, stops]) => (
                        <tr key={threat} className="border-b border-line last:border-b-0">
                          <td className={`${TD} w-[34%] font-medium text-fg`}>{threat}</td>
                          <td className={`${TD} text-fg-muted`}>{stops}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </Card>
            </Reveal>
          </section>

          <section id="limits" aria-labelledby="limits-h">
            <SectionHead id="limits-h" eyebrow={c.limitsEyebrow} title={title(c.limitsTitle)} lead={c.limitsLead} />
            <ol className="mt-8 grid gap-3 sm:grid-cols-2">
              {c.limits.map((text, i) => (
                <li key={text}>
                  <Reveal delay={(i % 2) * 60} className="h-full">
                    <div className="flex h-full gap-4 rounded-lg border border-line bg-surface p-4">
                      <span className="font-display text-display text-primary-fg">{i + 1}</span>
                      <p className="m-0 text-body text-fg">{text}</p>
                    </div>
                  </Reveal>
                </li>
              ))}
            </ol>
            <div className="mt-8 flex flex-wrap gap-3">
              <LinkButton variant="primary" pill href={href("/proof")}>
                {c.openProof}
              </LinkButton>
              <LinkButton variant="secondary" pill href={href("/verify")}>
                {c.openVerify}
              </LinkButton>
            </div>
          </section>
        </div>
      </Continuation>
    </div>
  );
}
