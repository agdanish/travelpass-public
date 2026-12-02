import { useI18n } from "../i18n";
import { href, ROUTES } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Card, LinkButton } from "../ui";
import { Accordion } from "./faq/Accordion";
import { FQ } from "./faq/copy";
import { HalftoneScene } from "./faq/HalftoneScene";

/**
 * FAQ (/faq). Template "Halftone" on top: a live dot field behind a glass accordion with the four questions a newcomer asks
 * first. Below it the other nine, grouped by topic in the same accordion, then links on to Proof and the rest. All of it is
 * static text (the same facts as the standalone faq.html), so the live site and the static site show the same page. The
 * Developers link appears once that page exists.
 */
export default function FaqPage() {
  const { lang } = useI18n();
  const c = FQ[lang];
  const total = c.basics.length + c.groups.reduce((n, g) => n + g.items.length, 0);
  const hasDevelopers = ROUTES.some((r) => r.path === "/developers");
  return (
    <div>
      <HalftoneScene />
      <Continuation id="more" skin="halftone" seamFrom="#05030a">
        <div className="hf-cont mx-auto max-w-3xl space-y-12 pt-6">
          <SectionHead
            eyebrow={c.contEyebrow}
            title={
              <>
                <span className="tp-dim">{c.contTitle[0]}</span> {c.contTitle[1]}
              </>
            }
            lead={c.contLead(total)}
          />
          {c.groups.map((g, k) => (
            <Reveal key={g.id} delay={k * 60}>
              <Card
                title={g.title}
                right={<span className="whitespace-nowrap text-caption text-fg-muted">{c.count(g.items.length)}</span>}
              >
                <p className="mb-2 max-w-2xl text-body-sm text-fg-muted">{g.hint}</p>
                <Accordion items={g.items} as="h3" />
              </Card>
            </Reveal>
          ))}
          <Reveal>
            <section aria-labelledby="keep-h">
              <h2 id="keep-h" className="font-display text-title text-fg">
                {c.keepGoing}
              </h2>
              <p className="mt-1 text-body-sm text-fg-muted">{c.keepLead}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <LinkButton variant="primary" pill href={href("/proof")}>
                  {c.linkProof}
                </LinkButton>
                {hasDevelopers ? (
                  <LinkButton variant="secondary" pill href={href("/developers")}>
                    {c.linkDevelopers}
                  </LinkButton>
                ) : null}
                <LinkButton variant="secondary" pill href={href("/how-it-works")}>
                  {c.linkHow}
                </LinkButton>
                <LinkButton variant="secondary" pill href={href("/trust")}>
                  {c.linkTrust}
                </LinkButton>
              </div>
            </section>
          </Reveal>
        </div>
      </Continuation>
    </div>
  );
}
