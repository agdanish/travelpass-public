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
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  const body = readFileSync(file);
  // Byte ranges, as GitHub Pages serves them: a browser can only seek a video (the pointer-scrubbed scenes) with them.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const size = body.length;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, {
      "content-type": type,
      "accept-ranges": "bytes",
      "content-range": `bytes ${start}-${end}/${size}`,
      "content-length": end - start + 1,
    });
    return res.end(body.subarray(start, end + 1));
  }
  res.writeHead(200, { "content-type": type, "accept-ranges": "bytes", "content-length": body.length });
  res.end(body);
}).listen(port, "127.0.0.1", () => console.log(`demo site on http://127.0.0.1:${port}${PREFIX}`));
