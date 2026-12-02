// Seeded search for a colour-blind-safe 6-series chart palette (result is hard-coded in build.mjs). Run: node docs/design/tokens/viz-search.mjs
import { oklchToHex, minSeparation, contrast } from "./color-lib.mjs";
const run = (Ls, surface, fixedFirst, label) => {
  const cands = [];
  for (let h = 0; h < 360; h += 10) for (const L of Ls) for (const C of [0.12, 0.16]) cands.push(oklchToHex([L, C, h]));
  const ok = cands.filter((c) => contrast(c, surface) >= 3);
  let best = { score: -1 };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let it = 0; it < 40000; it++) {
    const pal = [fixedFirst];
    while (pal.length < 6) { const c = ok[Math.floor(rnd() * ok.length)]; if (!pal.includes(c)) pal.push(c); }
    const s = minSeparation(pal);
    const score = Math.min(s.normal, s.protan, s.deutan, s.tritan);
    if (score > best.score) best = { score, pal, s };
  }
  console.log(label, best.score.toFixed(1), JSON.stringify(best.s), best.pal.join(" "));
};
run([0.62, 0.72, 0.82, 0.9], "#1c1c20", oklchToHex([0.72, 0.14, 295]), "dark ");
run([0.38, 0.48, 0.58], "#fafaff", oklchToHex([0.55, 0.17, 295]), "light");
