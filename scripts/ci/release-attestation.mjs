// Sanitized, reproducible identity of the release CI validated (no environment, no secrets, no paths).
//   node scripts/ci/release-attestation.mjs > release-attestation.json

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const sha = git("rev-parse", "HEAD");
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== sha) throw new Error("checkout is not the pushed commit");
// Tracked files only: build and test outputs are untracked by design, but no tracked file may differ from the commit.
if (git("diff", "HEAD", "--name-only")) throw new Error("a tracked file differs from the validated commit");
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
// The OCI bootstrap and the publication export tool are private release tooling, absent from the sanitized public
// export: there the attestation records null and omits export-check instead of crashing. Both exist in the private repo.
const optionalSha256 = (path) => (existsSync(path) ? sha256(path) : null);
const exportChecked = existsSync("scripts/publication-export.ts");
console.log(
  JSON.stringify(
    {
      schema: "travelpass.release-attestation/1",
      commit: sha,
      tree: git("rev-parse", "HEAD^{tree}"),
      branch: process.env.GITHUB_REF_NAME ?? null,
      workflowRun: process.env.GITHUB_RUN_ID ?? null,
      lockfileSha256: sha256("pnpm-lock.yaml"),
      bootstrapSha256: optionalSha256("deploy/oci/bootstrap.sh"),
      reconcileSha256: sha256("deploy/oci/reconcile-check.mjs"),
      validated: [
        "lint",
        "typecheck",
        "contracts",
        "unit",
        "integration",
        "web-build",
        "e2e",
        ...(exportChecked ? ["export-check"] : []),
        "evidence-check",
        "controller-simulation",
      ],
    },
    null,
    2,
  ),
);
