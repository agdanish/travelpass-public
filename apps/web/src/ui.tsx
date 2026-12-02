import {
  Anchor,
  Check,
  CircleCheck,
  CircleX,
  Copy,
  ExternalLink,
  FlaskConical,
  Hourglass,
  Info,
  LoaderCircle,
  type LucideIcon,
  Radio,
  Snowflake,
  TriangleAlert,
} from "lucide-react";
import {
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  Fragment,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { short } from "./api";
import { useI18n } from "./i18n";

/** Lucide icon with the cookbook's settings: 1.6 px rounded stroke (1.75 at 16 px and below), decorative unless labelled. */
export function Ic({
  icon: Icon,
  size = 16,
  label,
  className,
}: {
  icon: LucideIcon;
  size?: 12 | 14 | 16 | 20 | 24;
  label?: string;
  className?: string;
}) {
  return (
    <Icon
      size={size}
      strokeWidth={size <= 16 ? 1.75 : 1.6}
      className={`shrink-0 ${className ?? ""}`}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    />
  );
}

/* ───────────────────────────── Buttons ───────────────────────────── */

export type ButtonVariant = "primary" | "tonal" | "secondary" | "outline" | "ghost" | "danger" | "danger-outline";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

const BTN_BASE =
  "inline-flex items-center justify-center gap-2 border text-center font-display font-medium transition-colors duration-200 ease-standard disabled:cursor-not-allowed disabled:border-transparent disabled:bg-hover disabled:text-fg-disabled";
const BTN_VARIANT: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-pressed",
  tonal: "border-primary-line bg-primary-subtle text-primary-fg hover:border-primary",
  secondary: "border-transparent bg-hover text-fg hover:bg-line-strong",
  outline: "border-line-control bg-transparent text-fg hover:bg-hover",
  ghost: "border-transparent bg-transparent text-fg-muted hover:bg-hover hover:text-fg",
  danger: "border-transparent bg-danger-solid text-on-danger-solid hover:bg-danger-solid-hover",
  "danger-outline": "border-danger bg-transparent text-danger hover:bg-danger-bg",
};
const BTN_SIZE: Record<ButtonSize, string> = {
  sm: "min-h-8 px-3 text-body-sm",
  md: "min-h-10 px-4 text-body-sm",
  lg: "min-h-12 px-5 text-body",
  icon: "size-8 p-0 text-body-sm",
};
export const buttonClass = (variant: ButtonVariant = "secondary", size: ButtonSize = "md", pill = false) =>
  `${BTN_BASE} ${BTN_VARIANT[variant]} ${BTN_SIZE[size]} ${pill ? "rounded-pill" : "rounded-md"}`;

export function Button({
  variant = "secondary",
  size = "md",
  pill = false,
  icon,
  loading = false,
  className = "",
  children,
  type = "button",
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pill?: boolean;
  icon?: LucideIcon;
  loading?: boolean;
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${buttonClass(variant, size, pill)} ${className}`}
      {...rest}
    >
      {loading ? <Ic icon={LoaderCircle} className="motion-safe:animate-spin" /> : icon ? <Ic icon={icon} /> : null}
      {children}
    </button>
  );
}

/** A link that looks like a button (About actions, mode banner). */
export function LinkButton({
  variant = "secondary",
  size = "md",
  pill = false,
  external = false,
  icon,
  className = "",
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pill?: boolean;
  external?: boolean;
  icon?: LucideIcon;
}) {
  return (
    <a
      className={`${buttonClass(variant, size, pill)} ${className}`}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...rest}
    >
      {icon ? <Ic icon={icon} /> : null}
      {children}
      {external ? <Ic icon={ExternalLink} size={14} /> : null}
    </a>
  );
}

/* ───────────────────────────── Status pills and chips ───────────────────────────── */

export type Tone =
  | "cleared"
  | "refused"
  | "pending"
  | "frozen"
  | "verified"
  | "simulated"
  | "real"
  | "warning"
  | "neutral";

const PILL: Record<Tone, { cls: string; icon?: LucideIcon }> = {
  cleared: { cls: "border-st-cleared-line bg-st-cleared-bg text-st-cleared-fg", icon: CircleCheck },
  refused: { cls: "border-st-refused-line bg-st-refused-bg text-st-refused-fg", icon: CircleX },
  pending: {
    cls: "border-st-pending-approval-line bg-st-pending-approval-bg text-st-pending-approval-fg",
    icon: Hourglass,
  },
  frozen: { cls: "border-st-frozen-line bg-st-frozen-bg text-st-frozen-fg", icon: Snowflake },
  verified: {
    cls: "border-st-verified-onchain-line bg-st-verified-onchain-bg text-st-verified-onchain-fg",
    icon: Anchor,
  },
  simulated: {
    cls: "border-dashed border-st-simulated-line bg-st-simulated-bg text-st-simulated-fg",
    icon: FlaskConical,
  },
  real: { cls: "border-st-real-line bg-st-real-bg text-st-real-fg", icon: Radio },
  warning: { cls: "border-warning-line bg-warning-bg text-warning", icon: TriangleAlert },
  neutral: { cls: "border-line bg-hover text-fg-muted" },
};

/** Status pill: tinted fill + icon + the state's own text, so colour is never the only signal. */
export function Badge({
  tone = "neutral",
  children,
  icon = true,
  pulse = false,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: boolean;
  pulse?: boolean;
}) {
  const p = PILL[tone];
  return (
    <span
      className={`inline-flex min-h-6 items-center gap-1 rounded-sm border px-2 py-0.5 text-caption font-semibold ${p.cls} ${pulse ? "motion-safe:animate-tp-pulse" : ""}`}
    >
      {icon && p.icon ? <Ic icon={p.icon} size={14} /> : null}
      {children}
    </span>
  );
}

/**
 * Who decided a refusal or void (F8): a coordinator cancellation is never shown as an institution's refusal; an
 * institutional refusal names the institution that signed it; a regulator intervention names the enforcing institution.
 */
const PROVENANCE: Record<string, { tone: Tone; en: string; ko: string }> = {
  "coordinator-cancellation": { tone: "warning", en: "Coordinator cancellation", ko: "코디네이터 취소" },
  "institutional-refusal": { tone: "refused", en: "Institutional refusal", ko: "기관 거절" },
  "regulator-intervention": { tone: "frozen", en: "Regulator intervention", ko: "규제기관 조치" },
};
export function ProvenanceBadge({ data, lang }: { data?: Record<string, unknown>; lang: "en" | "ko" }) {
  const p = data?.provenance as { kind?: string; institution?: string; veto?: boolean; decision?: unknown } | undefined;
  const meta = p?.kind ? PROVENANCE[p.kind] : undefined;
  if (!p || !meta) return null;
  const by = p.kind === "coordinator-cancellation" ? "" : ` · ${p.institution ?? ""}`;
  const veto = p.veto ? (lang === "ko" ? " · 거부권" : " · veto") : "";
  const signed = p.kind !== "coordinator-cancellation" && p.decision ? (lang === "ko" ? " · 서명됨" : " · signed") : "";
  return (
    <Badge tone={meta.tone}>
      {meta[lang]}
      {by}
      {veto}
      {signed}
    </Badge>
  );
}

/** Timeline dot colour per tone (solid token fills; the pill beside it carries the text). */
export const TONE_DOT: Record<Tone, string> = {
  cleared: "bg-success",
  refused: "bg-danger",
  pending: "bg-primary-fg",
  frozen: "bg-info",
  verified: "bg-verified",
  simulated: "bg-warning",
  real: "bg-success-solid",
  warning: "bg-warning",
  neutral: "bg-fg-subtle",
};

/** Text input / password field (cookbook §8.5): 40 px, a 3:1 control border, token focus colour. */
export const inputClass =
  "block min-h-10 w-full rounded-md border border-line-control bg-surface px-3 font-mono text-code text-fg placeholder:text-fg-subtle focus-visible:border-primary";

/** Maps the node's state strings onto the domain tones (cookbook §8.7). */
export function stateTone(state: string): Tone {
  if (["DONE", "SETTLED", "DELIVERED", "PAYMENT_CONFIRMED", "Settled", "Active", "APPROVE", "Cleared"].includes(state))
    return "cleared";
  if (["REFUSED", "FAILED", "VOIDED", "Refused", "Voided", "Revoked", "REFUSE"].includes(state)) return "refused";
  if (state === "Frozen") return "frozen";
  if (state.startsWith("AWAITING")) return "pending";
  if (state === "PENDING_CONFIRMATION" || state === "REVIEW") return "warning";
  return "neutral";
}

/** Mono chip for ids and tx kinds. */
export function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-line bg-hover px-1.5 py-0.5 font-mono text-caption text-fg-muted">
      {children}
    </span>
  );
}

/** Small announcement-style tag. */
export function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-xs bg-primary-subtle px-2 py-0.5 font-display text-caption font-semibold text-primary-fg">
      {children}
    </span>
  );
}

/* ───────────────────────────── Hash / address / tx ───────────────────────────── */

/** Shown wherever a value is missing: never a guessed number or hash. */
export function Unavailable() {
  const { t } = useI18n();
  return (
    <span className="text-fg-subtle" title={t("unavailable")}>
      -<span className="sr-only">{t("unavailable")}</span>
    </span>
  );
}

export function Hash({
  value,
  url,
  n = 6,
  full = false,
}: {
  value?: string | null;
  url?: string | null;
  n?: number;
  /** Show the whole value (approval drawer: recipient and payer must be readable in full). */
  full?: boolean;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  if (!value) return <Unavailable />;
  const text = full ? value : short(value, n);
  return (
    <span
      className={`tp-num inline-flex items-center gap-0.5 font-mono text-code text-fg-muted ${full ? "break-all [overflow-wrap:anywhere]" : ""}`}
    >
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          title={value}
          className="inline-flex items-center gap-1 text-link underline-offset-2 hover:text-link-hover hover:underline"
        >
          {text}
          <Ic icon={ExternalLink} size={12} />
          <span className="sr-only"> - {t("explorer")}</span>
        </a>
      ) : (
        <span title={value}>{text}</span>
      )}
      <button
        type="button"
        aria-label={`${t("copy")} ${short(value, n)}`}
        className="inline-flex size-6 items-center justify-center rounded-sm text-fg-subtle transition-colors duration-150 hover:bg-hover hover:text-fg"
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 900);
          });
        }}
      >
        <Ic icon={copied ? Check : Copy} size={14} />
      </button>
      <span role="status" className="sr-only">
        {copied ? t("copied") : ""}
      </span>
    </span>
  );
}

/* ───────────────────────────── Surfaces ───────────────────────────── */

export function Card({
  title,
  right,
  children,
  className = "",
  highlight = false,
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  highlight?: boolean;
}) {
  return (
    <section
      className={`tp-card min-w-0 rounded-lg border bg-surface p-(--tp-card-pad) ${highlight ? "border-primary-line" : "border-line"} ${className}`}
    >
      {(title || right) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          <h2 className="tp-card-title font-display text-title text-fg">{title}</h2>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

/** Nested surface inside a card (corridor side, screening report, JSON panel). */
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`tp-panel min-w-0 rounded-md border border-line bg-raised p-3 ${className}`}>{children}</div>;
}

export function KpiTile({ value, label }: { value?: string | number | null; label: string }) {
  return (
    <div className="tp-kpi rounded-lg border border-line bg-raised p-4">
      <div className="tp-num text-kpi text-fg">{value === undefined || value === null ? <Unavailable /> : value}</div>
      <div className="mt-1 text-caption text-fg-muted wrap-anywhere">{label}</div>
    </div>
  );
}

/** Scroll region for wide tables: keyboard-focusable and labelled. */
export function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a scroll region is a focusable div; <section> would add a landmark per table
    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must be able to scroll a wide table (axe: scrollable-region-focusable)
    <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto rounded-sm">
      {children}
    </div>
  );
}
export const TH = "px-3 py-2 text-left text-overline font-semibold uppercase text-fg-subtle";
export const TD = "px-3 py-(--tp-cell-py) align-top";

/** Check list row: icon + text, so a failed check is never only red. */
export function Tick({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-body-sm">
      <Ic icon={ok ? CircleCheck : CircleX} className={`mt-0.5 ${ok ? "text-success" : "text-danger"}`} />
      <span className={ok ? "text-fg" : "text-danger"}>{children}</span>
    </li>
  );
}

/** Inline outcome message (cookbook §8.13): icon + one text node, so tests and screen readers read it whole. */
export function Inline({
  tone = "cleared",
  children,
}: {
  tone?: "cleared" | "refused" | "warning" | "pending";
  children: string;
}) {
  const p = PILL[tone];
  return (
    <p
      role={tone === "refused" ? "alert" : "status"}
      className={`mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-body-sm ${p.cls}`}
    >
      <Ic icon={p.icon ?? Info} className="mt-0.5" />
      <span>{children}</span>
    </p>
  );
}

export function EmptyState({ icon = Info, title, hint }: { icon?: LucideIcon; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-6 text-center">
      <Ic icon={icon} size={24} className="text-fg-subtle" />
      <p className="text-body-sm text-fg">{title}</p>
      {hint && <p className="max-w-prose text-caption text-fg-muted">{hint}</p>}
    </div>
  );
}

/** Loading placeholder: skeleton rows at their final height plus a status text for screen readers. */
export function Loading({ rows = 3 }: { rows?: number }) {
  const { t } = useI18n();
  const keys = Array.from({ length: rows }, (_, i) => `sk-${i}`);
  return (
    <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">{t("loading")}</span>
      {keys.map((k) => (
        <div key={k} className="h-(--tp-row-h) rounded-md bg-hover motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

/** Copy with `code` spans. The copy is plain text, so nothing else is ever turned into markup. */
export function Rich({ text }: { text: string }) {
  let at = 0;
  return (
    <>
      {/* Empty parts (copy that starts or ends with a code span) are dropped: a zero-length part would share its key with the next one. */}
      {text
        .split(/(`[^`]+`)/)
        .filter(Boolean)
        .map((part) => {
          const key = at;
          at += part.length;
          return part.startsWith("`") ? (
            <code key={key}>{part.slice(1, -1)}</code>
          ) : (
            <Fragment key={key}>{part}</Fragment>
          );
        })}
    </>
  );
}

/** Puts text on the clipboard: the async API where the page may use it, a hidden text area otherwise. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the text-area route (a blocked or insecure context)
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

/**
 * A Copy button that says "Copied" for a moment (and tells screen readers). Its accessible name is "Copy <label>". Without
 * children it shows an icon and the word; pass a render function to draw it differently.
 */
export function CopyButton({
  text,
  label,
  className = "",
  children,
}: {
  text: string;
  label: string;
  className?: string;
  children?: (copied: boolean) => ReactNode;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = () => {
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <>
      <button type="button" className={className} aria-label={`${t("copy")} ${label}`} onClick={run}>
        {children ? (
          children(copied)
        ) : (
          <>
            <Ic icon={copied ? Check : Copy} size={14} />
            {copied ? t("copied") : t("copy")}
          </>
        )}
      </button>
      <span role="status" className="sr-only">
        {copied ? t("copied") : ""}
      </span>
    </>
  );
}

/**
 * A code block: a title, a language label and a Copy button above a horizontally scrollable, keyboard-focusable, labelled
 * region. The text is shown exactly as given (no highlighting, nothing is evaluated).
 */
export function CodeBlock({
  code,
  title,
  lang = "text",
  className = "",
}: {
  code: string;
  title: string;
  lang?: string;
  className?: string;
}) {
  return (
    <figure className={`tp-code m-0 min-w-0 overflow-hidden rounded-lg border border-line bg-canvas ${className}`}>
      <figcaption className="flex items-center justify-between gap-3 border-b border-line px-4 py-1.5">
        <span className="min-w-0 truncate font-mono text-caption text-fg-muted">
          <span className="text-fg">{title}</span>
          <span aria-hidden="true"> · </span>
          {lang}
        </span>
        <CopyButton
          text={code}
          label={title}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-transparent px-2 text-caption font-medium text-fg-muted transition-colors duration-150 hover:bg-hover hover:text-fg"
        />
      </figcaption>
      <TableWrap label={title}>
        <pre className="m-0 p-4 font-mono text-code leading-6 text-fg">
          <code>{code}</code>
        </pre>
      </TableWrap>
    </figure>
  );
}
