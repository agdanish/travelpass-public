import { useEffect, useRef, useState } from "react";

/**
 * Types `text` one character at a time (the templates' `useTypewriter`: 38 ms per character after a 600 ms delay).
 * `enabled: false` (reduced motion, `?motion=off`) shows the whole text at once. Once typing has finished, a changed text
 * (the language switch) appears whole instead of being typed again.
 */
export function useTypewriter(text: string, { speed = 38, startDelay = 600, enabled = true } = {}) {
  const [n, setN] = useState(enabled ? 0 : Number.POSITIVE_INFINITY);
  const length = useRef(text.length);
  length.current = text.length;
  useEffect(() => {
    if (!enabled) {
      setN(Number.POSITIVE_INFINITY);
      return;
    }
    let tick = 0;
    const start = window.setTimeout(() => {
      let i = 0;
      tick = window.setInterval(() => {
        i += 1;
        if (i >= length.current) {
          window.clearInterval(tick);
          setN(Number.POSITIVE_INFINITY);
        } else setN(i);
      }, speed);
    }, startDelay);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(tick);
    };
  }, [enabled, speed, startDelay]);
  return { displayed: text.slice(0, n), done: n >= text.length };
}
