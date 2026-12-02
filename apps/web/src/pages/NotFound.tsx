import { useI18n } from "../i18n";
import { Continuation, Reveal, SectionHead } from "../scene/Scene";
import { useTheme } from "../theme-provider";
import { Card, Rich } from "../ui";
import { NF } from "./notfound/copy";
import { NotFoundScene } from "./notfound/NotFoundScene";

/**
 * Not found (route `*`). Template "Nexto" on top: says what happened, shows the address that did not match and points to
 * three pages that exist. Below it, the other three ways a screen can stop (403, an error, the node offline) as copy only:
 * what each one means on this site and what to do. Static text, so the live and the static site show the same page.
 */
export default function NotFoundPage() {
  const { lang } = useI18n();
  const { theme } = useTheme();
  const c = NF[lang];
  // The scene's own ground, so the seam below it has no edge.
  const seam = theme === "light" ? "#f7f7f7" : "var(--tp-bg)";
  return (
    <div>
      <NotFoundScene />
      <Continuation id="more" skin="nexto" seamFrom={seam}>
        <div className="mx-auto max-w-5xl space-y-10 pt-6">
          <SectionHead
            eyebrow={c.contEyebrow}
            title={
              <>
                <span className="tp-dim">{c.contTitle[0]}</span> {c.contTitle[1]}
              </>
            }
            lead={c.contLead}
          />
          <div className="grid gap-4 md:grid-cols-3">
            {c.variants.map((v, k) => (
              <Reveal key={v.code} delay={k * 60} className="h-full">
                <Card
                  title={v.title}
                  className="h-full"
                  right={
                    <span className="whitespace-nowrap rounded-md bg-hover px-2 py-0.5 font-mono text-caption text-fg-muted">
                      {v.code}
                    </span>
                  }
                >
                  <p className="text-body-sm text-fg-muted">
                    <Rich text={v.body} />
                  </p>
                  <p className="mt-3 text-body-sm text-fg">
                    <span className="font-semibold">{c.todoLabel}:</span> <Rich text={v.todo} />
                  </p>
                </Card>
              </Reveal>
            ))}
          </div>
        </div>
      </Continuation>
    </div>
  );
}
