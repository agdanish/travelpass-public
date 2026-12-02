import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

/** Directories that are never part of a published tree (VCS metadata and installed dependencies). */
const SKIP = new Set([".git", "node_modules"]);

/**
 * Deterministic content digest of a directory tree: SHA-256 over the sorted lines `<posix path>\t<sha256(bytes)>\n`.
 * File modes, timestamps and ownership are ignored, so two independent exports of the same commit, or a fresh clone
 * of the published repository (with line-ending conversion disabled), produce the same digest.
 */
export function treeDigest(dir: string): { digest: string; files: number; entries: [string, string][] } {
  const entries: [string, string][] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile())
        entries.push([
          relative(dir, full).split(sep).join(posix.sep),
          createHash("sha256").update(readFileSync(full)).digest("hex"),
        ]);
    }
  };
  walk(dir);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const h = createHash("sha256");
  for (const [path, sha] of entries) h.update(`${path}\t${sha}\n`);
  return { digest: h.digest("hex"), files: entries.length, entries };
}
