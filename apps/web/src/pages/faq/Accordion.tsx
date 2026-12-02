import { ArrowRight } from "lucide-react";
import { useId, useState } from "react";
import { href } from "../../router";
import { Ic, Rich } from "../../ui";
import type { QA } from "./copy";

/**
 * One answer open at a time, like the template. The question is a button inside a heading (`as` sets its level), and a closed
 * answer is inert, so nothing inside it can take focus while it is folded away.
 */
export function Accordion({
  items,
  as: Heading,
  firstOpen = false,
}: {
  items: QA[];
  as: "h2" | "h3";
  firstOpen?: boolean;
}) {
  const base = useId();
  const [open, setOpen] = useState<number | null>(firstOpen ? 0 : null);
  return (
    <div className="hf-list">
      {items.map((item, i) => {
        const isOpen = open === i;
        const id = `${base}-${i}`;
        return (
          <div key={item.q} className="hf-q" data-open={isOpen || undefined}>
            <Heading className="hf-h">
              <button
                type="button"
                id={`${id}-q`}
                className="hf-btn"
                aria-expanded={isOpen}
                aria-controls={`${id}-a`}
                onClick={() => setOpen(isOpen ? null : i)}
              >
                <span>{item.q}</span>
                <svg className="hf-chev" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3 5l4 4 4-4" />
                </svg>
              </button>
            </Heading>
            <section id={`${id}-a`} className="hf-a" aria-labelledby={`${id}-q`} inert={!isOpen}>
              <div>
                <p>
                  <Rich text={item.a} />
                  {item.link ? (
                    <>
                      {" "}
                      <a className="hf-link" href={href(item.link.path)}>
                        {item.link.label}
                        <Ic icon={ArrowRight} size={14} />
                      </a>
                    </>
                  ) : null}
                </p>
              </div>
            </section>
          </div>
        );
      })}
    </div>
  );
}
