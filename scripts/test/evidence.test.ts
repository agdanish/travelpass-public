import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkManifest, ingestOwnerRun, MANIFEST_PATH, readManifest, secretFindings } from "../lib/evidence";
import type { EvidenceManifest } from "../lib/evidence-schema";

const ROOT = resolve(import.meta.dirname, "../..");
const committed = () => readManifest(ROOT) as EvidenceManifest;
// The manifest as it stood before the 2 Dec live runs were ingested: the ingest tests need its empty slots.
const beforeLive = () => readManifest(ROOT, "scripts/test/fixtures/manifest-before-live-runs.json") as EvidenceManifest;
const entry = (m: EvidenceManifest, key: string) => {
  const e = m.items.flatMap((i) => i.entries).find((x) => x.key === key);
  if (!e) throw new Error(`no entry ${key}`);
  return e;
};
const hex = (byte: string) => `0x${byte.repeat(32)}`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A copy of the files the manifest needs (deployments and every linked artifact), optionally with a mainnet deployment. */
function fixtureRoot(withMainnet: boolean | "real" = false): string {
  const dir = mkdtempSync(join(tmpdir(), "travelpass-evidence-"));
  dirs.push(dir);
  const files = new Set([
    "deployments/133.json",
    "deployments/history/133-0x5442bb241037057ea47b2d5f1512413857c1e53d.json",
    MANIFEST_PATH,
  ]);
  for (const e of committed().items.flatMap((i) => i.entries))
    for (const l of e.links) if (!/^https?:/.test(l.href)) files.add(l.href);
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    copyFileSync(join(ROOT, f), join(dir, f));
  }
  if (withMainnet === "real") copyFileSync(join(ROOT, "deployments/177.json"), join(dir, "deployments/177.json"));
  else if (withMainnet)
    writeFileSync(
      join(dir, "deployments/177.json"),
      JSON.stringify({
        chainId: 177,
        registry: "0x1111111111111111111111111111111111111111",
        ledger: "0x2222222222222222222222222222222222222222",
        mockUsdc: null,
        deployer: "0x3333333333333333333333333333333333333333",
        regulator: "0x4444444444444444444444444444444444444444",
        deployBlock: 1,
        gitCommit: "abcdef1",
        deployedAt: "2026-12-01T00:00:00.000Z",
        txs: { registry: hex("01"), ledger: hex("02"), mockUsdc: null },
      }),
    );
  return dir;
}

const ownerRun = (over: Record<string, unknown> = {}) => ({
  kind: "current-release-testnet",
  releaseCommit: "abcdef1",
  executedAt: "2026-12-02T10:00:00Z",
  flowId: "01a2aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee",
  hspStatus: "payment-safe",
  recordId: hex("cd"),
  transactions: [
    { label: "HSP settlement on Sepolia", kind: "settlement", hash: hex("a1"), chainId: 11155111 },
    { label: "Bilateral clearance on HSK testnet", kind: "clearance", hash: hex("a2"), chainId: 133 },
    {
      label: "Countersigned settlement on HSK testnet",
      kind: "countersigned-settlement",
      hash: hex("a3"),
      chainId: 133,
    },
  ],
  settlementAsset: {
    symbol: "USDC",
    address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    chainId: 11155111,
    amountRaw: "500051",
  },
  proof: { version: "v5", assurance: "full", checksPassed: 31, checksTotal: 31, sha256: "ab".repeat(32) },
  spendingAudit: { matched: 1, unexplained: 0 },
  status: "verified",
  ...over,
});

describe("evidence manifest validation", () => {
  it("accepts the committed manifest (happy path)", () => {
    const r = checkManifest(committed(), ROOT);
    expect(r.violations).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.manifest?.items.map((i) => i.id)).toHaveLength(18);
  });

  it("keeps historical and current-release evidence as separate entries", () => {
    const m = committed();
    const e07 = m.items.find((i) => i.id === "E07");
    expect(e07?.entries.map((e) => e.class)).toEqual(["historical-hsp", "historical-hsp", "current-release-hsp"]);
    expect(entry(m, "e07-current-release-run")).toMatchObject({ status: "verified", chainId: 133 });
    expect(entry(m, "e09-mainnet-run")).toMatchObject({
      status: "verified",
      chainId: 177,
      contractsSource: "deployments/177.json",
    });
  });

  it("rejects a contract address that matches no deployment", () => {
    const m = committed();
    entry(m, "e18-testnet-deployment").contracts[0] = {
      name: "TravelPassRegistry",
      address: "0x9999999999999999999999999999999999999999",
      chainId: 133,
    };
    const r = checkManifest(m, ROOT);
    expect(r.ok).toBe(false);
    expect(r.violations.join("\n")).toMatch(
      /e18-testnet-deployment: contracts\[0\] TravelPassRegistry 0x9999.*does not match/,
    );
  });

  it("rejects a historical run rewritten to newer contracts it could not have used", () => {
    const m = committed();
    const s1 = entry(m, "e11-s1-historical");
    s1.contracts = structuredClone(entry(m, "e11-r28-historical").contracts);
    s1.contractsSource = "deployments/133.json";
    const r = checkManifest(m, ROOT);
    expect(r.violations.join("\n")).toMatch(/e11-s1-historical: .*deployed 2026-11-28.*after the run \(2026-11-26\)/);
  });

  it("rejects a role mismatch: the ledger address presented as the registry", () => {
    const m = committed();
    const e = entry(m, "e18-testnet-deployment");
    e.contracts[0] = { ...e.contracts[0], address: e.contracts[1]?.address ?? "" } as (typeof e.contracts)[0];
    expect(checkManifest(m, ROOT).violations.join("\n")).toMatch(/TravelPassRegistry 0xD37f.*does not match/);
  });

  it("rejects HSK mainnet marked verified without deployments/177.json", () => {
    const m = beforeLive();
    Object.assign(entry(m, "e09-mainnet-run"), {
      status: "verified",
      releaseCommit: "abcdef1",
      executedAt: "2026-12-02",
      chainId: 177,
      transactions: [{ label: "Clearance", kind: "clearance", hash: hex("b1"), chainId: 177 }],
    });
    const r = checkManifest(m, fixtureRoot());
    expect(r.ok).toBe(false);
    expect(r.violations.join("\n")).toMatch(
      /e09-mainnet-run: an hsk-mainnet entry may be verified only once deployments\/177\.json exists/,
    );
  });

  it("rejects chain ids that contradict the class", () => {
    const m = committed();
    const e = entry(m, "e04-r28-historical");
    e.transactions = [{ ...(e.transactions[0] as (typeof e.transactions)[0]), chainId: 11155111 }];
    entry(m, "e07-r28-historical").chainId = 177;
    const v = checkManifest(m, ROOT).violations.join("\n");
    expect(v).toMatch(/e04-r28-historical: transactions\[0\].*clearance for class historical-hsp must be on chain 133/);
    expect(v).toMatch(/e07-r28-historical: class historical-hsp must carry chainId 133, not 177/);
  });

  it("rejects malformed transaction hashes and invented data in pending entries", () => {
    const m = committed();
    entry(m, "e07-r28-historical").transactions[0] = {
      label: "x",
      kind: "settlement",
      hash: "0x1234",
      chainId: 11155111,
    };
    expect(checkManifest(m, ROOT).violations.join("\n")).toMatch(/0x followed by 64 hex digits/);
    const m2 = committed();
    entry(m2, "e16-external").integritySha256 = "ab".repeat(32);
    expect(checkManifest(m2, ROOT).violations.join("\n")).toMatch(
      /pending entry must stay empty, but it has integritySha256/,
    );
  });

  it("rejects verified without transactions or artifacts, and partial assurance shown as verified", () => {
    const m = committed();
    Object.assign(entry(m, "e16-matrix"), { status: "verified", links: [] });
    entry(m, "e11-s1-historical").status = "verified";
    const v = checkManifest(m, ROOT).violations.join("\n");
    expect(v).toMatch(/e16-matrix: status verified needs transactions or artifact links/);
    expect(v).toMatch(/e11-s1-historical: proof assurance is partial/);
  });

  it("rejects private-key-shaped and token-shaped strings in any field", () => {
    const m = committed();
    entry(m, "e01-tests").limitations.push(`leaked ${"5f".repeat(32)}`);
    // Assembled at run time so the publication secret scan never sees a token-shaped literal in this file.
    entry(m, "e02-tests").environment = `uses ${["gh", "p_"].join("")}${"abcdefghij".repeat(3)}0123456789`;
    const v = checkManifest(m, ROOT).violations.join("\n");
    expect(v).toMatch(/limitations\[\d\]: contains a private-key-shaped 64-hex string/);
    expect(v).toMatch(/environment: contains a GitHub token/);
    expect(secretFindings({ transactions: [{ hash: hex("ab") }] })).toEqual([]);
  });
});

describe("AI scenario evidence", () => {
  it("derives E01 from the committed scenario files: genuine model runs and a deterministic run", () => {
    const m = committed();
    const gemini = entry(m, "e01-gemini-run");
    expect(gemini).toMatchObject({ class: "model-execution", status: "verified", releaseCommit: "009ccf2" });
    expect(gemini.modelRun).toMatchObject({ provider: "gemini", model: "gemini-3.5-flash-lite", runs: 2 });
    expect(gemini.modelRun?.scenarios.map((s) => [s.id, s.source, s.selectedOfferId, s.authorization])).toEqual([
      ["A", "llm", "busan:ev-battery-q4-2026-kr", "eligible for institutional clearance"],
      ["B", "llm", "kowloon:ev-battery-q4-2026", "eligible for institutional clearance"],
      ["C", "llm", null, "refused: MANDATE_EXCEEDED"],
    ]);
    expect(entry(m, "e01-deterministic")).toMatchObject({
      class: "automated-test",
      modelRun: { modelExecuted: false },
    });
    expect(entry(m, "e01-live-payment-model")).toMatchObject({ status: "verified", class: "current-release-hsp" });
  });

  it("rejects a scenario outcome, digest or label that the evidence file does not support", () => {
    const m = committed();
    const g = entry(m, "e01-gemini-run");
    const c = g.modelRun?.scenarios[2];
    if (c) c.authorization = "eligible for institutional clearance";
    g.integritySha256 = "ab".repeat(32);
    entry(m, "e01-deterministic").class = "model-execution";
    const v = checkManifest(m, ROOT).violations.join("\n");
    expect(v).toMatch(/e01-gemini-run: modelRun\.scenarios differ from the summary/);
    expect(v).toMatch(
      /e01-gemini-run: integritySha256 is not the SHA-256 of docs\/release\/AI_SCENARIOS_GEMINI_RUN\.json/,
    );
    expect(v).toMatch(/e01-deterministic: .*AI_SCENARIOS_DETERMINISTIC\.json is not a genuine model run/);
  });

  it("hashes AI evidence as Git stores it (LF), so a CRLF checkout verifies and a content change still fails", () => {
    const lf = fixtureRoot("real");
    const crlf = fixtureRoot("real");
    for (const e of committed().items.flatMap((i) => i.entries))
      if (e.modelRun) {
        const file = join(crlf, e.modelRun.source);
        const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
        writeFileSync(file, text.replace(/\n/g, "\r\n"));
        writeFileSync(join(lf, e.modelRun.source), text);
      }
    expect(checkManifest(committed(), lf).violations).toEqual([]);
    expect(checkManifest(committed(), crlf).violations).toEqual([]);
    const gemini = join(crlf, "docs/release/AI_SCENARIOS_GEMINI_RUN.json");
    writeFileSync(gemini, readFileSync(gemini, "utf8").replace("\r\n", " \r\n"));
    expect(checkManifest(committed(), crlf).violations.join("\n")).toMatch(
      /e01-gemini-run: integritySha256 is not the SHA-256 of docs\/release\/AI_SCENARIOS_GEMINI_RUN\.json/,
    );
  });

  it("rejects a model run presented as anything but model-execution", () => {
    const m = committed();
    entry(m, "e01-gemini-run").class = "synthetic-demo";
    expect(checkManifest(m, ROOT).violations.join("\n")).toMatch(/records a model execution; label it model-execution/);
  });
});

describe("evidence ingest", () => {
  it("refuses the committed example file (all-zero placeholders)", () => {
    const example = JSON.parse(readFileSync(join(ROOT, "docs/release/evidence/owner-run.example.json"), "utf8"));
    const r = ingestOwnerRun(beforeLive(), example, ROOT);
    expect(r.manifest).toBeNull();
    expect(r.violations.join("\n")).toMatch(/all-zero placeholder/);
  });

  it("fills only the pending current-release entries and keeps historical entries untouched", () => {
    const before = beforeLive();
    const r = ingestOwnerRun(before, ownerRun(), fixtureRoot());
    expect(r.violations).toEqual([]);
    expect(r.updated).toContain("E07/e07-current-release-run");
    expect(r.updated).not.toContain("E01/e01-live-payment-model");
    const after = r.manifest as EvidenceManifest;
    expect(entry(after, "e07-current-release-run")).toMatchObject({
      status: "verified",
      releaseCommit: "abcdef1",
      chainId: 133,
      contractsSource: "deployments/133.json",
      proofVersion: "v5",
      proof: { assurance: "full", checksPassed: 31, checksTotal: 31 },
    });
    expect(entry(after, "e07-r28-historical")).toEqual(entry(before, "e07-r28-historical"));
    expect(entry(after, "e01-live-payment-model").status).toBe("pending");
    expect(entry(after, "e09-mainnet-run").status).toBe("pending");
  });

  it("keeps the live S2, S3 and AI-payment slots pending, outside ingest, and off the receiving-veto item", () => {
    const before = beforeLive();
    const live = ["e04-live-s2-denylist-refusal", "e02-live-s3-cancellation", "e01-live-payment-model"];
    for (const key of live)
      expect(entry(before, key)).toMatchObject({ status: "pending", ingest: null, class: "current-release-hsp" });
    // S2 is the paying side's regulator deny-list, never the receiving-institution veto (E05 stays local tests only).
    const e05 = before.items.find((i) => i.id === "E05");
    expect(e05?.entries.map((e) => e.class)).toEqual(["automated-test"]);
    const r = ingestOwnerRun(before, ownerRun(), fixtureRoot());
    expect(r.violations).toEqual([]);
    for (const key of live) expect(entry(r.manifest as EvidenceManifest, key)).toEqual(entry(before, key));
  });

  it("drops pending-slot text on ingest, and the check refuses it next to real results", () => {
    const r = ingestOwnerRun(beforeLive(), ownerRun(), fixtureRoot());
    expect(r.violations).toEqual([]);
    expect(entry(r.manifest as EvidenceManifest, "e07-current-release-run").limitations.join("\n")).not.toMatch(
      /Not yet executed/,
    );
    const stale = structuredClone(r.manifest as EvidenceManifest);
    entry(stale, "e07-current-release-run").limitations.push("Not yet executed: nothing is claimed.");
    expect(checkManifest(stale, fixtureRoot()).violations.join("\n")).toMatch(/pending-slot text/);
  });

  it("refuses status verified with partial assurance; partial is ingested as partial", () => {
    const partial = { version: "v5", assurance: "partial", checksPassed: 31, checksTotal: 31, sha256: "ab".repeat(32) };
    const refused = ingestOwnerRun(beforeLive(), ownerRun({ proof: partial }), fixtureRoot());
    expect(refused.manifest).toBeNull();
    expect(refused.violations.join("\n")).toMatch(
      /assurance: is partial; status verified \(full verification\) needs assurance full/,
    );
    const ok = ingestOwnerRun(beforeLive(), ownerRun({ proof: partial, status: "partial" }), fixtureRoot());
    expect(ok.violations).toEqual([]);
    expect(entry(ok.manifest as EvidenceManifest, "e11-current-release-run").status).toBe("partial");
  });

  it("refuses contracts or chains that do not match the deployments", () => {
    const wrong = ingestOwnerRun(
      beforeLive(),
      ownerRun({
        contracts: [{ name: "ComplianceLedger", address: "0x5442BB241037057Ea47B2D5f1512413857C1e53d", chainId: 133 }],
      }),
      fixtureRoot(),
    );
    expect(wrong.violations.join("\n")).toMatch(/ComplianceLedger 0x5442.*does not match deployments\/133\.json/);
    const chain = ingestOwnerRun(
      beforeLive(),
      ownerRun({
        transactions: [
          { label: "Settlement", kind: "settlement", hash: hex("a1"), chainId: 11155111 },
          { label: "Clearance", kind: "clearance", hash: hex("a2"), chainId: 177 },
        ],
      }),
      fixtureRoot(),
    );
    expect(chain.manifest).toBeNull();
    expect(chain.violations.join("\n")).toMatch(/no clearance transaction on chain 133/);
  });

  it("refuses a mainnet run without deployments/177.json and fills E09 once it exists", () => {
    const run = ownerRun({
      kind: "mainnet",
      transactions: [
        { label: "HSP settlement on Sepolia", kind: "settlement", hash: hex("c1"), chainId: 11155111 },
        { label: "Clearance on HSK mainnet", kind: "clearance", hash: hex("c2"), chainId: 177 },
      ],
    });
    const none = ingestOwnerRun(beforeLive(), run, fixtureRoot());
    expect(none.manifest).toBeNull();
    expect(none.violations.join("\n")).toMatch(/deployments\/177\.json does not exist/);
    const ok = ingestOwnerRun(beforeLive(), run, fixtureRoot(true));
    expect(ok.violations).toEqual([]);
    expect(ok.updated).toEqual(["E09/e09-mainnet-run"]);
    expect(entry(ok.manifest as EvidenceManifest, "e09-mainnet-run")).toMatchObject({
      status: "verified",
      chainId: 177,
      contractsSource: "deployments/177.json",
    });
  });
});
