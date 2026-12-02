// Offers ONE CI-green release to the owner through the existing restricted bridge (branch ops/oci-requests).
// It can only append an `upgrade` request for the commit that CI just validated; the controller on the VM shows it to
// the owner as an approval request and applies nothing without the typed code. No command, path or credential can be
// carried: the request schema is exactly the controller's (id, action, sha, note).
//
//   node scripts/ci/post-oci-request.mjs <requests.json path>   (env: GITHUB_SHA, GITHUB_RUN_ID, SUBJECT)
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const MAX_KEPT = 10;

/** Pure: the next requests.json text, or null when this release is already offered. */
export function nextRequests(existingText, { sha, runId, subject }) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) throw new Error("release identity is not a 40-hex commit");
  let existing = [];
  try {
    const raw = JSON.parse(existingText || "[]");
    existing = Array.isArray(raw) ? raw : Array.isArray(raw?.requests) ? raw.requests : [];
  } catch {
    existing = [];
  }
  const id = `gh-${sha.slice(0, 12)}`;
  if (existing.some((r) => r?.id === id)) return null;
  const clean = String(subject ?? "")
    .replace(/[^\w .,:;()/+'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  const note = `CI-green release ${sha.slice(0, 12)} (workflow run ${String(runId ?? "")
    .replace(/\D/g, "")
    .slice(0, 12)}): ${clean}`.slice(0, 300);
  return `${JSON.stringify([...existing, { id, action: "upgrade", sha, note }].slice(-MAX_KEPT))}\n`;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const file = process.argv[2];
  if (!file) throw new Error("usage: post-oci-request.mjs <requests.json>");
  const next = nextRequests(existsSync(file) ? readFileSync(file, "utf8") : "[]", {
    sha: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID,
    subject: process.env.SUBJECT,
  });
  if (next === null) console.log("already offered; nothing to do");
  else {
    writeFileSync(file, next);
    console.log(`offered ${process.env.GITHUB_SHA?.slice(0, 12)} to the owner via ops/oci-requests`);
  }
}
