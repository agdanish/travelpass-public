import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { containsSecret, fromRoot, secretValues } from "@travelpass/config";

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: fromRoot(), encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
const files = git("ls-files", "-z").split("\0").filter(Boolean);
const sourceEnv = fromRoot(".env.local");
const secrets = existsSync(sourceEnv) ? secretValues(readFileSync(sourceEnv, "utf8")) : [];
const findings: { file: string; reason: string }[] = [];
for (const file of files) {
  if (/(^|\/)\.env($|\.(?!example$))|\.(pem|key)$/.test(file))
    findings.push({ file, reason: "Tracked credential-shaped file" });
  const bytes = readFileSync(fromRoot(file));
  if (bytes.includes(0)) continue;
  const content = bytes.toString("utf8");
  if (secrets.length && containsSecret(content, secrets))
    findings.push({ file, reason: "Matches a configured secret value (value withheld)" });
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content) && !file.endsWith("release-scan.ts"))
    findings.push({ file, reason: "Private key material marker" });
}
let history: "passed" | "unavailable" | "failed" = "unavailable";
if (secrets.length) {
  const patches = git("log", "--all", "-p", "--format=", "--no-ext-diff");
  history = containsSecret(patches, secrets) ? "failed" : "passed";
}
console.log(
  JSON.stringify(
    {
      trackedFiles: files.length,
      configuredSecretValues: secrets.length,
      findings,
      configuredSecretHistoryScan: history,
      limitations:
        "This scan cannot certify absence of unknown credentials or validate all historical HSP authorization lifetimes. Publishing repository visibility remains an owner decision after review.",
    },
    null,
    2,
  ),
);
if (findings.length || history === "failed") process.exitCode = 1;
