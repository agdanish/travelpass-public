import { readFileSync } from "node:fs";
import { regulatoryProfile } from "@travelpass/core";

const path = process.argv[2];
if (!path || process.argv.length !== 3)
  throw new Error("Usage: pnpm exec tsx scripts/regulatory-profile.ts <profile.json>");
const profile: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
console.log(JSON.stringify(regulatoryProfile(profile as Parameters<typeof regulatoryProfile>[0]), null, 2));
