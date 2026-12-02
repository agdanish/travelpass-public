import { readFileSync, writeFileSync } from "node:fs";
import { fromRoot } from "@travelpass/config";
import { ivms101MarkdownTable } from "./lib/ivms101-map";

/** pnpm ivms101:map [--write]: prints (or writes into docs/release/IVMS101_FIELD_MAP.md) the generated field table. */
const START = "<!-- generated:ivms101-fields:start -->";
const END = "<!-- generated:ivms101-fields:end -->";
const table = ivms101MarkdownTable();
if (process.argv.includes("--write")) {
  const file = fromRoot("docs", "release", "IVMS101_FIELD_MAP.md");
  const text = readFileSync(file, "utf8");
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error("generated markers missing");
  writeFileSync(file, `${text.slice(0, a + START.length)}\n${table}\n${text.slice(b)}`);
} else console.log(table);
