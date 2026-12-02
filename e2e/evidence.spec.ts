import { readdirSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { explorerTx } from "../apps/web/src/explorer";
import { AU } from "../apps/web/src/pages/audit/copy";
import { PR } from "../apps/web/src/pages/proof/copy";
import { VF } from "../apps/web/src/pages/verify/copy";
import { loadProof, type ProofSnapshot, routeOf } from "./support/app";

/**
 * Evidence (polish plan, item 7): what the site says about the recorded runs must agree with the proof snapshot, and the
 * snapshot is read, never typed in. Static build only (the GitHub Pages site, with the committed apps/web/public/proof.json).
 *  - /verify: a real flow id and a real transaction hash from the snapshot both end in "Verified"; a stranger does not;
 *  - the counters on every page that shows them, the copy buttons, the HSP identifiers and the audit exports equal the snapshot;
 *  - every source on the Regulation Map is cited, every citation names a source;
 *  - docs/PROOF.md (written by `pnpm proof:export` with the snapshot) and README.md make no claim /proof does not back.
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

let proof: ProofSnapshot;
const final = () => proof.payments.filter((p) => p.txHash && /^payment-(safe|finalized)$/.test(p.status ?? ""));

test.beforeAll(async ({ request }, info) => {
  if (info.project.name === "static") proof = await loadProof(request);
});
// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructuring pattern as the first argument
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "static", "the evidence is the static build's recorded snapshot");
});

/** Opens a page and waits until it, and not the one before it, is on screen. */
const open = async (page: Page, hash: string) => {
  await page.goto(`/?motion=off${hash}`);
  await expect
    .poll(() => page.evaluate(() => document.querySelector("main")?.getAttribute("data-route")), { timeout: 15_000 })
    .toBe(routeOf(hash));
  await expect(page.locator("main h1").first()).toBeVisible();
};
/** The verdict of a lookup: the head of the result card (the pill above the form repeats it, so it is scoped). */
const verdictOf = (page: Page, key: keyof typeof VF.en.verdict) =>
  page.locator("#result").getByText(VF.en.verdict[key][0] as string, { exact: true });

test("a real flow id and a real transaction hash from the snapshot both end in Verified", async ({ page }) => {
  expect(final().length, "the snapshot has settled payments to verify").toBeGreaterThan(0);
  for (const p of final()) {
    for (const query of [p.flowId, p.txHash as string]) {
      await open(page, `#/verify/${query}`);
      await expect(verdictOf(page, "verified"), `${query} is verified`).toBeVisible();
      await expect(page.getByText(VF.en.live, { exact: true }), "a live run is not labelled simulated").toBeVisible();
      await expect(page.getByText(VF.en.simulated, { exact: true })).toHaveCount(0);
      // The transaction is there to check by hand, on the explorer of its own chain.
      const url = explorerTx(p.chainId, p.txHash);
      await expect(page.locator(`a[href="${url}"]`).first(), `${query} links to ${url}`).toBeVisible();
    }
  }
});

test("typing a flow id into the form gives the same answer", async ({ page }) => {
  const p = final()[0];
  if (!p) throw new Error("no settled payment in the snapshot");
  await open(page, "#/verify");
  await page.locator("#vf-q").fill(p.flowId);
  await page.locator("#vf-q").press("Enter");
  await expect(verdictOf(page, "verified")).toBeVisible();
});

test("a hash the snapshot does not hold is not found, and a malformed one is invalid", async ({ page }) => {
  const stranger = `0x${"ab".repeat(32)}`;
  expect(proof.payments.some((p) => p.txHash?.toLowerCase() === stranger)).toBe(false);
  await open(page, `#/verify/${stranger}`);
  await expect(verdictOf(page, "notfound")).toBeVisible();
  await expect(verdictOf(page, "verified")).toHaveCount(0);
  await open(page, "#/verify/not-a-hash!");
  await expect(verdictOf(page, "invalid")).toBeVisible();
});

/** Every page that prints the counters prints the snapshot's numbers. */
test("the counters on every page that shows them are the snapshot's", async ({ page }) => {
  const labels: Record<string, Record<string, string>> = {
    "#/proof": PR.en.counterLabels,
    "#/about": PR.en.counterLabels,
    "#/compliance": PR.en.counterLabels,
    "#/app": PR.en.counterLabels,
    "#/audit": AU.en.counters,
  };
  for (const [hash, names] of Object.entries(labels)) {
    await open(page, hash);
    // The data arrives after the page: wait for the first counter's tile, then read them all.
    const first = Object.values(names)[0] as string;
    await expect(page.locator(".tp-kpi", { hasText: first }).first(), `${hash} shows counters`).toBeVisible();
    const tiles = await page.locator(".tp-kpi").evaluateAll((els) =>
      els.map((e) => ({
        value: (e.children[0]?.textContent ?? "").trim(),
        label: (e.children[1]?.textContent ?? "").trim(),
      })),
    );
    let checked = 0;
    for (const [key, label] of Object.entries(names)) {
      const tile = tiles.find((t) => t.label === label);
      if (!tile) continue;
      checked++;
      expect(tile.value, `${hash}: ${label} (${key})`).toBe(String(proof.counters[key]));
    }
    expect(checked, `${hash} shows at least the five ledger counters`).toBeGreaterThanOrEqual(5);
  }
});

test("the mode on the pages is the snapshot's own", async ({ page }) => {
  for (const hash of ["#/proof", "#/about"]) {
    await open(page, hash);
    await expect(page.getByText(proof.mode, { exact: true }).first(), `${hash} says ${proof.mode}`).toBeVisible();
  }
  // The chip follows it: a live run is "Live Testnet Evidence" on /proof, never "Sandbox".
  await open(page, "#/proof");
  const chip = page.getByRole("banner").getByRole("button", { name: /simulated payment rail|Live Testnet Evidence/ });
  await expect(chip).toHaveText(proof.mode.startsWith("live") ? "Live Testnet Evidence" : "Sandbox");
});

test("every payment's flow id, transaction and HSP identifiers are on /proof, with working copy buttons", async ({
  page,
}) => {
  await open(page, "#/proof");
  const panels = page.locator("#payments ul > li");
  await expect(panels).toHaveCount(proof.payments.length);
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  for (const [i, p] of proof.payments.entries()) {
    const panel = panels.nth(i);
    const wanted = [p.flowId, p.txHash, p.paymentRequestId, p.hspFlowId];
    const copyButtons = panel.getByRole("button", { name: /^Copy / });
    await expect(copyButtons, `payment ${i + 1} has a copy button for each value`).toHaveCount(wanted.length);
    for (const [k, value] of wanted.entries()) {
      expect(value, `payment ${i + 1} has value ${k} in the snapshot`).toBeTruthy();
      // The full value is on the page (as the title of the shortened text) ...
      await expect(panel.locator(`[title="${value}"]`).first()).toBeVisible();
      // ... and the button copies exactly it.
      await copyButtons.nth(k).click();
      await expect.poll(clip, { message: `payment ${i + 1}, value ${k}` }).toBe(value);
    }
  }
  // The contracts: both addresses, whole, copied from their buttons.
  const contracts = [proof.contracts.registry.address, proof.contracts.ledger.address];
  for (const address of contracts) {
    const row = page.locator(`[title="${address}"]`).first();
    await row.scrollIntoViewIfNeeded();
    await row.locator("xpath=following-sibling::button[starts-with(@aria-label,'Copy')]").click();
    await expect.poll(clip, { message: address }).toBe(address);
  }
});

test("the audit exports hold exactly the snapshot's payments", async ({ page }) => {
  await open(page, "#/audit");
  const json = page.waitForEvent("download");
  await page.getByRole("button", { name: AU.en.exportJson }).first().click();
  const doc = JSON.parse(readFileSync(await (await json).path(), "utf8")) as {
    source: string;
    count: number;
    events: { flowId: string; scenario: string; proof?: { txHash?: string; url?: string } }[];
  };
  expect(doc.source).toBe("recorded");
  expect(doc.count, "one event per payment").toBe(proof.payments.length);
  expect(doc.events.map((e) => e.flowId).sort()).toEqual(proof.payments.map((p) => p.flowId).sort());
  for (const p of proof.payments) {
    const e = doc.events.find((x) => x.flowId === p.flowId);
    expect(e?.scenario).toBe(p.scenario);
    expect(e?.proof?.txHash, `JSON: tx of ${p.flowId}`).toBe(p.txHash);
    expect(e?.proof?.url, `JSON: explorer link of ${p.flowId}`).toBe(explorerTx(p.chainId, p.txHash));
  }

  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: AU.en.exportCsv }).first().click();
  const lines = readFileSync(await (await csv).path(), "utf8")
    .trim()
    .split(/\r?\n/);
  expect(lines[0]).toContain("flowId");
  expect(lines[0]).toContain("txHash");
  expect(lines.length - 1, "CSV: one row per payment").toBe(proof.payments.length);
  for (const p of proof.payments) {
    const row = lines.find((l) => l.includes(p.flowId));
    expect(row, `CSV: row of ${p.flowId}`).toBeTruthy();
    expect(row).toContain(p.txHash as string);
    expect(row).toContain(explorerTx(p.chainId, p.txHash) as string);
  }
});

test("every source on the Regulation Map is cited, and every citation names a source", async ({ page }) => {
  await open(page, "#/regulation");
  const sources = await page.locator('#sources li[id^="src-"]').evaluateAll((els) => els.map((e) => e.id));
  expect(sources.length, "the map lists its sources").toBeGreaterThan(2);
  const cited = await page
    .locator('main a[href*="#src-"]')
    .evaluateAll((els) => els.map((a) => (a.getAttribute("href") ?? "").split("#src-")[1] ?? ""));
  expect([...new Set(cited)].map((id) => `src-${id}`).sort(), "cited = listed").toEqual([...sources].sort());
  // Each source is an external link that opens safely.
  const links = await page
    .locator('#sources li[id^="src-"] a')
    .evaluateAll((els) => els.map((a) => ({ href: a.getAttribute("href"), rel: a.getAttribute("rel") })));
  for (const l of links) {
    expect(l.href).toMatch(/^https:\/\//);
    expect(l.rel).toBe("noopener noreferrer");
  }
});

test("docs/PROOF.md says what the snapshot says", () => {
  const md = readFileSync("docs/PROOF.md", "utf8");
  const counters = Object.fromEntries(
    [
      ...md
        .split("## Counters")[1]!
        .split("##")[0]!
        .matchAll(/^- (\w+): (\d+)/gm),
    ].map((m) => [m[1], Number(m[2])]),
  );
  expect(counters, "the counters").toEqual(proof.counters);
  for (const c of [proof.contracts.registry, proof.contracts.ledger]) {
    expect(md, `the contract ${c.address}`).toContain(c.address);
    expect(md, `its explorer link`).toContain(c.url as string);
  }
  expect(md).toContain(`Chain ${proof.contracts.chainId}`);
  expect(md).toContain(`deploy block ${proof.contracts.deployBlock}`);
  expect(md).toContain(`mode: **${proof.mode}**`);
  const flows = [...md.matchAll(/^### (\S+) · flow (\S+)/gm)].map((m) => `${m[1]} ${m[2]}`);
  expect(flows, "the payments, in order").toEqual(proof.payments.map((p) => `${p.scenario} ${p.flowId}`));
  for (const p of proof.payments)
    expect(md, `the transaction of ${p.flowId}`).toContain(`Transaction hash: ${p.txHash}`);
});

test("the README claims no evidence that /proof does not back", () => {
  const readme = readFileSync("README.md", "utf8");
  // Every deployment file the README points at exists, and the ones that exist are the contracts /proof shows.
  const files = [...new Set([...readme.matchAll(/deployments\/(\d+)\.json/g)].map((m) => m[1] as string))];
  expect(files.length, "the README points at its deployment evidence").toBeGreaterThan(0);
  for (const id of files) {
    let dep: { chainId: number; registry: string; ledger: string };
    try {
      dep = JSON.parse(readFileSync(`deployments/${id}.json`, "utf8"));
    } catch {
      throw new Error(`README.md points at deployments/${id}.json, which does not exist: evidence that is not there`);
    }
    expect(dep.chainId, `deployments/${id}.json is chain ${id}`).toBe(Number(id));
    if (dep.chainId === proof.contracts.chainId) {
      // /proof records historical payments. Their contracts are either the current deployment or an archived one
      // in deployments/history/ (which the README must cite); the addresses must match one of them exactly.
      const archived = readme.includes("deployments/history/")
        ? readdirSync("deployments/history")
            .filter((f) => f.startsWith(`${id}-`) && f.endsWith(".json"))
            .map(
              (f) =>
                JSON.parse(readFileSync(`deployments/history/${f}`, "utf8")) as { registry: string; ledger: string },
            )
        : [];
      const match = [dep, ...archived].find(
        (d) =>
          d.registry.toLowerCase() === proof.contracts.registry.address.toLowerCase() &&
          d.ledger.toLowerCase() === proof.contracts.ledger.address.toLowerCase(),
      );
      expect(match, "/proof contracts are the current or a README-cited archived deployment").toBeTruthy();
    }
  }
  expect(files, "/proof shows the contracts on this chain").toContain(String(proof.contracts.chainId));
  // The README names no mainnet block explorer as evidence while nothing is deployed there.
  if (!files.includes("177")) expect(readme).not.toMatch(/Blockscout\s*\|/);
  // "HSP ids on /proof" is a Track 2 evidence row: the payments carry them, and the test above shows them on the page.
  expect(readme).toContain("HSP ids on `/proof`");
  expect(proof.payments.every((p) => p.paymentRequestId && p.hspFlowId)).toBe(true);
  // "settlement tx links": every payment has a transaction on a pinned explorer.
  expect(readme).toContain("settlement tx links");
  expect(proof.payments.every((p) => explorerTx(p.chainId, p.txHash))).toBe(true);
});
