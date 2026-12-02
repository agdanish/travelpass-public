import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { EXPLORERS } from "../apps/web/src/explorer";

/**
 * The reviewer path (/judge) on any build, static first: the value sentence, the recorded live evidence with explorer links
 * and a pending mainnet slot, the evidence register whose items and entries are the manifest's (read here from
 * docs/release/evidence/manifest.json, never typed in), comparison rows that are the JSON report's rows, and the tamper demo
 * flipping the synthetic bundle from PASS to FAIL with the failing check ids.
 */
type Arm = { outcome: string };
type Row = { scenario: string; baseline: Arm; baselineCareful: Arm; travelpass: Arm };
const REPORT = JSON.parse(readFileSync("docs/release/BASELINE_COMPARISON.json", "utf8")) as {
  experiment: string;
  rows: Row[];
  capabilityClassification: { uniquelyDemonstratedByTravelPass: { capability: string }[] };
};
const refused = (a: Arm) => a.outcome.startsWith("refused");

type Entry = { key: string; class: string; status: string; transactions: { hash: string; chainId: number }[] };
type Item = { id: string; group: string; title: string; entries: Entry[] };
const MANIFEST = JSON.parse(readFileSync("docs/release/evidence/manifest.json", "utf8")) as { items: Item[] };
const ENTRIES = MANIFEST.items.flatMap((i) => i.entries);
const entryOf = (key: string) => {
  const e = ENTRIES.find((x) => x.key === key);
  if (!e) throw new Error(`manifest entry ${key} is missing`);
  return e;
};

const open = async (page: Page) => {
  await page.goto("/?motion=off#/judge");
  await expect(page.locator('main[data-route="/judge"] h1')).toHaveText("Verify TravelPass in Three Minutes");
};

test("the reviewer path states the value and labels every evidence class", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("value-sentence")).toHaveText(
    "An AI agent can pay another agent through HashKey HSP only after both institutions, the payer's and the payee's, approve that exact payment. HSP settles test USDC on Ethereum Sepolia; HSK Chain mainnet records the clearance, the countersigned settlement and any refusal.",
  );
  const legend = page.getByTestId("evidence-legend");
  for (const label of [
    "Synthetic demo",
    "Recorded live evidence (HSP QA + HSK testnet)",
    "HSK mainnet",
    "Local mock experiment",
  ])
    await expect(legend).toContainText(label);
  // The legend follows the manifest's E09 entry, recorded on 2 Dec 2026.
  await expect(legend).not.toContainText("HSK mainnet: pending");
  await expect(page.locator('[data-evidence="live"]')).toHaveText("Recorded live evidence (HSP QA + HSK testnet)");
  await expect(page.locator('[data-evidence="synthetic"]')).toHaveText("Synthetic demo");
  await expect(page.locator("[data-mainnet-status]")).toHaveText("Verified");
  // No payment initiation or admin control on this page.
  await expect(
    page.locator("main").getByRole("button", { name: /\b(pay|approve|freeze|admin|run|submit|sign)\b/i }),
  ).toHaveCount(0);
});

test("the live evidence links to the pinned explorers", async ({ page }) => {
  await open(page);
  const live = page.locator("#live");
  for (const url of [
    "https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563",
    "https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b",
    "https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde",
    "https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069",
  ]) {
    const link = live.locator(`a[href="${url}"]`);
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
});

test("the comparison rows are the rows of BASELINE_COMPARISON.json", async ({ page }) => {
  await open(page);
  const table = page.getByTestId("comparison-table");
  await expect(table.locator("tbody tr")).toHaveCount(REPORT.rows.length);
  await expect(page.locator("[data-experiment]")).toHaveAttribute("data-experiment", REPORT.experiment);
  const rendered = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => ({
      scenario: tr.getAttribute("data-scenario"),
      category: tr.getAttribute("data-category"),
      baseline: tr.querySelector('[data-arm="baseline"]')?.getAttribute("data-outcome"),
      baselineCareful: tr.querySelector('[data-arm="baselineCareful"]')?.getAttribute("data-outcome"),
      travelpass: tr.querySelector('[data-arm="travelpass"]')?.getAttribute("data-outcome"),
    })),
  );
  expect(rendered.map(({ category: _c, ...r }) => r)).toEqual(
    REPORT.rows.map((r) => ({
      scenario: r.scenario,
      baseline: r.baseline.outcome,
      baselineCareful: r.baselineCareful.outcome,
      travelpass: r.travelpass.outcome,
    })),
  );
  // "Only TravelPass refuses" is computed from the outcomes, and the summary count matches it.
  const only = REPORT.rows.filter((r) => refused(r.travelpass) && !refused(r.baseline) && !refused(r.baselineCareful));
  expect(only.length).toBeGreaterThan(0);
  expect(rendered.filter((r) => r.category === "only").map((r) => r.scenario)).toEqual(only.map((r) => r.scenario));
  await expect(page.locator("#comparison")).toContainText(
    `In ${only.length} of ${REPORT.rows.length} scenarios only TravelPass refused`,
  );
  const unique = page.getByTestId("cap-unique").locator("li");
  await expect(unique).toHaveCount(REPORT.capabilityClassification.uniquelyDemonstratedByTravelPass.length);
  await expect(unique.first()).toContainText(
    REPORT.capabilityClassification.uniquelyDemonstratedByTravelPass[0]?.capability ?? "",
  );
});

test("the tamper demo turns the synthetic bundle from PASS to FAIL with the failing check ids", async ({ page }) => {
  await open(page);
  const original = page.getByTestId("verdict-original");
  await expect(original).toHaveAttribute("data-verdict", "PASS");
  await expect(original).toHaveAttribute("data-assurance", "partial");
  const tampered = page.getByTestId("verdict-tampered");
  const expected: Record<string, string[]> = {
    payee: ["exact-payment-consent", "transaction-binding"],
    amount: ["exact-payment-consent"],
    consent: ["exact-payment-consent"],
  };
  for (const [kind, ids] of Object.entries(expected)) {
    await page.locator(`button[data-tamper="${kind}"]`).click();
    await expect(tampered).toHaveAttribute("data-verdict", "FAIL");
    await expect(tampered).toHaveAttribute("data-assurance", "failed");
    const failing = page.getByTestId("verdict-tampered-failing");
    for (const id of ids) await expect(failing).toContainText(id);
    // The integrity hash is recomputed by default, so only signatures and bindings catch the change.
    await expect(failing).not.toContainText("integrity");
  }
  // Without the reseal, the integrity hash catches the change as well.
  await page.getByRole("switch").click();
  await expect(page.getByTestId("verdict-tampered-failing")).toContainText("integrity");
  // The original copy is untouched, and Reset clears the tampered verdict.
  await expect(original).toHaveAttribute("data-verdict", "PASS");
  await page.getByRole("button", { name: "Reset to Original" }).click();
  await expect(tampered).toHaveCount(0);
});

test("the evidence register renders every manifest item and entry, grouped by the product sentence", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByTestId("product-sentence")).toHaveText(
    "AI proposes. Institutions authorize. Wallets sign. HSP settles. TravelPass proves.",
  );
  const register = page.getByTestId("evidence-register");
  const groups = ["propose", "authorize", "sign", "settle", "prove"];
  await expect(register.locator("[data-group]")).toHaveCount(groups.length);
  await expect(register.locator("[data-item]")).toHaveCount(MANIFEST.items.length);
  expect(MANIFEST.items.map((i) => i.id)).toEqual(
    Array.from({ length: 18 }, (_, k) => `E${String(k + 1).padStart(2, "0")}`),
  );
  for (const item of MANIFEST.items) {
    const card = register.locator(`[data-group="${item.group}"] [data-item="${item.id}"]`);
    await expect(card).toHaveCount(1);
    await expect(card.locator("h4")).toHaveText(`${item.id} · ${item.title}`);
  }
  const rendered = await register.locator("[data-entry]").evaluateAll((els) =>
    els.map((el) => ({
      key: el.getAttribute("data-entry"),
      class: el.getAttribute("data-class"),
      status: el.getAttribute("data-status"),
    })),
  );
  expect(rendered).toEqual(ENTRIES.map((e) => ({ key: e.key, class: e.class, status: e.status })));
});

test("the historical run is labelled historical, partial stays partial, and mainnet shows its recorded run", async ({
  page,
}) => {
  await open(page);
  const historical = page.locator('[data-entry="e07-r28-historical"]');
  await expect(historical.locator("[data-class-badge]")).toHaveText("Historical HSP run");
  await expect(historical).toContainText("commit b4c0071");
  // Every recorded transaction links to the pinned explorer of its own chain.
  for (const t of entryOf("e07-r28-historical").transactions) {
    const link = historical.locator(`a[href="${EXPLORERS[t.chainId]}/tx/${t.hash}"]`);
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  // The S1 bundle verifies with partial assurance and is shown as partial, never verified.
  const s1 = page.locator('[data-entry="e11-s1-historical"]');
  await expect(s1).toHaveAttribute("data-status", entryOf("e11-s1-historical").status);
  await expect(s1.locator("[data-status-badge]")).toHaveText("Partial");
  await expect(s1.locator("[data-assurance]")).toHaveAttribute("data-assurance", "partial");
  // The current-release run of 2 Dec 2026 is recorded and links its public transactions.
  const current = page.locator('[data-entry="e07-current-release-run"]');
  await expect(current).toHaveAttribute("data-status", entryOf("e07-current-release-run").status);
  await expect(current.locator("[data-status-badge]")).toHaveText("Verified");
  // Mainnet: the card and the register follow the manifest's E09 entry, recorded against deployments/177.json.
  const mainnet = entryOf("e09-mainnet-run");
  expect(mainnet.status).toBe("verified");
  await expect(page.locator("[data-mainnet-status]")).toHaveAttribute("data-mainnet-status", mainnet.status);
  await expect(page.locator("[data-mainnet-status]")).toHaveText("Verified");
  await expect(page.locator('[data-evidence="mainnet"]')).toHaveText("HSK mainnet");
  const e09 = page.locator('[data-entry="e09-mainnet-run"]');
  await expect(e09.locator("[data-class-badge]")).toHaveText("HSK mainnet");
  await expect(e09.locator("[data-status-badge]")).toHaveText("Verified");
  await expect(page.locator(`main a[href^="${EXPLORERS[177]}"]`).first()).toBeVisible();
});

test("the evidence register has Korean labels", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("travelpass.lang", "ko"));
  await page.goto("/?motion=off#/judge");
  await expect(page.getByTestId("product-sentence")).toHaveText(
    "AI가 제안하고, 기관이 승인하고, 지갑이 서명하고, HSP가 정산하고, TravelPass가 증명합니다.",
  );
  await expect(page.locator('[data-group="propose"] h3')).toHaveText("AI가 제안합니다.");
  await expect(page.locator('[data-entry="e07-r28-historical"] [data-class-badge]')).toHaveText("과거 HSP 실행");
  await expect(page.locator('[data-entry="e09-mainnet-run"] [data-status-badge]')).toHaveText("검증됨");
  await expect(page.locator('[data-item="E01"] h4')).toHaveText("E01 · AI 보조 조달");
  await expect(page.locator('[data-entry="e01-gemini-run"] [data-genuine-run]')).toContainText(
    "실제 모델 실행: Gemini gemini-3.5-flash-lite, 2026년 11월 30일",
  );
});

test("E01 shows the genuine model runs: model priority, selected offer and authorization per scenario", async ({
  page,
}) => {
  await open(page);
  const gemini = page.locator('[data-entry="e01-gemini-run"]');
  await expect(gemini).toHaveAttribute("data-class", "model-execution");
  await expect(gemini.locator("[data-class-badge]")).toHaveText("Genuine model run");
  await expect(gemini.locator("[data-genuine-run]")).toContainText(
    "Genuine model run: Gemini gemini-3.5-flash-lite, 30 Nov 2026",
  );
  // The outcomes are the evidence file's own summary (read here from the committed run, never typed in).
  const run = JSON.parse(readFileSync("docs/release/AI_SCENARIOS_GEMINI_RUN.json", "utf8")) as {
    runs: { summary: { id: string; priority: string; selectedOfferId: string | null; authorization: string }[] }[];
  };
  const summary = run.runs[0]?.summary ?? [];
  expect(summary.map((s) => s.authorization)).toEqual([
    "eligible for institutional clearance",
    "eligible for institutional clearance",
    "refused: MANDATE_EXCEEDED",
  ]);
  for (const s of summary) {
    const row = gemini.locator(`[data-scenario="${s.id}"]`);
    await expect(row).toHaveAttribute("data-authorization", s.authorization);
    await expect(row).toContainText(s.priority);
    if (s.selectedOfferId) await expect(row).toContainText(s.selectedOfferId);
  }
  // The deterministic run is not labelled a model run; the live AI-driven payment of 2 Dec 2026 is recorded.
  const det = page.locator('[data-entry="e01-deterministic"]');
  await expect(det).toHaveAttribute("data-class", "automated-test");
  await expect(det.locator("[data-genuine-run]")).toHaveCount(0);
  await expect(page.locator('[data-entry="e01-live-payment-model"]')).toHaveAttribute("data-status", "verified");
});

test("the opening states the product sentence and the recorded mainnet facts beside the tearable payment", async ({
  page,
}) => {
  await page.goto("/?motion=off#/judge");
  await expect(page.getByTestId("hero-sentence").locator("li")).toHaveText([
    "AI proposes",
    "Institutions authorize",
    "Wallets sign",
    "HSP settles",
    "TravelPass proves",
  ]);
  // Motion off: the static torn illustration, decorative, with its text alternative.
  const hero = page.getByTestId("tear-hero");
  await expect(hero).toHaveAttribute("data-renderer", "still");
  await expect(hero.locator("canvas")).toHaveCount(1);
  // The facts are the manifest's E09 entry, not typed into the page.
  const e09 = entryOf("e09-mainnet-run");
  const facts = page.getByTestId("hero-facts");
  await expect(facts).toContainText(String(e09.settlementAsset?.amountRaw));
  await expect(facts).toContainText(`${e09.proof?.checksPassed}/${e09.proof?.checksTotal}`);
  // The network split is stated beside the facts: HSP settles on Sepolia, HSK mainnet records.
  await expect(facts).toContainText("settled by HSP QA on Ethereum Sepolia");
  await expect(facts).toContainText("Also on HSK Mainnet");
  // "See the Mainnet Proof" lands on the mainnet card, not on the 28 Nov testnet rehearsal.
  await expect(page.getByRole("link", { name: "See the Mainnet Proof" })).toHaveAttribute("href", "#/judge#mainnet");
  await expect(page.locator("#mainnet")).toHaveText("HSK Mainnet Evidence");
  const clearance = e09.transactions.find((t) => t.kind === "clearance");
  await expect(facts.locator(`a[href="${EXPLORERS[177]}/tx/${clearance?.hash}"]`)).toHaveCount(1);
});

test("the four decisions are keyboard tabs whose evidence comes from the manifest", async ({ page }) => {
  await page.goto("/?motion=off#/judge");
  const tabs = page.getByRole("tablist", { name: "TravelPass decisions" }).getByRole("tab");
  await expect(tabs).toHaveCount(4);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await tabs.nth(1).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(2)).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("A Separate Signer Signs Only What Was Approved");
  await page.keyboard.press("End");
  await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
  const settle = entryOf("e09-mainnet-run").transactions.find((t) => t.kind === "countersigned-settlement");
  await expect(
    page.getByTestId("story-evidence").locator(`a[href="${EXPLORERS[177]}/tx/${settle?.hash}"]`),
  ).toHaveCount(1);
  await page.keyboard.press("Home");
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
});
