import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it("executes the documented fictional profile example without claiming legal applicability", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "node_modules/tsx/dist/cli.mjs",
    "scripts/regulatory-profile.ts",
    "docs/release/examples/regulatory-profile.json",
  ]);
  const result = JSON.parse(stdout);
  expect(result.enforcement).toBe(false);
  expect(result.legal.relevance).toBe("unknown");
  expect(result.prototype).toMatchObject({ category: "prototype-policy", enabled: true });
});
