// Serves the browser demo build (the GitHub Pages bundle, VITE_DEMO=1) under /travelpass-public/, the same sub-path
// GitHub Pages uses, for e2e/demo.spec.ts: node e2e/support/demo-site.mjs [port=4020]. Builds apps/web/dist-demo first
// unless SKIP_BUILD=1.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = resolve(root, "apps", "web", "dist-demo");
const port = Number(process.argv[2] ?? process.env.DEMO_PORT ?? 4020);
const PREFIX = "/travelpass-public/";

if (!process.env.SKIP_BUILD) {
  const r = spawnSync("pnpm", ["--filter", "@travelpass/web", "build:demo"], {
    cwd: root,
    stdio: "inherit",
    shell: true,
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ico": "image/x-icon",
};
createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname === "/") {
    res.writeHead(302, { location: PREFIX });
    return res.end();
  }
  if (!url.pathname.startsWith(PREFIX)) {
    res.writeHead(404);
    return res.end("not found");
  }
  let file = normalize(join(dir, decodeURIComponent(url.pathname.slice(PREFIX.length))));
  if (!file.startsWith(dir)) {
    res.writeHead(403);
    return res.end();
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    // Like GitHub Pages: a missing file is a 404, never the app shell (the app routes by hash).
    res.writeHead(404);
    return res.end("not found");
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(port, "127.0.0.1", () => console.log(`demo site on http://127.0.0.1:${port}${PREFIX}`));
