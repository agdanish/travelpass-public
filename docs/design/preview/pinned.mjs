// Smoke check of the names and texts that e2e/ui.spec.ts and pitch/video/demo.spec.ts pin, run against the design-preview
// fixture server (docs/design/preview/server.mjs). It is NOT the e2e suite: no scenario is executed, the data is a fixture.
// It exists to catch a restyle that renames a button, duplicates a pinned string (Playwright strict mode) or breaks a role.
//   node docs/design/preview/pinned.mjs [--base http://localhost:4000]
import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const i = process.argv.indexOf("--base");
const base = i > 0 ? process.argv[i + 1] : "http://localhost:4000";
const setState = (s) =>
  fetch(`${base}/__preview/state`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });

const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push([name, "ok"]);
  } catch (e) {
    results.push([name, `FAIL: ${String(e.message).split("\n")[0]}`]);
  }
};

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const page = await ctx.newPage();
const T = { timeout: 8000 };
await setState({ approval: "none", mode: "sandbox", failCheck: false });

// ── Control Room (e2e test 1, video) ──
await page.goto(`${base}/?motion=off#/app`);
await check("sandbox label: chip named by the full sentence, and the same sentence once in the footer", async () => {
  await expect(page.getByRole("button", { name: "Sandbox - simulated payment rail" })).toBeVisible(T);
  await expect(page.getByText("Sandbox - simulated payment rail")).toBeVisible(T);
});
for (const id of ["S1", "S2", "S3", "S5", "S5b"])
  await check(`button "Run ${id}"`, async () => {
    await expect(page.getByRole("button", { name: `Run ${id}`, exact: true })).toBeVisible(T);
  });
await check("nav links by exact name inside navigation (video helper)", async () => {
  for (const n of ["Control Room", "How It Works", "Proof", "Compliance"])
    await expect(page.getByRole("navigation").getByRole("link", { name: n, exact: true })).toHaveCount(1);
});
await check("STRUCTURING flow rows are buttons (first and last)", async () => {
  await expect(page.getByRole("button", { name: /STRUCTURING/ }).first()).toBeVisible(T);
  await expect(page.getByRole("button", { name: /STRUCTURING/ }).last()).toBeVisible(T);
});
await check("timeline renders server titles unchanged", async () => {
  await page.locator("li button", { hasText: "5c0de001" }).click();
  for (const txt of ["Travel Rule + signed mandate sent (encrypted)", "Pre-cleared on HSK Chain (co-signed attestation)", "delivered the dataset"])
    await expect(page.getByText(txt).first()).toBeVisible(T);
  await expect(page.getByText(/verified by TravelPass on-chain/).first()).toBeVisible(T);
});
await check("S2 refusal text", async () => {
  await page.locator("li button", { hasText: "5c0de002" }).click();
  await expect(page.getByText("Refused - Beneficiary wallet is on the regulator's deny list").first()).toBeVisible(T);
});
for (const kind of ["Before Signing", "Before Submitting"])
  await check(`drawer "${kind}" exact text once + one Approve button`, async () => {
    await setState({ approval: kind === "Before Signing" ? "pre-sign" : "pre-submit" });
    await expect(page.getByText(kind, { exact: true })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(kind, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Approve" })).toBeEnabled();
    await expect(page.getByRole("dialog")).toHaveCount(1);
  });
await check("Approve disabled while a check is red", async () => {
  await setState({ approval: "pre-sign", failCheck: true });
  await page.waitForTimeout(1500);
  await expect(page.getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(page.getByText("Approve stays disabled while any check is red.")).toBeVisible();
});
await setState({ approval: "none", failCheck: false });

// ── Compliance (e2e test 2) ──
await page.goto(`${base}/?motion=off#/compliance`);
await check("institution switcher is a button named exactly", async () => {
  await page.getByRole("button", { name: "Harbourline Securities (HK)" }).click();
  await expect(page.getByRole("button", { name: "Harbourline Securities (HK)" })).toHaveAttribute("aria-pressed", "true");
});
await check("Kowloon row: one li, Freeze / Unfreeze exact", async () => {
  const row = page.locator("li", { hasText: "Kowloon Data Labs agent" });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "Freeze", exact: true }).click();
  await expect(page.getByText(/Frozen on (HSK|Local anvil) - tx/)).toBeVisible(T);
  await expect(row.getByRole("button", { name: "Unfreeze", exact: true })).toBeEnabled(T);
  await row.getByRole("button", { name: "Unfreeze", exact: true }).click();
  await expect(page.getByText(/Active on (HSK|Local anvil) - tx/)).toBeVisible(T);
});
await check("Regulator: Settled row has Open; ALL CHECKS PASS", async () => {
  await page.getByRole("button", { name: "Regulator" }).click();
  await page.locator("tr", { hasText: "Settled" }).first().getByRole("button", { name: "Open" }).click();
  await expect(page.getByText("ALL CHECKS PASS")).toBeVisible(T);
});
await check("Compliance scene: one h1, four pill links, watchlist panels, human gate", async () => {
  await page.goto(`${base}/?motion=off#/compliance`);
  await expect(page.getByRole("heading", { level: 1, name: "Compliance Console" })).toBeAttached(T);
  for (const n of ["Go to Console", "See the Watchlist", "Freeze an Agent", "Open a Record"])
    await expect(page.getByRole("link", { name: n, exact: true })).toBeVisible(T);
  for (const n of ["Deny List", "Frozen", "Alerts"])
    await expect(page.getByRole("heading", { name: n, exact: true })).toBeVisible(T);
  await expect(page.getByRole("heading", { name: "No AI Decisions" })).toBeVisible(T);
});
await check("Compliance: the Open a record pill opens the Regulator tab; ?tab= deep link does too", async () => {
  await page.getByRole("link", { name: "Open a Record" }).click();
  await expect(page.getByRole("button", { name: "Regulator" })).toHaveAttribute("aria-pressed", "true", T);
  await page.goto(`${base}/?motion=off#/compliance?tab=HARBOUR-HK#console`);
  await expect(page.getByRole("button", { name: "Harbourline Securities (HK)" })).toHaveAttribute("aria-pressed", "true", T);
});

// ── Approvals (motion page): the queue, the kind filter and the human gate ──
await check("Approvals: one h1, the waiting count, kind pills filter the queue", async () => {
  await setState({ approval: "queue" });
  await page.goto(`${base}/?motion=off#/approvals`);
  await expect(page.getByRole("heading", { level: 1, name: "A Human Decides" })).toBeAttached(T);
  await expect(page.getByText("3 requests are waiting for a human")).toBeVisible(T);
  await expect(page.locator(".ixq-card")).toHaveCount(3, T);
  const pill = page.getByRole("button", { name: /Before Signing/ });
  await pill.click();
  await expect(pill).toHaveAttribute("aria-pressed", "true", T);
  await expect(page.locator(".ixq-card")).toHaveCount(1, T);
  await pill.click();
  await expect(page.locator(".ixq-card")).toHaveCount(3, T);
});
await check("Approvals: Approve stays disabled while a check is red; an answer moves into the history", async () => {
  await expect(page.locator(".ixq-card", { hasText: "Step-up" }).getByRole("button", { name: "Approve" })).toBeDisabled();
  await page.locator(".ixq-card", { hasText: "Before Signing" }).getByRole("button", { name: "Approve" }).click();
  await expect(page.locator(".ixq-card")).toHaveCount(2, { timeout: 8000 });
  await expect(page.locator(".ixh-row").first()).toContainText("by human (web UI)");
});
await check("Approvals: an empty queue says so and links to the Control Room", async () => {
  await setState({ approval: "none" });
  await expect(page.getByText("Nothing is waiting for a human.")).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole("link", { name: "Open the Control Room" })).toHaveAttribute("href", "#/app");
});

// ── Agent registry (motion page): the roster, the scene's search and one agent's record ──
await check("Agents: one h1, four tiles, the search narrows the roster", async () => {
  await page.goto(`${base}/?motion=off#/agents`);
  await expect(page.getByRole("heading", { level: 1, name: /^Agent Registry:/ })).toBeAttached(T);
  await expect(page.locator(".agl-tile")).toHaveCount(4, T);
  await page.getByRole("searchbox", { name: "Search agents" }).fill("kowloon");
  await expect(page.locator(".agl-tile")).toHaveCount(1, T);
});
await check("Agents: a tile opens the agent's record with its fetched Agent Card", async () => {
  await page.locator(".agl-tile a.agl-stretch").click();
  await expect(page.getByRole("heading", { level: 2, name: /Kowloon Data Labs agent/ })).toBeVisible(T);
  await expect(page.getByRole("heading", { name: "Agent Card" })).toBeVisible(T);
  await expect(page.locator(".agd-skill").first()).toBeVisible(T);
  await expect(page.getByRole("link", { name: "All Agents" })).toBeVisible(T);
});

// ── Trust and limits (motion page): static text only; the still stands in for the cloud when motion is off ──
await check("Trust: one h1, the still image, five chips, 7 limits; a chip jumps to its section", async () => {
  await page.goto(`${base}/?motion=off#/trust`);
  await expect(page.getByRole("heading", { level: 1, name: "Trust and Limits" })).toBeAttached(T);
  await expect(page.locator(".tc-still")).toBeAttached(T);
  await expect(page.locator(".tc-canvas")).toHaveCount(0);
  await expect(page.locator(".tc-chip")).toHaveCount(5, T);
  await expect(page.locator("#limits ol li")).toHaveCount(7, T);
  await page.getByRole("link", { name: "Threats", exact: true }).click();
  await expect(page.locator("#threats")).toBeInViewport(T);
});

// ── FAQ (motion page): static text; one answer open at a time, the rest by topic below ──
await check("FAQ: one h1, four questions in the scene (the first open), nine more by topic, a link to Proof", async () => {
  await page.goto(`${base}/?motion=off#/faq`);
  await expect(page.getByRole("heading", { level: 1, name: "Questions, Answered" })).toBeVisible(T);
  const scene = page.locator(".hf-card .hf-btn");
  await expect(scene).toHaveCount(4, T);
  await expect(scene.nth(0)).toHaveAttribute("aria-expanded", "true");
  await scene.nth(1).click();
  await expect(scene.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("It is an independent project")).toBeVisible(T);
  await expect(page.getByText("TravelPass is a Know-Your-Agent Travel Rule for agent payments.")).toBeHidden(T);
  await expect(page.locator(".hf-cont .hf-btn")).toHaveCount(9, T);
  await expect(page.getByRole("link", { name: "Read the Proof" })).toHaveAttribute("href", "#/proof");
  await expect(page.locator("#more").getByRole("link", { name: /^Developers/ })).toHaveAttribute("href", "#/developers");
});

// ── 404 (motion page): the address that did not match, three pages that exist, the other messages below ──
await check("404: one h1, the address shown, three cards (Control Room, Proof) and the 403, error and offline messages", async () => {
  await page.goto(`${base}/?motion=off#/nowhere/page`);
  await expect(page.getByRole("heading", { level: 1, name: "Page Not Found" })).toBeVisible(T);
  await expect(page.locator(".nf-path code")).toHaveText("/nowhere/page");
  await expect(page.locator(".nf-card")).toHaveCount(3, T);
  await expect(page.locator(".nf-card").nth(1)).toHaveAttribute("href", "#/app");
  await expect(page.locator(".nf-card").nth(2)).toHaveAttribute("href", "#/proof");
  await expect(page.locator("#more section.tp-card")).toHaveCount(3, T);
});

// ── Statuses and use cases (motion page): static text; the chips open the legend rows ──
await check("Use cases: one h1, four status chips, a legend of seven statuses, four fictional stories", async () => {
  await page.goto(`${base}/?motion=off#/use-cases`);
  await expect(page.getByRole("heading", { level: 1, name: "Seven statuses, four stories." })).toBeVisible(T);
  await expect(page.locator(".gl-chip")).toHaveCount(4, T);
  await expect(page.locator("#status-cleared, #status-refused, #status-pending, #status-frozen, #status-verified, #status-simulated, #status-real")).toHaveCount(7, T);
  await expect(page.locator("#stories li section.tp-card")).toHaveCount(4, T);
  await page.getByRole("link", { name: "Frozen", exact: true }).click();
  await expect(page.locator("#status-frozen")).toBeInViewport(T);
});

// ── Developers (motion page): the equaliser is a canvas, the cards and the code blocks are real controls ──
await check("Developers: one h1, a lit equaliser, six sections, ten code blocks, a working quickstart copy and message chips", async () => {
  await page.goto(`${base}/?motion=off#/developers`);
  await expect(page.getByRole("heading", { level: 1, name: "Build Agents That Can Be Checked Before They Pay" })).toBeVisible(T);
  await expect(page.locator(".dv-eq canvas")).toBeVisible(T);
  await expect(page.locator(".tp-cont-in section[id]")).toHaveCount(6, T);
  await expect(page.locator("figure.tp-code")).toHaveCount(10, T);
  await page.getByRole("button", { name: "confirm", exact: true }).click();
  await expect(page.locator(".dv-bubble")).toContainText("confirm:", T);
  await page.getByRole("link", { name: "MCP Tools", exact: true }).first().click();
  await expect(page.locator("#mcp")).toBeInViewport(T);
});

// ── Regulation map (motion page): static text with numbered sources; the cards open their sections ──
await check("Regulation: one h1, two jurisdiction cards (Korea approved, not yet enforced), five numbered sources, a working card link", async () => {
  await page.goto(`${base}/?motion=off#/regulation`);
  await expect(page.getByRole("heading", { level: 1, name: "Two rulebooks, one payment." })).toBeVisible(T);
  await expect(page.locator(".rg-card")).toHaveCount(2, T);
  await expect(page.locator(".rg-card").first()).toContainText("Approved, not yet enforced", T);
  await expect(page.locator("#sources ol > li")).toHaveCount(5, T);
  await page.getByRole("link", { name: "Hong Kong Rules", exact: true }).click();
  await expect(page.locator("#hong-kong")).toBeInViewport(T);
});

// ── Audit log (motion page): the belt is decoration; the log below it is the real record and the export matches it ──
await check("Audit log: one h1, an aria-hidden belt with a real pause button, 16 log rows, a scenario filter and an export that matches it", async () => {
  await page.goto(`${base}/?motion=off#/audit`);
  await expect(page.getByRole("heading", { level: 1, name: "Readable by people. Exportable by machines." })).toBeVisible(T);
  await expect(page.locator(".ad-belt")).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByRole("button", { name: "Pause the Belt" })).toBeVisible(T);
  await expect(page.locator("#events tbody tr")).toHaveCount(16, T);
  await page.getByLabel("Scenario").selectOption("S2");
  const shown = await page.locator("#events tbody tr").count();
  if (shown < 1 || shown >= 16) throw new Error(`the S2 filter left ${shown} rows`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON" }).first().click();
  const file = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  if (file.count !== shown || file.events.length !== shown) throw new Error(`export has ${file.events.length} events, the table ${shown}`);
});

// ── Institutions (motion page): three panels over a scrubbed clip; the directory below is the real, searchable list ──
await check("Institutions: one h1, three panels (two institutions and the regulator), a searchable list, a working link to a card", async () => {
  await page.goto(`${base}/?motion=off#/institutions`);
  await expect(page.getByRole("heading", { level: 1, name: "Institutions" })).toHaveCount(1, T);
  await expect(page.locator(".ci-panel h2")).toHaveText(["Hangang Custody", "Harbourline Securities", "Demo Supervisory Authority"], T);
  await expect(page.locator("#list tbody tr")).toHaveCount(3, T);
  await page.getByLabel("Search institutions").fill("hong");
  await expect(page.locator("#list tbody tr")).toHaveCount(1, T);
  await page.getByLabel("Search institutions").fill("");
  await page.locator("#list tbody a").nth(2).click();
  await expect(page.locator("#regulator")).toBeInViewport(T);
});

// ── Mandates (motion page): a prism splits one beam into the mandate's six fields; the console below has the mandate and its payments ──
await check("Mandates: one h1, six fields in the legend, the mandate as JSON, three payments and a working pick", async () => {
  await page.goto(`${base}/?motion=off#/mandates`);
  await expect(page.getByRole("heading", { level: 1, name: "Mandates" })).toBeVisible(T);
  await expect(page.locator(".pr-fname")).toHaveText(["Payee", "Limit", "Expiry", "Nonce", "Signature", "Status"], T);
  await expect(page.locator("#console figure code").first()).toContainText("MIRAE-PROC-2026-11", T);
  await expect(page.locator("#uses tbody tr")).toHaveCount(3, T);
  await page.getByRole("button", { name: "Show flow_s1_5c0de001" }).click();
  await expect(page.locator("#selected-payment figure code")).toContainText('"flowId": "flow_s1_5c0de001"', T);
});

// ── Disclaimer and privacy (motion page): plain text; the scene's button jumps to the notice; no cookie is ever set ──
await check("Legal: one h1, eight clauses, seven storage keys, the credit line, a working jump to the privacy notice and no cookie", async () => {
  await page.goto(`${base}/?motion=off#/legal`);
  await expect(page.getByRole("heading", { level: 1, name: "Independent project" })).toBeVisible(T);
  await expect(page.locator("#disclaimer .ln-clause")).toHaveCount(8, T);
  await expect(page.locator("#privacy .ln-names code")).toHaveCount(7, T);
  await expect(page.locator("#credits")).toContainText("Scene designs adapted from licensed Motionsites templates.");
  await page.getByRole("link", { name: "What Data Is Stored" }).click();
  await expect(page.locator("#privacy")).toBeInViewport(T);
  if ((await ctx.cookies()).length) throw new Error("a cookie was set");
});

// ── About (motion page): a staircase headline over a render, an about block, then the old page and a strip of counters read from the proof snapshot ──
await check("About: one h1 with one accessible name, both buttons link on, counters equal the snapshot, the pinned heading is intact", async () => {
  await page.goto(`${base}/?motion=off#/about`);
  await expect(page.getByRole("heading", { level: 1, name: "Know your agent before it pays", exact: true })).toBeVisible(T);
  await expect(page.getByRole("heading", { level: 2, name: "About TravelPass", exact: true })).toBeVisible(T);
  await expect(page.getByRole("link", { name: "Run the Sandbox", exact: true })).toHaveAttribute("href", "#/app");
  await expect(page.getByRole("link", { name: "See the Proof", exact: true })).toHaveAttribute("href", "#/proof");
  const snapshot = await (await fetch(`${base}/api/proof`)).json();
  await expect(page.locator("#counters .tp-kpi .tp-num")).toHaveText(Object.values(snapshot.counters).map(String), T);
  await expect(page.getByText("The Six Know-Your-Agent Questions")).toHaveCount(1);
});

// ── Proof / About / KO (e2e test 3) ──
await page.goto(`${base}/?motion=off#/proof`);
await check('Proof: "HSP Agentic Payment - QA Result"', async () => {
  await expect(page.getByText("HSP Agentic Payment - QA Result").first()).toBeVisible(T);
});
await page.goto(`${base}/?motion=off#/about`);
await check("About: six questions text once; KO switch shows 컨트롤 룸", async () => {
  await expect(page.getByText("The Six Know-Your-Agent Questions")).toBeVisible(T);
  await page.getByRole("button", { name: "한국어" }).click();
  await expect(page.getByText("컨트롤 룸")).toBeVisible(T);
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
});
await page.getByRole("button", { name: "English" }).click();

// ── Verify and the receipt (motion pages): reads only existing endpoints, so the fixture answers it ──
await page.goto(`${base}/?motion=off#/verify`);
await check("Verify: one h1 named Verify payment, input labelled, Verify button", async () => {
  await expect(page.getByRole("heading", { level: 1, name: "Verify Payment" })).toBeVisible(T);
  await expect(page.getByLabel("Flow ID or transaction hash")).toBeVisible(T);
  await expect(page.getByRole("button", { name: "Verify", exact: true })).toBeDisabled();
});
await check("Verify: a settled flow id is Verified, an unknown id is Not found", async () => {
  const input = page.getByLabel("Flow ID or transaction hash");
  await input.fill("flow_s1_5c0de001");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.locator("#result").getByText("Verified", { exact: true })).toBeVisible(T);
  await input.fill("flow_does_not_exist");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.locator("#result").getByText("Not found", { exact: true })).toBeVisible(T);
});
await check("Verify: a refused flow says nothing was paid; /verify/:id deep link runs at once", async () => {
  await page.goto(`${base}/?motion=off#/verify/flow_s2_5c0de002`);
  await expect(page.locator("#result").getByText("Refused: nothing was paid")).toBeVisible(T);
});
await check("Receipt: summary, mandate and timeline render; unknown id is a plain not-found", async () => {
  await page.goto(`${base}/?motion=off#/flows/flow_s1_5c0de001`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("one receipt");
  await expect(page.getByRole("heading", { name: "The Signed Mandate" })).toBeVisible(T);
  await page.goto(`${base}/?motion=off#/flows/flow_missing`);
  await expect(page.getByText("No Flow with This Id")).toBeVisible(T);
});
await check("How it works: h1, six question dots, the next arrow moves to question 2", async () => {
  await page.goto(`${base}/?motion=off#/how-it-works`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("How TravelPass Works");
  await expect(page.getByRole("navigation", { name: "Questions" }).getByRole("button")).toHaveCount(6);
  await page.getByRole("button", { name: "Next Question" }).click();
  await expect(page.locator(".hw-q")).toContainText("What is the agent allowed to do?");
});

// ── Extras the cookbook promises ──
await check("first Tab stop is the skip control", async () => {
  await page.goto(`${base}/?motion=off#/app`);
  await page.reload(); // Tab starts from the top of a fresh page, not from the last click
  await page.waitForTimeout(500);
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveText("Skip to Content");
});
await check("theme toggle flips data-theme and persists", async () => {
  await page.getByRole("button", { name: /Switch to the (light|dark) theme/ }).click();
  const t = await page.locator("html").getAttribute("data-theme");
  if (t !== "light" && t !== "dark") throw new Error(`data-theme=${t}`);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", t);
});
for (const [lang, theme] of [["en", "dark"], ["ko", "light"]]) {
  const c2 = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme });
  await c2.addInitScript(([l, th]) => {
    localStorage.setItem("travelpass.lang", l);
    localStorage.setItem("travelpass.theme", th);
  }, [lang, theme]);
  const p2 = await c2.newPage();
  for (const route of ["/app", "/compliance", "/approvals", "/agents", "/agents/kowloon", "/trust", "/faq", "/use-cases", "/developers", "/regulation", "/audit", "/institutions", "/mandates", "/legal", "/nowhere", "/proof", "/about", "/flows/flow_s1_5c0de001", "/verify", "/how-it-works"])
    await check(`no horizontal page overflow at 390 px (${route}, ${lang}/${theme})`, async () => {
      await setState({ approval: route === "/approvals" ? "queue" : "none" });
      await p2.goto(`${base}/?motion=off#${route}`);
      await p2.waitForTimeout(900);
      const over = await p2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) throw new Error(`overflow ${over}px`);
    });
  await setState({ approval: "none" });
  await c2.close();
}

await browser.close();
const width = Math.max(...results.map((r) => r[0].length));
for (const [n, r] of results) console.log(`${r === "ok" ? "✓" : "✗"} ${n.padEnd(width)}  ${r === "ok" ? "" : r}`);
const failed = results.filter((r) => r[1] !== "ok").length;
console.log(`\n${results.length - failed}/${results.length} passed (fixture-driven smoke, not the e2e suite)`);
process.exit(failed ? 1 : 0);
