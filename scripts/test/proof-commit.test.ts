import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { snapshotProofIndex, verifyProofCommit } from "../lib/proof-commit";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function repository() {
  const dir = mkdtempSync(join(tmpdir(), "travelpass-proof-test-"));
  directories.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  write("proof.json", "original");
  git("add", "proof.json");
  git("commit", "-qm", "initial");
  const parent = git("rev-parse", "HEAD");
  write("proof.json", "reviewed");
  git("add", "proof.json");
  return { dir, git, write, parent, snapshot: snapshotProofIndex(git, ["proof.json"]) };
}

describe("proof publication commit validation", () => {
  it("commits the reviewed index, not a worktree mutation made after validation", () => {
    const { git, write, parent, snapshot } = repository();
    write("proof.json", "unreviewed worktree change");
    git("commit", "-qm", "publish");
    const verified = verifyProofCommit(git, parent, snapshot);
    expect(git("show", `${verified}:proof.json`)).toBe("reviewed");
  });

  it("refuses an index mutation after validation, before any push", () => {
    const { git, write, parent, snapshot } = repository();
    write("proof.json", "unreviewed index change");
    git("add", "proof.json");
    git("commit", "-qm", "publish");
    expect(() => verifyProofCommit(git, parent, snapshot)).toThrow(/committed blob differs/);
  });

  it("refuses an unrelated file added to the index after validation", () => {
    const { git, write, parent, snapshot } = repository();
    write("unrelated.txt", "not reviewed");
    git("add", "unrelated.txt");
    git("commit", "-qm", "publish");
    expect(() => verifyProofCommit(git, parent, snapshot)).toThrow(/committed paths differ/);
  });

  it("keeps a concurrent writer's real-index change out of the private-index commit", () => {
    const { dir, git, write, parent } = repository();
    const privateGit = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, GIT_INDEX_FILE: join(dir, "private-index") },
      }).trim();
    privateGit("read-tree", parent);
    privateGit("add", "proof.json");
    const snapshot = snapshotProofIndex(privateGit, ["proof.json"]);
    write("unrelated.txt", "concurrent change");
    git("add", "unrelated.txt");
    privateGit("commit", "-qm", "publish");
    verifyProofCommit(privateGit, parent, snapshot);
    expect(git("show", ":unrelated.txt")).toBe("concurrent change");
    expect(git("ls-tree", "HEAD", "--", "unrelated.txt")).toBe("");
  });
});
