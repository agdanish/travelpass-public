import { useEffect } from "react";
import { useI18n } from "../i18n";
import type { Theme } from "../theme-provider";

/**
 * After a theme switch a screen reader hears "Light theme on" (a polite, visually hidden live region). Nothing is shown: the
 * switch has already happened and needs no confirmation or click. The text clears itself, so the region is empty again for the
 * next switch.
 */
export function ThemeAnnouncer({ theme, onDone }: { theme: Theme | null; onDone: () => void }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!theme) return;
    const id = window.setTimeout(onDone, 4000);
    return () => window.clearTimeout(id);
  }, [theme, onDone]);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {theme ? t(theme === "light" ? "themeOnLight" : "themeOnDark") : ""}
    </div>
  );
}
