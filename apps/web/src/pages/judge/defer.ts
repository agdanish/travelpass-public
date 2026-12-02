import { useEffect, useState } from "react";
import { useAfterTransition } from "../../scene/motion";

/**
 * False while the reviewer path is being mounted and while the page transition runs, then true for good (a latch).
 * Heavy start-up work (painting the hero's layers, compiling its shaders, verifying the tamper demo's bundle, building the
 * evidence register) waits for it, so it never lands in the task that builds the page or under the scan. The extra task
 * also covers an instant swap (`?motion=off`, reduced motion), where the page can mount after the transition has ended.
 */
export function useAfterBuild(): boolean {
  const after = useAfterTransition();
  const [next, setNext] = useState(false);
  useEffect(() => {
    if (!after) return;
    const t = window.setTimeout(() => setNext(true), 0);
    return () => window.clearTimeout(t);
  }, [after]);
  return after && next;
}

/**
 * How many of `total` parts to render: none until `useAfterBuild`, then one more per task, so that no single task builds
 * all of them.
 */
export function useStagedCount(total: number): number {
  const go = useAfterBuild();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!go || n >= total) return;
    const t = window.setTimeout(() => setN((k) => k + 1), 0);
    return () => window.clearTimeout(t);
  }, [go, n, total]);
  return n;
}
