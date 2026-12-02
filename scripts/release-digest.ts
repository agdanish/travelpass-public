import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { arg } from "./lib";
import { treeDigest } from "./lib/tree-digest";

/**
 * Independent release check: `pnpm release:digest --dir <published checkout> [--manifest out.json]`.
 * Compare the printed digest with the one the owner's sanitized export printed for the same commit.
 */
const dir = arg("dir");
if (!dir) {
  console.error("usage: pnpm release:digest --dir <tree> [--manifest <file>]");
  process.exit(2);
}
const result = treeDigest(resolve(dir));
console.log(JSON.stringify({ treeDigest: result.digest, files: result.files }));
const manifest = arg("manifest");
if (manifest)
  writeFileSync(
    manifest,
    `${JSON.stringify({ treeDigest: result.digest, files: result.files, entries: result.entries }, null, 2)}\n`,
  );
