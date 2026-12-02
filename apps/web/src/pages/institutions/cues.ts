/**
 * Which panel is shown at which scroll position. The scene is a tall track with a sticky stage; `progress` is how far through
 * the track the page has scrolled (0 at the top, 1 when the stage leaves). Each panel owns a slice as
 * `[fade in from, fade in to, fade out from, fade out to]`; the gaps between slices are on purpose, so two panels are never
 * readable at once. The last panel never fades out (its cue lies past the end).
 */
export const CUES: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0.15, 0.23],
  [0.35, 0.43, 0.57, 0.65],
  [0.77, 0.85, 1.1, 1.2],
];

/** Pixels a panel travels while it fades in and out. */
export const DRIFT = 22;

/** Where each panel is fully shown: what a click on its dot scrolls to. */
export const SHOWN_AT: readonly number[] = [0.04, 0.5, 0.95];

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

/** 0 before `a`, 1 after `b`, a smoothstep in between (a step when the two coincide). */
export const ramp = (p: number, a: number, b: number) =>
  b <= a ? (p >= b ? 1 : 0) : smooth(clamp((p - a) / (b - a), 0, 1));

export function panelAt(progress: number, i: number): { o: number; y: number } {
  const [a, b, c, d] = CUES[i];
  const enter = ramp(progress, a, b);
  const leave = ramp(progress, c, d);
  return { o: enter * (1 - leave), y: (1 - enter) * DRIFT - leave * DRIFT };
}

/** The panel that is the most visible at this progress. */
export function shownPanel(progress: number): number {
  let best = 0;
  let top = -1;
  for (let i = 0; i < CUES.length; i++) {
    const { o } = panelAt(progress, i);
    if (o > top) {
      top = o;
      best = i;
    }
  }
  return best;
}
