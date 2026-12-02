// Screenshots of the motion pages served by the design-preview fixture server (docs/design/preview/server.mjs).
//   node docs/design/preview/motion-shots.mjs --pages app,proof [--out docs/design/shots/motion] [--base http://localhost:4000]
//        [--sizes 1440x900,390x844] [--langs en,ko] [--themes dark] [--motion on|off] [--query particles=256] [--sceneAt 0.5]
// Per page, language, size and theme it writes two WebP images: the template scene (top of the page) and the start of the
// Continuation. Motion is ON by default so the video, canvas and WebGL scenes are alive; the page is scrolled through once so the
// scroll reveals have run. --query adds URL parameters (the Trust cloud takes particles=128|256|512, handy on a software renderer).
// The data is a fixture (fictional entities, "unavailable" payment evidence): never use these as proof.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const ROUTES = {
  app: "/app",
  proof: "/proof",
  receipt: "/flows/flow_s1_5c0de001",
  verify: "/verify",
  how: "/how-it-works",
  agent: "/agents/kowloon",
  notfound: "/nowhere",
};
const pages = arg("pages", "app").split(",");
const out = arg("out", "docs/design/shots/motion");
const base = arg("base", "http://localhost:4000");
const sizes = arg("sizes", "1440x900,390x844").split(",");
const langs = arg("langs", "en,ko").split(",");
const themes = arg("themes", "dark").split(",");
const motion = arg("motion", "on");
// A tall scrubbed scene (Institutions) is shot at this fraction of its track instead of at the top.
const sceneAt = Number(arg("sceneAt", "0"));
const query = [motion === "off" ? "motion=off" : "", arg("query", "")].filter(Boolean).join("&");
mkdirSync(out, { recursive: true });

const toWebp = (png, webp) => {
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", png, "-c:v", "libwebp", "-quality", "78", "-compression_level", "6", webp]);
  rmSync(png);
};

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
for (const size of sizes) {
  const [w, h] = size.split("x").map(Number);
  for (const lang of langs) {
    for (const theme of themes) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        colorScheme: theme,
        reducedMotion: motion === "on" ? "no-preference" : "reduce",
      });
      await ctx.addInitScript(([l, t]) => {
        localStorage.setItem("travelpass.lang", l);
        localStorage.setItem("travelpass.theme", t);
      }, [lang, theme]);
      const page = await ctx.newPage();
      for (const p of pages) {
        const route = ROUTES[p] ?? `/${p}`;
        await page.goto(`${base}/${query ? `?${query}` : ""}#${route}`);
        await page.waitForTimeout(motion === "on" ? (p === "verify" ? 9500 : 4500) : 1200);
        if (sceneAt > 0) {
          await page.evaluate((f) => {
            const host = document.querySelector(".tp-scene");
            const range = host.offsetHeight - innerHeight;
            window.scrollTo(0, host.getBoundingClientRect().top + window.scrollY + f * range);
          }, sceneAt);
          await page.waitForTimeout(3200);
        }
        const name = (part) => join(out, `${p}-${part}-${lang}-${theme}-${w}`);
        await page.screenshot({ path: `${name("scene")}.png` });
        toWebp(`${name("scene")}.png`, `${name("scene")}.webp`);
        // Scroll through the page once so every reveal has run, then rest on the start of the Continuation.
        const total = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y < total; y += Math.round(h * 0.7)) {
          await page.evaluate((v) => window.scrollTo(0, v), y);
          await page.waitForTimeout(160);
        }
        const top = await page.evaluate(() => {
          const el = document.querySelector(".tp-cont");
          return el ? Math.round(el.getBoundingClientRect().top + window.scrollY + 96) : 0;
        });
        await page.evaluate((v) => window.scrollTo(0, v), top);
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${name("continuation")}.png` });
        toWebp(`${name("continuation")}.png`, `${name("continuation")}.webp`);
        console.log(`${p} ${lang} ${theme} ${w}: ok`);
      }
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`wrote WebP screenshots to ${out}`);
