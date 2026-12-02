import { Component, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Button, LinkButton } from "../ui";

type Props = { resetKey: string; fallback: (error: Error) => ReactNode; children: ReactNode };
type State = { error: Error | null; key: string };

/**
 * Catches whatever a page throws while it loads its chunk, renders or unmounts, so the shell (header, menu, footer) stays
 * alive and a visitor can retry or go elsewhere. Without it React unmounts the whole app on the first failed chunk and
 * only a reload brings it back. A new `resetKey` (another route, or a retry) clears the error.
 */
export class Boundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
  }
}

/** What a visitor sees when a page fails: what happened, Retry (no reload), reload, and a page that works. */
export function RouteError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <section
      data-route-error
      role="alert"
      className="mx-auto w-full max-w-(--tp-content-w) px-(--tp-gutter) pt-[calc(var(--tp-stack-h)+56px)] pb-20"
    >
      <h1 className="font-display text-h1">{t("routeErrorTitle")}</h1>
      <p className="mt-3 max-w-prose text-fg-muted">{t("routeErrorBody")}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button variant="primary" onClick={onRetry}>
          {t("retry")}
        </Button>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t("reloadPage")}
        </Button>
        <LinkButton variant="ghost" href={href("/app")}>
          {t("controlRoom")}
        </LinkButton>
      </div>
      <details className="mt-8 max-w-prose text-caption text-fg-subtle">
        <summary className="cursor-pointer">{t("errorDetail")}</summary>
        <code className="mt-2 block break-words">{error.message}</code>
      </details>
    </section>
  );
}

/** Last resort: the frame itself failed (nothing above it can help), so the only honest action is to start again. */
export function RootError() {
  const { t } = useI18n();
  return (
    <main
      data-route-error
      role="alert"
      className="mx-auto flex min-h-screen w-full max-w-(--tp-content-w) flex-col justify-center gap-4 px-(--tp-gutter)"
    >
      <h1 className="font-display text-h1">{t("rootErrorTitle")}</h1>
      <p className="max-w-prose text-fg-muted">{t("rootErrorBody")}</p>
      <div>
        <Button variant="primary" onClick={() => window.location.reload()}>
          {t("reloadPage")}
        </Button>
      </div>
    </main>
  );
}
