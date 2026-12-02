// Class audit: Tailwind v4 silently ignores a class it cannot resolve, and the token theme drops the default palette, so a
// leftover `text-slate-400` would render nothing. This script compiles apps/web/src/styles.css, extracts every class-like
// token from apps/web/src/**/*.tsx and reports (1) tokens that generate no CSS and are not a class defined in styles.css,
// (2) hard-coded colours (hex / rgb() / [#…]) outside the generated theme. Exit code 1 when anything is found.
//   node docs/design/tokens/audit-classes.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const web = join(root, "apps", "web");
const req = createRequire(join(web, "package.json"));
const vitePkg = req.resolve("@tailwindcss/vite");
const nodePkg = createRequire(vitePkg).resolve("@tailwindcss/node");
const { compile } = await import(pathToFileURL(nodePkg).href);

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") || p.endsWith(".ts") ? [p] : [];
  });
const files = [...walk(join(web, "src")), join(web, "index.html")];

const css = readFileSync(join(web, "src", "styles.css"), "utf8");
const own = new Set([...css.matchAll(/^\s*\.([a-z][\w-]*)\s*[{,]/gm)].map((m) => m[1]));
const compiler = await compile(css, { base: join(web, "src"), onDependency() {} });

const cand = new Set();
const hard = [];
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/[A-Za-z0-9_:/[\].%#()-]+/g)) {
    const t = m[0];
    if (/^[a-z!-][\w:/[\].%#()-]*$/.test(t) && /[a-z]/.test(t) && !t.includes("(") && t.length > 1) cand.add(t);
  }
  if (!f.endsWith("index.html")) for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g)) hard.push(`${f.replace(`${root}\\`, "")}: ${m[0]}`);
}
const esc = (c) => c.replace(/([:/[\].%#()])/g, "\\$1");
const out = compiler.build([...cand]);
const generated = new Set([...cand].filter((c) => out.includes(`.${esc(c)}`)));
// Only report tokens that look like utilities (a known Tailwind prefix) and produced nothing.
const prefixes = /^(text|bg|border|ring|outline|shadow|fill|stroke|divide|from|to|via|placeholder|accent|decoration|caret|font|rounded|p[xytrbl]?|m[xytrbl]?|gap|space|w|h|min|max|size|inset|top|left|right|bottom|z|grid|col|row|flex|items|justify|self|content|order|basis|grow|shrink|leading|tracking|duration|ease|animate|opacity|transition|underline|truncate|break|whitespace|overflow|object|cursor|select|pointer|sr|not|list|table|align|hidden|block|inline|fixed|absolute|relative|sticky|isolate|backdrop|blur|sm|md|lg|xl|2xl|hover|focus|focus-visible|disabled|active|aria|data|group|peer|motion|dark|light)(-|:|$)/;
const notClasses = new Set(["content-type", "data-theme"]);
const isAttribute = (c) => /^(aria|data)-[a-z-]+$/.test(c); // header and attribute names that happen to look like utilities
const bad = [...cand].filter((c) => !generated.has(c) && prefixes.test(c) && !own.has(c) && !/^[a-z]+$/.test(c) && !c.endsWith(":") && !notClasses.has(c) && !isAttribute(c));
console.log(`candidates: ${cand.size}, generated: ${generated.size}`);
if (bad.length) console.log(`UNRESOLVED utility-like classes (render nothing):\n  ${bad.sort().join("\n  ")}`);
if (hard.length) console.log(`HARD-CODED colours:\n  ${hard.join("\n  ")}`);
process.exit(bad.length || hard.length ? 1 : 0);
