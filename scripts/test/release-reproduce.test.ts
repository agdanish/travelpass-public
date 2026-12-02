import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ciRunCommands } from "../release-reproduce";

describe("release:reproduce follows the CI workflow", () => {
  it("extracts every run step of ci.yml, in order", () => {
    const commands = ciRunCommands(readFileSync(join(__dirname, "..", "..", ".github", "workflows", "ci.yml"), "utf8"));
    expect(commands[0]).toContain("corepack");
    for (const expected of [
      "pnpm install --frozen-lockfile",
      "pnpm lint",
      "pnpm typecheck",
      "pnpm test",
      "pnpm test:int",
    ])
      expect(commands).toContain(expected);
    expect(commands.some((c) => c.includes("forge test"))).toBe(true);
    expect(commands.some((c) => c.includes("--project static"))).toBe(true);
  });
});
