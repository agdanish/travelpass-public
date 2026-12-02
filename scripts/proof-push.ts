/** Owner-operated publication of specifically reviewed proof files; no rebase or implicit directory staging. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fromRoot, secretValues } from "@travelpass/config";
import { info, ok } from "./lib";
import { snapshotProofIndex, verifyProofCommit } from "./lib/proof-commit";
import { assertCleanIndex, assertPublishable } from "./lib/proof-publication";

const git = (...args: string[]) => execFileSync("git", args, { cwd: fromRoot(), encoding: "utf8" }).trim();
const args = process.argv.slice(2);
if (args.shift() !== "--reviewed" || args.length === 0 || args.some((arg) => arg.startsWith("-"))) {
  throw new Error(
    "usage: pnpm proof:push --reviewed <explicit reviewed file> [file ...]; inspect identity and authorization data first",
  );
}
if (new Set(args).size !== args.length) throw new Error("duplicate paths are not allowed");
const staged = () => git("diff", "--no-renames", "--cached", "--name-only", "-z").split("\0").filter(Boolean);
assertCleanIndex(staged());
const indexPath = resolve(fromRoot(), git("rev-parse", "--git-path", "index"));
const indexDigest = () => createHash("sha256").update(readFileSync(indexPath)).digest("hex");
const initialIndexDigest = indexDigest();
const assertRealIndexUnchanged = () => {
  if (indexDigest() !== initialIndexDigest) throw new Error("refused: original index changed concurrently; not pushed");
};
// Missing environment file is a hard stop: scanning an empty list is not secret protection.
const secrets = secretValues(readFileSync(fromRoot(".env.local"), "utf8"));
for (const path of args) {
  if (!lstatSync(fromRoot(path)).isFile()) throw new Error(`refused: not a regular file: ${path}`);
  const resolved = realpathSync(fromRoot(path));
  const inside = relative(realpathSync(fromRoot()), resolved);
  if (!inside || inside.startsWith("..") || isAbsolute(inside))
    throw new Error(`refused: resolved path outside repository: ${path}`);
  assertPublishable(path, readFileSync(fromRoot(path), "utf8"), secrets);
}
// A private index avoids staging, overwriting, or committing another process's work.
const privateDir = mkdtempSync(join(tmpdir(), "travelpass-proof-index-"));
const privateGit = (...gitArgs: string[]) =>
  execFileSync("git", gitArgs, {
    cwd: fromRoot(),
    encoding: "utf8",
    env: { ...process.env, GIT_INDEX_FILE: join(privateDir, "index") },
  }).trim();
try {
  const parent = git("rev-parse", "--verify", "HEAD");
  privateGit("read-tree", parent);
  privateGit("add", "--", ...args);
  const actual = privateGit("diff", "--no-renames", "--cached", "--name-only", "-z").split("\0").filter(Boolean);
  if (actual.some((file) => !args.includes(file))) throw new Error("refused: unexpected staged path; not pushed");
  if (!actual.length) {
    info("nothing new to publish");
  } else {
    // Git object IDs bind the validation to immutable bytes, not the mutable index or worktree.
    const snapshot = snapshotProofIndex(privateGit, actual);
    for (const [path, entry] of snapshot)
      assertPublishable(path, privateGit("cat-file", "blob", entry.split(" ")[1]), secrets);
    assertRealIndexUnchanged();
    privateGit(
      "-c",
      "user.name=TravelPass server",
      "-c",
      "user.email=server@travelpass.invalid",
      "commit",
      "-q",
      "-m",
      `proof: reviewed artifacts from ${hostname()} at ${new Date().toISOString()}`,
    );
    // Hooks and concurrent writers may change the index: never push unless the resulting
    // commit contains exactly the reviewed blobs and no other changes.
    const verifiedCommit = verifyProofCommit(privateGit, parent, snapshot);
    assertRealIndexUnchanged();
    info("The original index was preserved; inspect git status after publication before reconciling it.");
    git("push", "-q", "origin", `${verifiedCommit}:refs/heads/main`);
    ok(`published ${actual.length} reviewed file(s) in commit ${verifiedCommit.slice(0, 12)}`);
    for (const file of actual) info(file);
  }
} finally {
  rmSync(privateDir, { recursive: true, force: true });
}
