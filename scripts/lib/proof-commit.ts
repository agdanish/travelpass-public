/** Git-level checks for publishing only the immutable staged blobs that were reviewed. */
export type Git = (...args: string[]) => string;

export function snapshotProofIndex(git: Git, paths: string[]): Map<string, string> {
  const snapshot = new Map<string, string>();
  for (const path of paths) {
    const entry = git("ls-files", "--stage", "--", path);
    const match = /^(\d{6}) ([0-9a-f]+) 0\t/.exec(entry);
    if (!match || !["100644", "100755"].includes(match[1])) {
      throw new Error(`refused: not a regular staged blob: ${path}`);
    }
    snapshot.set(path, `${match[1]} ${match[2]}`);
  }
  return snapshot;
}

/** Must run after hooks and before pushing. The returned commit ID, not HEAD, is pushed. */
export function verifyProofCommit(git: Git, parent: string, expected: Map<string, string>): string {
  const commit = git("rev-parse", "--verify", "HEAD");
  if (git("rev-list", "--parents", "-n", "1", commit) !== `${commit} ${parent}`)
    throw new Error("refused: commit parent changed; not pushed");
  const changed = git("diff", "--no-renames", "--name-only", "-z", parent, commit).split("\0").filter(Boolean);
  if (changed.length !== expected.size || changed.some((path) => !expected.has(path))) {
    throw new Error("refused: committed paths differ from reviewed paths; not pushed");
  }
  for (const [path, entry] of expected) {
    const treeEntry = git("ls-tree", commit, "--", path);
    const match = /^(\d{6}) blob ([0-9a-f]+)\t/.exec(treeEntry);
    if (!match || `${match[1]} ${match[2]}` !== entry) {
      throw new Error(`refused: committed blob differs from reviewed blob: ${path}; not pushed`);
    }
  }
  return commit;
}
