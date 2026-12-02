import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { nextRequests } from "../ci/post-oci-request.mjs";
import { parseRequests } from "../lib/deploy/sync";

const SHA = "a".repeat(40);
const parse = (t: string | null) =>
  JSON.parse(t ?? "null") as { id: string; action: string; sha: string; note: string }[];

describe("CI to OCI bridge: only a CI-green upgrade offer, in the controller's own request schema", () => {
  it("appends exactly one upgrade request for the validated commit, keeping the earlier requests", () => {
    const prior = JSON.stringify([{ id: "upgrade-old", action: "upgrade", sha: "b".repeat(40) }]);
    const out = parse(nextRequests(prior, { sha: SHA, runId: "123", subject: "Fix the thing" }));
    expect(out.map((r) => r.id)).toEqual(["upgrade-old", `gh-${"a".repeat(12)}`]);
    expect(out[1]).toMatchObject({ action: "upgrade", sha: SHA });
    expect(Object.keys(out[1] ?? {}).sort()).toEqual(["action", "id", "note", "sha"]);
  });
  it("is idempotent: the same commit is offered once", () => {
    const once = nextRequests("[]", { sha: SHA, runId: "1", subject: "x" });
    expect(nextRequests(once, { sha: SHA, runId: "2", subject: "x" })).toBeNull();
  });
  it("refuses anything that is not a 40-hex commit and carries no command or markup through the note", () => {
    expect(() => nextRequests("[]", { sha: "main", runId: "1", subject: "x" })).toThrow();
    const out = parse(nextRequests("[]", { sha: SHA, runId: "1", subject: "$(rm -rf ~) `id` <script>\nsecond line" }));
    expect(out[0]?.note).not.toMatch(/[$`<>]/);
    expect(out[0]?.note.length).toBeLessThanOrEqual(300);
  });
  it("tolerates a missing or corrupt requests file and keeps at most ten", () => {
    expect(parse(nextRequests("not json", { sha: SHA, runId: "1", subject: "x" }))).toHaveLength(1);
    const many = JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ id: `r-${i}-xx`, action: "diagnose" })));
    expect(parse(nextRequests(many, { sha: SHA, runId: "1", subject: "x" }))).toHaveLength(10);
  });

  it("the controller's own parser accepts the workflow's request, and a processed id is never offered again", () => {
    const out = nextRequests("[]", { sha: SHA, runId: "99", subject: "Fix the thing" }) as string;
    const accepted = parseRequests(out, []);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({ action: "upgrade", sha: SHA, id: `gh-${"a".repeat(12)}` });
    expect(parseRequests(out, [`gh-${"a".repeat(12)}`])).toEqual([]); // processed on the VM: stale/duplicate, ignored
  });
  it("a request that does not match the controller's schema is dropped by the controller (no command channel)", () => {
    const hostile = JSON.stringify([{ id: "gh-x-xxxx", action: "exec", cmd: "rm -rf ~", sha: SHA }]);
    expect(parseRequests(hostile, [])).toEqual([]);
  });
});
