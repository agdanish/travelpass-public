import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { href } from "../router";

export type Mode = "sandbox" | "live";

/**
 * The mode label that replaced the full-width banner: a small chip in the header (dot and a short word) whose accessible name
 * is the full sentence ("Sandbox - simulated payment rail"). The longer explanation opens on hover, on keyboard focus and on
 * tap; Esc, a click elsewhere or leaving the chip closes it. On a view that shows live testnet evidence it says "Live testnet
 * evidence" instead. The unused label is a hidden ghost in the same grid cell, so the chip keeps one width in both modes and
 * the header never shifts when a visitor moves between the two kinds of page. Below 480 px only the dot shows.
 */
export function ModeChip({ mode, recorded, onProof }: { mode: Mode; recorded: boolean; onProof: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pinned = useRef(false);

  const live = mode === "live";
  const label = live ? t("chipLive") : t("chipSandbox");
  const ghost = live ? t("chipSandbox") : t("chipLive");
  const name = live ? t("chipLive") : t("sandboxName");
  const body = live
    ? recorded
      ? t("chipBodyLiveRecorded")
      : t("chipBodyLive")
    : recorded
      ? t("chipBodyRecorded")
      : t("chipBodySandbox");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const hover = window.matchMedia?.("(hover: hover)").matches ?? false;
    const close = () => {
      pinned.current = false;
      setOpen(false);
    };
    const onEnter = () => hover && setOpen(true);
    const onLeave = () => {
      if (!pinned.current && !el.contains(document.activeElement)) setOpen(false);
    };
    const onFocusIn = () => setOpen(true);
    const onFocusOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
      trigger.current?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (!el.contains(e.target as Node)) close();
    };
    el.addEventListener("mouseenter", onEnter);
    el.addEventListener("mouseleave", onLeave);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);
    el.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      el.removeEventListener("mouseenter", onEnter);
      el.removeEventListener("mouseleave", onLeave);
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("focusout", onFocusOut);
      el.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  const toggle = () => {
    if (open && pinned.current) {
      pinned.current = false;
      setOpen(false);
    } else {
      pinned.current = true;
      setOpen(true);
    }
  };

  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        type="button"
        className="tp-chip"
        data-kind={mode}
        data-ghost={ghost}
        aria-label={name}
        aria-expanded={open}
        aria-controls="tp-chip-pop"
        onClick={toggle}
      >
        <span className="tp-chip-label">{label}</span>
      </button>
      {open && (
        <div id="tp-chip-pop" className="tp-pop tp-chip-pop rounded-lg border">
          <p className="font-display text-body-sm font-semibold">{name}</p>
          <p className="mt-1 text-body-sm text-fg-muted">{body}</p>
          {!onProof && (
            <a
              href={href("/proof")}
              className="mt-2 inline-flex min-h-8 items-center text-body-sm text-link underline underline-offset-2 hover:text-link-hover"
            >
              {t("proofLink")}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
