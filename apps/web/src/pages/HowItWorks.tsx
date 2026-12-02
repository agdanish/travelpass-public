import { ArrowRight } from "lucide-react";
import { STATIC } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { Chip, LinkButton, Panel } from "../ui";
import { CubeScene } from "./how/CubeScene";
import { HW } from "./how/copy";

/**
 * How it works (/how-it-works). Template "Design World" on top: a glass cube refracting "Know Your Agent", one quarter turn
 * per Know-Your-Agent question. Below it: the eight steps of one payment, from the principal's signature to the verified
 * settlement, and the six questions with the sandbox scenario that answers each. Static content, so it is on the static
 * site too.
 */
export default function HowItWorksPage() {
  const { lang, t } = useI18n();
  const c = HW[lang];
  return (
    <div>
      <CubeScene />
      <Continuation id="flow" skin="world" seamFrom="#000">
        <SectionHead
          eyebrow={c.eyebrow}
          title={
            <>
              <span className="tp-dim">{c.title[0]}</span> {c.title[1]}
            </>
          }
          lead={c.lead}
        />
        <ol className="hw-steps" aria-label={c.stepsAria}>
          {c.steps.map(([title, body], i) => (
            <li key={title}>
              <Reveal className="hw-step">
                <span className="hw-num" aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
        <div className="mt-8 flex flex-wrap gap-3">
          <LinkButton variant="primary" pill href={href("/app")}>
            {STATIC ? t("runRecorded") : c.runIt}
            <ArrowRight size={16} aria-hidden="true" />
          </LinkButton>
          <LinkButton variant="outline" pill href={href("/verify")}>
            {c.verifyIt}
          </LinkButton>
          <LinkButton variant="outline" pill href={href("/proof")}>
            {c.readProof}
          </LinkButton>
        </div>

        <div className="mt-24">
          <SectionHead
            eyebrow={c.qEyebrow}
            title={
              <>
                <span className="tp-dim">{c.qTitle[0]}</span> {c.qTitle[1]}
              </>
            }
            lead={c.qLead}
          />
          <ol className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {c.questions.map(([q, a, where], i) => (
              <li key={q}>
                <Reveal delay={(i % 3) * 70} className="h-full">
                  <Panel className="h-full">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="font-mono text-caption text-fg-subtle">Q{i + 1}</span>
                      <Chip>{where}</Chip>
                    </div>
                    <h3 className="mb-2 font-display text-title text-fg">{q}</h3>
                    <p className="text-body-sm text-fg-muted">{a}</p>
                  </Panel>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </Continuation>
    </div>
  );
}
