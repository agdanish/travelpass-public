import { type CSSProperties, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { useMotion } from "./motion";

/** The template's full scene, at full height (`--scene-h`, default 100svh). `tone="dark"` stays dark in both themes. */
export function Scene({
  id,
  label,
  className = "",
  style,
  innerRef,
  children,
  ...data
}: {
  id?: string;
  /** Accessible name of the scene region (the page's own <h1> normally sits inside it). */
  label?: string;
  className?: string;
  style?: CSSProperties;
  innerRef?: Ref<HTMLElement>;
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <section ref={innerRef} id={id} aria-label={label} className={`tp-scene ${className}`} style={style} {...data}>
      {children}
    </section>
  );
}

/**
 * The real content below the scene, in the shared components, tinted by the page's skin. It starts with a seam: a
 * gradient from the scene's last background colour (`seamFrom`) into the page ground, so there is no hard edge.
 */
export function Continuation({
  id,
  skin,
  wide = false,
  seamFrom,
  className = "",
  children,
}: {
  id?: string;
  skin?:
    | "cyber"
    | "glass"
    | "dots"
    | "eye"
    | "world"
    | "retro"
    | "paper"
    | "registry"
    | "trust"
    | "halftone"
    | "nexto"
    | "vault"
    | "dev"
    | "signal"
    | "scanner"
    | "cast"
    | "halo"
    | "ident"
    | "stair";
  wide?: boolean;
  /** CSS colour of the scene's last row of pixels; defaults to black. */
  seamFrom?: string;
  className?: string;
  children: ReactNode;
}) {
  const style = seamFrom ? ({ "--seam-from": seamFrom } as CSSProperties) : undefined;
  return (
    <section className={`tp-cont ${skin ? `skin-${skin}` : ""} ${className}`} style={style}>
      <div className="tp-seam" aria-hidden="true" />
      <div id={id} className="tp-cont-in" data-wide={wide || undefined}>
        {children}
      </div>
    </section>
  );
}

/** Fades and lifts its children in once they scroll into view, with the page's own easing (`--reveal-ease`). */
export function Reveal({
  delay = 0,
  className = "",
  children,
}: {
  delay?: number;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { allowed } = useMotion();
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !allowed) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [allowed]);
  return (
    <div
      ref={ref}
      className={`tp-reveal ${seen || !allowed ? "is-in" : ""} ${className}`}
      style={delay ? ({ "--reveal-delay": `${delay}ms` } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}

/** Eyebrow, heading and lead of a Continuation section, in the template's heading scale. */
export function SectionHead({
  eyebrow,
  title,
  lead,
  id,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  id?: string;
}) {
  return (
    <Reveal className="space-y-3 pt-4">
      <p className="tp-eyebrow">{eyebrow}</p>
      <h2 id={id} className="tp-h2">
        {title}
      </h2>
      {lead ? <p className="tp-lead">{lead}</p> : null}
    </Reveal>
  );
}
