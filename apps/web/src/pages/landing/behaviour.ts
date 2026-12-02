import { type RefObject, useEffect } from "react";

/**
 * The landing page's small behaviours, ported from the standalone page: each is an effect with a cleanup, so nothing keeps
 * running after the page is left. `still` is true when motion is off or reduced: everything is shown at once and nothing loops.
 */

/** Sections fade in once on screen; the rail follows the section that holds the middle of the screen. */
export function useReveal(root: RefObject<HTMLElement | null>, still: boolean, onActive: (i: number) => void) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const sections = [...el.querySelectorAll<HTMLElement>("section")];
    if (still) for (const s of sections) s.classList.add("in");
    const show = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) e.target.classList.add("in");
      },
      { threshold: 0.15 },
    );
    const rail = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.intersectionRatio > 0.5) onActive(sections.indexOf(e.target as HTMLElement));
      },
      { threshold: [0.5, 0.51] },
    );
    for (const s of sections) {
      show.observe(s);
      rail.observe(s);
    }
    return () => {
      show.disconnect();
      rail.disconnect();
    };
  }, [root, still, onActive]);
}

/** The prompt box types one instruction, holds it, erases it, and previews the next one. Written to the DOM directly (38 ms steps). */
export function useTyping(
  typed: RefObject<HTMLElement | null>,
  next: RefObject<HTMLElement | null>,
  prompts: readonly string[],
  still: boolean,
) {
  useEffect(() => {
    const out = typed.current;
    const preview = next.current;
    if (!out || !preview || prompts.length === 0) return;
    let alive = true;
    const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
    (async () => {
      let i = 0;
      while (alive) {
        const text = prompts[i] ?? "";
        preview.textContent = prompts[(i + 1) % prompts.length] ?? "";
        if (still) {
          out.textContent = text;
          await wait(4000);
        } else {
          for (let k = 1; k <= text.length && alive; k++) {
            out.textContent = text.slice(0, k);
            await wait(38);
          }
          await wait(2600);
          for (let k = text.length; k > 0 && alive; k -= 2) {
            out.textContent = text.slice(0, Math.max(0, k - 2));
            await wait(14);
          }
          out.textContent = "";
          await wait(250);
        }
        i = (i + 1) % prompts.length;
      }
    })();
    return () => {
      alive = false;
    };
  }, [typed, next, prompts, still]);
}

/** The capability strip slides one tab every 2.4 s; its last tab repeats the first, so it jumps back unseen. */
export function useStrip(strip: RefObject<HTMLElement | null>, count: number, still: boolean) {
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const cells = [...el.children] as HTMLElement[];
    let at = 0;
    const paint = () => {
      cells.forEach((c, i) => {
        c.classList.toggle("on", i === at);
        c.classList.toggle("past", i < at);
        c.firstElementChild?.classList.toggle("brk", i === at);
      });
    };
    const go = (i: number, animate = true) => {
      el.style.transition = animate ? "" : "none";
      at = i;
      el.style.transform = `translateX(${-i * (cells[0]?.offsetWidth ?? 0)}px)`;
      paint();
    };
    go(0, false);
    const relayout = () => go(at, false);
    window.addEventListener("resize", relayout);
    let tick = 0;
    let jump = 0;
    if (!still)
      tick = window.setInterval(() => {
        if (document.hidden) return;
        go(at + 1);
        if (at === count - 1) jump = window.setTimeout(() => go(0, false), 950);
      }, 2400);
    return () => {
      window.removeEventListener("resize", relayout);
      window.clearInterval(tick);
      window.clearTimeout(jump);
    };
  }, [strip, count, still]);
}

/** Gradient frames around the headline lines, drawn as SVG so the cut corner keeps its border. Redrawn when the text or size changes. */
export function useFrames(root: RefObject<HTMLElement | null>, text: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `text` is the trigger, the frames are measured from the DOM
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const draw = () => {
      for (const f of el.querySelectorAll<HTMLElement>("[data-frame]")) {
        const w = f.offsetWidth;
        const h = f.offsetHeight;
        const kind = f.dataset.frame ?? "full";
        const c = kind === "cut" ? Math.min(h * 0.42, 30) : 0;
        const d = c ? `M1 1H${w - 1}V${h - c}L${w - c} ${h - 1}H1Z` : `M1 1H${w - 1}V${h - 1}H1Z`;
        let svg = f.querySelector("svg.f");
        if (!svg) {
          svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("class", "f");
          svg.setAttribute("aria-hidden", "true");
          f.append(svg);
        }
        svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        svg.innerHTML = `<path d="${d}" fill="none" stroke="url(#lp-g-${kind})" stroke-width="2"/>`;
      }
    };
    draw();
    let alive = true;
    void document.fonts?.ready.then(() => alive && draw());
    window.addEventListener("resize", draw);
    return () => {
      alive = false;
      window.removeEventListener("resize", draw);
    };
  }, [root, text]);
}
