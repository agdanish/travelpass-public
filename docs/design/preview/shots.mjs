// Screenshots of the TravelPass web UI served by the design-preview fixture server (docs/design/preview/server.mjs).
//   node docs/design/preview/shots.mjs --out <dir> [--base http://localhost:4000] [--langs en,ko] [--themes dark,light] [--sizes 1440x900,390x844]
// Pages: control-room (idle), control-room + approval drawer, compliance (agents), compliance (regulator view), proof, about.
// The data is a fixture (fictional entities, "unavailable" payment evidence): these images are design previews, never proof.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const out = arg("out", "docs/design/shots");
const base = arg("base", "http://localhost:4000");
const langs = arg("langs", "en,ko").split(",");
const themes = arg("themes", "dark,light").split(",");
const sizes = arg("sizes", "1440x900,390x844").split(",");
mkdirSync(out, { recursive: true });

const setState = (s) =>
  fetch(`${base}/__preview/state`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
for (const size of sizes) {
  const [w, h] = size.split("x").map(Number);
  for (const lang of langs) {
    for (const theme of themes) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: "reduce" });
      await ctx.addInitScript(([l, t]) => {
        localStorage.setItem("travelpass.lang", l);
        localStorage.setItem("travelpass.theme", t);
      }, [lang, theme]);
      const page = await ctx.newPage();
      const name = (n) => join(out, `${n}-${lang}-${theme}-${w}.png`);
      // Scroll to the top first: a sticky header would otherwise be drawn mid-page in full-page captures.
      const snap = async (n, fullPage) => {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(150);
        await page.screenshot({ path: name(n), fullPage });
      };
      await setState({ approval: "none", mode: "sandbox", failCheck: false });
      await page.goto(`${base}/?motion=off#/app`);
      await page.waitForSelector("text=Kowloon", { timeout: 15000 });
      await page.locator("li button", { hasText: "5c0de001" }).click();
      await page.waitForTimeout(700);
      await snap("1-control-room", true);
      await setState({ approval: "pre-sign" });
      await page.waitForSelector("[aria-labelledby], aside", { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await snap("2-approval", false);
      await setState({ approval: "none" });
      await page.goto(`${base}/?motion=off#/compliance`);
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: "Harbourline Securities (HK)" }).click();
      await page.waitForTimeout(500);
      await snap("3-compliance", true);
      await page.getByRole("button", { name: "Regulator" }).click();
      await page.locator("tr", { hasText: "Settled" }).first().getByRole("button").first().click();
      await page.waitForTimeout(900);
      await snap("4-regulator", true);
      await page.goto(`${base}/?motion=off#/proof`);
      await page.waitForTimeout(900);
      await snap("5-proof", true);
      await page.goto(`${base}/?motion=off#/about`);
      await page.waitForTimeout(600);
      await snap("6-about", true);
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`wrote screenshots to ${out}`);
