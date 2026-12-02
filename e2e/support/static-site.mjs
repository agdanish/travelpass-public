// Serves the static (GitHub Pages) build for the UI specs: node e2e/support/static-site.mjs [port=4010]
// It builds apps/web/dist-site first (unless SKIP_BUILD=1). The recorded proof snapshot is the committed one
// (apps/web/public/proof.json, copied by the build): the specs read their counters, flow ids and hashes from it and never
// hard-code them. PROOF_SOURCE=<url> swaps in another snapshot (for example the design fixture's, which is not evidence of
// anything) for the specs that want a different one.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = resolve(root, "apps", "web", "dist-site");
const port = Number(process.argv[2] ?? process.env.STATIC_PORT ?? 4010);

if (!process.env.SKIP_BUILD) {
  const r = spawnSync(
    "pnpm",
    ["--filter", "@travelpass/web", "exec", "vite", "build", "--outDir", "dist-site", "--base", "./"],
    { cwd: root, env: { ...process.env, VITE_STATIC: "1" }, stdio: "inherit", shell: true },
  );
  if (r.status !== 0) process.exit(r.status ?? 1);
}
if (process.env.PROOF_SOURCE) {
  try {
    const res = await fetch(process.env.PROOF_SOURCE);
    if (res.ok) writeFileSync(join(dir, "proof.json"), await res.text());
  } catch {
    /* that source is not up: keep the committed proof.json */
  }
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".glb": "model/gltf-binary",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  let f = normalize(join(dir, p));
  if (!f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) f = join(dir, "index.html");
  const data = readFileSync(f);
  const range = req.headers.range;
  if (range && f.endsWith(".mp4")) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    const start = Number(m?.[1] ?? 0);
    const end = m?.[2] ? Number(m[2]) : data.length - 1;
    res.writeHead(206, {
      "content-type": "video/mp4",
      "content-range": `bytes ${start}-${end}/${data.length}`,
      "accept-ranges": "bytes",
      "content-length": end - start + 1,
    });
    return res.end(data.subarray(start, end + 1));
  }
  res.writeHead(200, {
    "content-type": mime[extname(f)] ?? "application/octet-stream",
    "content-length": data.length,
    "accept-ranges": "bytes",
  });
  res.end(data);
}).listen(port, () => console.log(`static ${dir} on http://localhost:${port}`));
