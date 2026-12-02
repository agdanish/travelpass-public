// README screenshots of the public demo build. Usage (repo root):
//   pnpm demo:site && (SKIP_BUILD=1 node e2e/support/demo-site.mjs 4031 &) && node brand/readme/capture-screenshots.mjs http://127.0.0.1:4031/travelpass-public/
// In a container without a GPU the app rejects software WebGL, so the hero is forced past that guard (failIfMajorPerformanceCaveat
// off, renderer name masked). This changes only the GPU check; the hero, its text and every fact shown are the app's own.
// Provenance is written to brand/readme/SCREENSHOTS.md.
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(`${process.cwd()}/`)("playwright");
const BASE = process.argv[2] ?? "http://127.0.0.1:4031/travelpass-public/";
const OUT = "brand/readme";
const sha = execSync("git rev-parse --short HEAD").toString().trim();
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const forceGl = () => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, opts) {
    if (opts && typeof opts === "object") opts = { ...opts, failIfMajorPerformanceCaveat: false };
    return orig.call(this, type, opts);
  };
  const gp = WebGL2RenderingContext.prototype.getParameter;
  WebGL2RenderingContext.prototype.getParameter = function (p) {
    const ext = this.getExtension("WEBGL_debug_renderer_info");
    if (ext && p === ext.UNMASKED_RENDERER_WEBGL) return "Test GPU";
    return gp.call(this, p);
  };
};
const rows = [];

async function open(lang, theme, w, h, hash) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await ctx.addInitScript(
    ([l, t]) => {
      localStorage.setItem("travelpass.lang", l);
      localStorage.setItem("travelpass.theme", t);
    },
    [lang, theme],
  );
  await ctx.addInitScript(forceGl);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}#${hash}`);
  await page.waitForSelector("main h1");
  await page.waitForTimeout(2800);
  return { ctx, page, errors };
}
async function tear(page) {
  const box = await page.locator('[data-testid="tear-hero"]').boundingBox();
  if (!box) return;
  await page.mouse.move(box.x + box.width * 0.18, box.y + box.height * 0.62);
  for (let i = 0; i <= 14; i++)
    await page.mouse.move(box.x + box.width * (0.18 + i * 0.045), box.y + box.height * (0.62 - i * 0.012), { steps: 2 });
  await page.waitForTimeout(350);
}
async function shot(page, file, meta, clip) {
  await page.screenshot({ path: `${OUT}/${file}`, type: "jpeg", quality: 82, ...(clip ? { clip } : {}) });
  rows.push({ file, ...meta });
}

// 1. Reviewer Path hero, EN, light and dark
for (const theme of ["light", "dark"]) {
  const { ctx, page, errors } = await open("en", theme, 1440, 900, "/judge");
  const renderer = await page.getAttribute('[data-testid="tear-hero"]', "data-renderer");
  await tear(page);
  await shot(page, `reviewer-path-${theme}.jpg`, { route: "/judge", theme, lang: "en", viewport: "1440x900@2", scenario: "none", mode: `demo build, hero renderer ${renderer}`, errors: errors.length });
  await ctx.close();
}
// 2. Reviewer Path, Korean, dark, phone
{
  const { ctx, page, errors } = await open("ko", "dark", 390, 844, "/judge");
  await shot(page, "reviewer-path-ko-dark-390.jpg", { route: "/judge", theme: "dark", lang: "ko", viewport: "390x844@2", scenario: "none", mode: "demo build", errors: errors.length });
  await ctx.close();
}
// 3. Control Room after S1 settles (replay), EN light
{
  const { ctx, page, errors } = await open("en", "light", 1440, 900, "/app#console");
  await page.getByRole("button", { name: /^Run S1$/ }).click();
  for (let gate = 0; gate < 2; gate++) {
    await page.locator('dialog[aria-labelledby="approval-title"]').waitFor({ timeout: 15000 });
    if (gate === 0) await shot(page, "control-room-gate.jpg", { route: "/app", theme: "light", lang: "en", viewport: "1440x900@2", scenario: "S1 at gate 1 (Before Signing)", mode: "in-browser replay of the sandbox engine", errors: errors.length });
    await page.getByRole("button", { name: /^Approve$/ }).click();
    await page.waitForTimeout(400);
  }
  await page.locator("button[data-flow]").first().waitFor();
  await page.waitForFunction(() => document.querySelector("button[data-flow]")?.getAttribute("data-state") === "DONE", null, { timeout: 20000 });
  await page.waitForTimeout(800);
  await shot(page, "control-room-settled.jpg", { route: "/app", theme: "light", lang: "en", viewport: "1440x900@2", scenario: "S1 settled after two approvals", mode: "in-browser replay of the sandbox engine", errors: errors.length });
  await ctx.close();
}
// 4. Tamper demo on the Reviewer Path, EN dark: change the payee with the integrity hash recomputed
{
  const { ctx, page, errors } = await open("en", "dark", 1440, 900, "/judge#tamper");
  await page.locator('button[data-tamper="payee"]').scrollIntoViewIfNeeded();
  await page.locator('button[data-tamper="payee"]').click();
  await page.getByTestId("verdict-tampered").waitFor();
  await page.waitForTimeout(600);
  const sec = await page.locator("#tamper").boundingBox();
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, (sec?.y ?? 0) + (await page.evaluate(() => window.scrollY)) - 80));
  await page.waitForTimeout(500);
  await shot(page, "tamper-fail.jpg", { route: "/judge#tamper", theme: "dark", lang: "en", viewport: "1440x900@2", scenario: "example sandbox bundle, payee changed, hash recomputed", mode: "in-browser check", errors: errors.length });
  await ctx.close();
}
await browser.close();

const md = [
  "# README screenshots: provenance",
  "",
  `Captured ${new Date().toISOString()} by \`brand/readme/capture-screenshots.mjs\` from the demo build of commit \`${sha}\` (branch presentation/strategic-comms), served at the GitHub Pages sub-path. Chromium (SwiftShader) with the hero's GPU guard bypassed for capture only. Every screen shows the in-browser replay or the Reviewer Path; none shows a live transaction. JPEG quality 82, device scale 2.`,
  "",
  "| File | Route | Theme | Language | Viewport | Scenario | Mode | Console errors |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((r) => `| ${r.file} | \`${r.route}\` | ${r.theme} | ${r.lang} | ${r.viewport} | ${r.scenario} | ${r.mode} | ${r.errors} |`),
  "",
];
writeFileSync(`${OUT}/SCREENSHOTS.md`, md.join("\n"));
console.log(rows);
