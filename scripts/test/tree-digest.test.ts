import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { treeDigest } from "../lib/tree-digest";

const tree = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "tp-digest-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
};

describe("release tree digest", () => {
  it("is independent of creation order and ignores .git and node_modules", () => {
    const a = tree({ "b.txt": "2", "a/x.ts": "1" });
    const b = tree({ "a/x.ts": "1", "b.txt": "2", "node_modules/p/i.js": "x", ".git/HEAD": "ref" });
    expect(treeDigest(a).digest).toBe(treeDigest(b).digest);
    expect(treeDigest(b).files).toBe(2);
  });
  it("changes with any content byte, rename or added file", () => {
    const base = treeDigest(tree({ "a.txt": "hello" })).digest;
    expect(treeDigest(tree({ "a.txt": "hellO" })).digest).not.toBe(base);
    expect(treeDigest(tree({ "b.txt": "hello" })).digest).not.toBe(base);
    expect(treeDigest(tree({ "a.txt": "hello", "c.txt": "" })).digest).not.toBe(base);
  });
});
