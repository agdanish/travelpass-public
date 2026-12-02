/**
 * pnpm pages:build - builds the two standalone marketing pages (landing + FAQ) from apps/web/pages/*.html into
 * apps/web/public/, so the node service serves them at /landing.html and /faq.html and `pnpm site:build` ships them.
 *
 * Each page is a single self-contained file: a `/*@fonts name name …*\/` marker in a template is replaced by
 * @font-face rules with the woff2 files from apps/web/src/assets/fonts inlined as base64 (SIL OFL; licences next to
 * the files), and `<!--@mark-->` by the TravelPass mark (geometry from brand/TravelPass_Logo_Kit, transparent corners).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromRoot } from "@travelpass/config";

const FONTS: Record<string, { family: string; weight: string; file: string }> = {
  "poppins-500": { family: "Poppins", weight: "500", file: "poppins-latin-500-normal.woff2" },
  "poppins-600": { family: "Poppins", weight: "600", file: "poppins-latin-600-normal.woff2" },
  "poppins-700": { family: "Poppins", weight: "700", file: "poppins-latin-700-normal.woff2" },
  inter: { family: "Inter", weight: "100 900", file: "inter-latin-wght-normal.woff2" },
};
const fontDir = fromRoot("apps", "web", "src", "assets", "fonts");

function fontFaces(names: string[]): string {
  return names
    .map((n) => {
      const f = FONTS[n];
      if (!f) throw new Error(`unknown font "${n}"`);
      const b64 = readFileSync(join(fontDir, f.file)).toString("base64");
      return `@font-face{font-family:"${f.family}";font-style:normal;font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
    })
    .join("\n");
}

/**
 * The mark, read from the generated brand file (which takes its paths from the owner's logo kit). Each copy gets its
 * own gradient id: a gradient defined inside a hidden copy would not paint the visible ones.
 */
let markN = 0;
function mark(): string {
  const id = `tpm-g${++markN}`;
  const svg = readFileSync(fromRoot("brand", "logo", "travelpass-mark.svg"), "utf8");
  return svg
    .replace(/<title>[^<]*<\/title>/, "")
    .replace(/ width="64" height="64" role="img" aria-label="TravelPass"/, ' aria-hidden="true" focusable="false"')
    .replace(/id="tp-g"/g, `id="${id}"`)
    .replace(/url\(#tp-g\)/g, `url(#${id})`)
    .trim();
}

for (const page of ["landing", "faq"]) {
  let html = readFileSync(fromRoot("apps", "web", "pages", `${page}.html`), "utf8");
  html = html.replace(/\/\*@fonts ([^*]+)\*\//g, (_, list: string) => fontFaces(list.trim().split(/\s+/)));
  html = html.replace(/<!--@mark-->/g, () => mark());
  writeFileSync(fromRoot("apps", "web", "public", `${page}.html`), html);
  console.log(`✓ apps/web/public/${page}.html (${Math.round(html.length / 1024)} KB)`);
}
