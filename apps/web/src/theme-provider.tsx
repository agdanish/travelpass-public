import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";
import { switchTheme } from "./theme-switch";

export type Theme = "dark" | "light";
const KEY = "travelpass.theme";
/** The browser UI colour (mobile address bar) for each theme: the page ground tokens. */
const BROWSER_UI: Record<Theme, string> = { dark: "#101012", light: "#ffffff" };

const systemTheme = (): Theme =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";

const parse = (v: string | null): Theme | null => (v === "dark" || v === "light" ? v : null);

const stored = (): Theme | null => {
  try {
    return parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
};

/** The one writer of the theme on the page: `<html data-theme>`, `color-scheme` and the browser UI colour. */
function apply(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BROWSER_UI[theme]);
}

const Ctx = createContext<{ theme: Theme; toggle: (from?: Element | null) => void }>({
  theme: "dark",
  toggle: () => {},
});

/**
 * Theme choice: an explicit "dark" | "light" is saved; with no choice the OS preference applies and follows the OS live. Either
 * way the resolved theme is written to <html data-theme> by `apply` (the same logic as the inline script in index.html, which
 * runs before first paint, so there is no flash). Another tab changing the choice updates this one.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<Theme | null>(stored());
  const [system, setSystem] = useState<Theme>(systemTheme());
  const theme = choice ?? system;

  useLayoutEffect(() => apply(theme), [theme]);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    const onSystem = () => setSystem(mq?.matches ? "light" : "dark");
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) setChoice(parse(e.newValue));
    };
    mq?.addEventListener("change", onSystem);
    window.addEventListener("storage", onStorage);
    return () => {
      mq?.removeEventListener("change", onSystem);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  /** Switches to the other theme. `from` is the button the circle grows from (the switch is animated, see theme-switch.ts). */
  const toggle = useCallback(
    (from?: Element | null) => {
      const next: Theme = theme === "dark" ? "light" : "dark";
      // Saved at once, so a reload in the middle of the animation keeps the choice.
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* storage unavailable: the choice lasts for this tab */
      }
      // The layout effect that writes data-theme runs inside flushSync: the page is in its new state when this returns, which is
      // what a view transition needs from its update callback.
      switchTheme(from ?? null, () => flushSync(() => setChoice(next)));
    },
    [theme],
  );
  return <Ctx.Provider value={{ theme, toggle }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
