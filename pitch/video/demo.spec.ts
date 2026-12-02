/**
 * T7.3 - sandbox demo video: S1 (both human approvals), S2, S4 (freeze → time-to-stop), S5b, S6, Proof.
 * Bilingual captions (EN + KO) and a visible cursor are drawn by an overlay injected into the page.
 * Everything shown is the sandbox: local chain, guide-faithful mock of the HSP flow, fictional entities.
 * Output: pitch/demo-sandbox.webm and pitch/demo-sandbox.mp4 (H.264).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";

const WEBM = "pitch/demo-sandbox.webm";
const MP4 = "pitch/demo-sandbox.mp4";

/** Runs inside the page (before the app): caption bar, recording badge, title cards and a cursor. */
function installOverlay() {
  const install = () => {
    if (document.getElementById("tp-ov")) return;
    const css = document.createElement("style");
    css.textContent = `
html{font-size:20px}
body{padding-bottom:240px}
#tp-ov{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:Inter,"Pretendard","Noto Sans KR",system-ui,sans-serif}
#tp-cap{position:absolute;left:28px;bottom:28px;max-width:54%;background:rgba(4,9,20,.94);border:1px solid rgba(45,212,191,.6);border-radius:16px;padding:14px 22px 16px;opacity:0;transition:opacity .35s ease}
#tp-cap.on{opacity:1}
#tp-cap-tag{color:#f59e0b;font:700 13px/1 system-ui,sans-serif;letter-spacing:.06em;margin-bottom:8px}
#tp-cap-en{color:#fff;font-size:27px;line-height:1.32;font-weight:600}
#tp-cap-ko{color:#99f6e4;font-size:21px;line-height:1.45;margin-top:6px}
#tp-cursor{position:absolute;left:-60px;top:-60px;width:28px;height:28px;border-radius:50%;background:rgba(45,212,191,.35);border:3px solid #2dd4bf;transform:translate(-50%,-50%);transition:left .7s ease,top .7s ease}
#tp-cursor.click{animation:tpclick .45s ease}
@keyframes tpclick{0%{box-shadow:0 0 0 0 rgba(45,212,191,.8)}100%{box-shadow:0 0 0 30px rgba(45,212,191,0)}}
#tp-card{position:absolute;inset:0;background:#0a1020;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:22px;padding:0 10%}
#tp-card.on{display:flex}
#tp-card-title{color:#fff;font-size:72px;font-weight:800;letter-spacing:-.01em}
#tp-card-sub{color:#e2e8f0;font-size:36px;font-weight:600}
#tp-card-note{color:#94a3b8;font-size:24px}
#tp-card-ko{color:#2dd4bf;font-size:24px}`;
    const root = document.createElement("div");
    root.id = "tp-ov";
    root.innerHTML = `
<div id="tp-cap"><div id="tp-cap-tag">SANDBOX · SIMULATED PAYMENT RAIL · LOCAL CHAIN · FICTIONAL ENTITIES</div><div id="tp-cap-en"></div><div id="tp-cap-ko"></div></div>
<div id="tp-cursor"></div>
<div id="tp-card"><div id="tp-card-title"></div><div id="tp-card-sub"></div><div id="tp-card-note"></div><div id="tp-card-ko"></div></div>`;
    document.documentElement.append(css, root);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install);
  else install();
}

async function caption(page: Page, en: string, ko = "") {
  await page.evaluate(
    ([e, k]) => {
      const set = (id: string, v: string) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
      };
      set("tp-cap-en", e);
      set("tp-cap-ko", k);
      document.getElementById("tp-cap")?.classList.toggle("on", Boolean(e));
    },
    [en, ko],
  );
}

async function card(page: Page, c: { title: string; sub: string; note?: string; ko?: string } | null) {
  await page.evaluate((v) => {
    const set = (id: string, t: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = t;
    };
    set("tp-card-title", v?.title ?? "");
    set("tp-card-sub", v?.sub ?? "");
    set("tp-card-note", v?.note ?? "");
    set("tp-card-ko", v?.ko ?? "");
    document.getElementById("tp-card")?.classList.toggle("on", Boolean(v));
  }, c);
}

/** Moves the visible cursor to the target, shows a click ripple, then clicks. */
async function click(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("click target has no box");
  await page.evaluate(
    ([x, y]) => {
      const c = document.getElementById("tp-cursor");
      if (!c) return;
      c.style.left = `${x}px`;
      c.style.top = `${y}px`;
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const c = document.getElementById("tp-cursor");
    if (!c) return;
    c.classList.remove("click");
    void c.offsetWidth;
    c.classList.add("click");
  });
  await target.click();
}

const nav = (page: Page, name: string) =>
  click(page, page.getByRole("navigation").getByRole("link", { name, exact: true }));
const hold = (page: Page, ms: number) => page.waitForTimeout(ms);
const scrollToBottom = (page: Page) =>
  page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }));
const scrollToTop = (page: Page) => page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));

/** Waits for text while keeping the newest timeline events in view. */
async function waitFollowing(page: Page, text: string | RegExp, timeout = 90_000) {
  const target = page.getByText(text).first();
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await target.isVisible().catch(() => false)) return;
    await scrollToBottom(page);
    await page.waitForTimeout(700);
  }
  await expect(target).toBeVisible({ timeout: 1 });
}

async function approve(page: Page, kind: "Before Signing" | "Before Submitting", holdMs: number) {
  await expect(page.getByText(kind, { exact: true })).toBeVisible({ timeout: 90_000 });
  await hold(page, holdMs);
  await click(page, page.getByRole("button", { name: "Approve" }));
}

test("sandbox demo video", async ({ page }) => {
  await page.addInitScript(installOverlay);
  await page.goto("/?motion=off#/app");
  await expect(page.getByText("Sandbox - simulated payment rail")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Run S1" })).toBeEnabled({ timeout: 60_000 });

  // 0 - title card
  await card(page, {
    title: "TravelPass",
    sub: "The Know-Your-Agent Travel Rule for HSP",
    note: "Sandbox recording: local chain · guide-faithful mock of the HSP payment flow · fictional institutions, people and agents",
    ko: "샌드박스 녹화: 로컬 체인 · HSP 결제 흐름의 가이드 준수 모의 환경 · 가상의 기관·인물·에이전트",
  });
  await hold(page, 6_000);
  await card(page, null);

  // 1 - the corridor
  await caption(
    page,
    "Two licensed institutions: Hangang (Seoul) and Harbourline (Hong Kong). Their clients' AI agents buy data from each other.",
    "두 라이선스 기관, 한강(서울)과 하버라인(홍콩). 각 고객의 AI 에이전트가 서로 데이터를 구매합니다.",
  );
  await hold(page, 7_000);

  // 2 - S1 happy path with both human approvals
  await click(page, page.getByRole("button", { name: "Run S1" }));
  await caption(
    page,
    "S1 · Mirae's procurement agent buys Kowloon's EV dataset for 0.50 USD.",
    "S1 · 미래의 구매 에이전트가 카오룽의 EV 데이터셋을 0.50 USD에 구매합니다.",
  );
  await waitFollowing(page, "Travel Rule + signed mandate sent (encrypted)");
  await caption(
    page,
    "Before any money moves, the Travel Rule data and the principal's signed mandate go to the other institution, encrypted for it and the regulator.",
    "돈이 움직이기 전에 트래블룰 정보와 위임인이 서명한 위임장을 상대 기관에 보냅니다. 상대 기관과 규제기관만 열 수 있게 암호화합니다.",
  );
  await hold(page, 3_500);
  await waitFollowing(page, "Pre-cleared on HSK Chain (co-signed attestation)");
  await caption(
    page,
    "Both institutions screen, then co-sign a pre-clearance recorded on the sandbox chain (simulated HSK). Only hashes go on-chain.",
    "두 기관이 심사한 뒤 사전 승인에 공동 서명하고 샌드박스 체인(모의 HSK)에 기록합니다. 체인에는 해시만 올라갑니다.",
  );
  await hold(page, 3_000);
  await expect(page.getByText("Before Signing", { exact: true })).toBeVisible({ timeout: 90_000 });
  await caption(
    page,
    "Human approval 1, before signing: recipient, payer, the exact token amount and 10 verify-before-sign checks.",
    "사람의 승인 1, 서명 전: 수취인, 지불인, 정확한 토큰 금액, 서명 전 검증 10개 항목.",
  );
  await approve(page, "Before Signing", 6_500);
  await caption(
    page,
    "Human approval 2, before submitting. The agent never approves its own payment.",
    "사람의 승인 2, 제출 전. 에이전트는 자기 결제를 스스로 승인하지 않습니다.",
  );
  await approve(page, "Before Submitting", 4_500);
  await waitFollowing(page, /verified by TravelPass on-chain/);
  await caption(
    page,
    "The payment is reported safe, and TravelPass verifies the transfer on-chain itself before it counts.",
    "결제가 안전하다고 보고되면 TravelPass가 직접 온체인에서 이체를 검증한 뒤에야 인정합니다.",
  );
  await hold(page, 3_500);
  await waitFollowing(page, "delivered the dataset");
  await caption(
    page,
    "Settlement is recorded on the sandbox chain (simulated HSK), then the vendor delivers the dataset over A2A.",
    "샌드박스 체인(모의 HSK)에 정산을 기록한 뒤 판매자가 A2A로 데이터셋을 전달합니다.",
  );
  await hold(page, 5_000);

  // 3 - S2 deny-listed vendor
  await scrollToTop(page);
  await click(page, page.getByRole("button", { name: "Run S2" }));
  await caption(
    page,
    "S2 · The cheapest offer comes from a deny-listed vendor.",
    "S2 · 최저가 제안이 거래금지 판매자에게서 옵니다.",
  );
  await waitFollowing(page, "Refused - Beneficiary wallet is on the regulator's deny list");
  await caption(
    page,
    "Refused before the payer signs, and the refusal itself is recorded on the sandbox chain (simulated HSK).",
    "지급인 서명 전에 거절합니다. 거절 기록도 샌드박스 체인(모의 HSK)에 남습니다.",
  );
  await hold(page, 5_500);

  // 4 - S4 freeze → time-to-stop
  await scrollToTop(page);
  await nav(page, "Compliance");
  await caption(
    page,
    "S4 · Harbourline (Hong Kong) freezes Kowloon's agent with one registry transaction on the sandbox chain (simulated HSK).",
    "S4 · 하버라인(홍콩)이 샌드박스 체인(모의 HSK)의 레지스트리 트랜잭션 한 건으로 카오룽의 에이전트를 동결합니다.",
  );
  await click(page, page.getByRole("button", { name: "Harbourline Securities (HK)" }));
  const kowloon = page.locator("li", { hasText: "Kowloon Data Labs agent" });
  await click(page, kowloon.getByRole("button", { name: "Freeze", exact: true }));
  await expect(page.getByText(/Frozen on HSK - tx/)).toBeVisible({ timeout: 60_000 });
  await hold(page, 3_500);
  await nav(page, "Control Room");
  await click(page, page.getByRole("button", { name: "Run S1" }));
  await caption(
    page,
    "Mirae's agent tries to buy from Kowloon again…",
    "미래의 에이전트가 다시 카오룽에서 구매를 시도합니다…",
  );
  await waitFollowing(page, /stopped [\d.]+ s after/);
  await caption(
    page,
    "Mirae's side reads the same registry and refuses. Time-to-stop is measured from the freeze transaction.",
    "미래 쪽도 같은 레지스트리를 읽고 거절합니다. 동결 트랜잭션부터 차단까지 걸린 시간을 측정합니다.",
  );
  await hold(page, 6_000);
  await scrollToTop(page);
  await nav(page, "Compliance");
  await click(page, page.getByRole("button", { name: "Harbourline Securities (HK)" }));
  await caption(page, "Unfreezing is one transaction too.", "동결 해제도 트랜잭션 한 건입니다.");
  const unfreeze = page.locator("li", { hasText: "Kowloon Data Labs agent" }).getByRole("button", {
    name: "Unfreeze",
    exact: true,
  });
  await expect(unfreeze).toBeEnabled({ timeout: 30_000 });
  await click(page, unfreeze);
  await expect(page.getByText(/Active on HSK - tx/)).toBeVisible({ timeout: 60_000 });
  await hold(page, 2_500);

  // 5 - S5b structuring at machine speed
  await nav(page, "Control Room");
  await click(page, page.getByRole("button", { name: "Run S5b" }));
  await caption(
    page,
    "S5b · An agent splits a purchase into 0.30 USD slices to stay under its limit. (Approvals sped up.)",
    "S5b · 에이전트가 한도를 피하려고 구매를 0.30 USD씩 나눕니다. (승인 과정은 빠르게 진행)",
  );
  const structuring = page.getByRole("button", { name: /STRUCTURING/ }).first();
  const until = Date.now() + 180_000;
  while (!(await structuring.isVisible().catch(() => false))) {
    if (Date.now() > until) throw new Error("S5b did not reach STRUCTURING");
    const drawer = page.getByRole("button", { name: "Approve" });
    if ((await drawer.isVisible()) && (await drawer.isEnabled())) await click(page, drawer);
    await page.waitForTimeout(600);
  }
  await hold(page, 2_500); // let the fourth slice finish too, then open the third (oldest refused) one
  await click(page, page.getByRole("button", { name: /STRUCTURING/ }).last());
  await waitFollowing(page, /Possible structuring/);
  await caption(
    page,
    "The third sub-limit payment to the same payee within two minutes trips STRUCTURING: refused and anchored.",
    "같은 수취인에게 2분 안에 한도 미만 결제가 세 번째로 오면 구조화로 탐지해 거절하고 기록합니다.",
  );
  await hold(page, 6_000);

  // 6 - S6 regulator opens one record
  await scrollToTop(page);
  await nav(page, "Compliance");
  await click(page, page.getByRole("button", { name: "Regulator" }));
  await caption(page, "S6 · The regulator opens one record.", "S6 · 규제기관이 기록 하나를 엽니다.");
  await click(page, page.locator("tr", { hasText: "Settled" }).first().getByRole("button", { name: "Open" }));
  await expect(page.getByText("ALL CHECKS PASS")).toBeVisible({ timeout: 60_000 });
  await caption(
    page,
    "Hashes match the ledger, both co-signatures and the principal's mandate verify. Only this record is decrypted, and the access is logged.",
    "해시가 원장과 일치하고 두 공동 서명과 위임인의 위임장이 검증됩니다. 이 기록만 복호화되고 열람 내역은 기록됩니다.",
  );
  await hold(page, 4_000);
  await page.getByText("ALL CHECKS PASS").scrollIntoViewIfNeeded();
  await hold(page, 4_000);

  // 7 - Proof page
  await scrollToTop(page);
  await nav(page, "Proof");
  await expect(page.getByText("HSP Agentic Payment - QA Result").first()).toBeVisible({ timeout: 60_000 });
  await caption(
    page,
    "Proof: each payment's result report (here from the mock HSP) and its ledger transactions on the sandbox chain. Live HSP QA runs are recorded separately from the team's allowlisted server.",
    "증빙: 결제별 결과 보고서(여기서는 모의 HSP)와 샌드박스 체인의 원장 트랜잭션. 실제 HSP QA 실행은 팀의 허용 목록 서버에서 따로 기록합니다.",
  );
  await hold(page, 7_000);

  // 8 - end card
  await caption(page, "");
  await card(page, {
    title: "HSP moves the money.",
    sub: "TravelPass makes it admissible.",
    note: "github.com/agdanish/travelpass-public · HSK Chain Horizon Hackathon Seoul · Track 2",
    ko: "HSP는 돈을 옮기고, TravelPass는 그 결제를 규정상 인정받을 수 있게 만듭니다.",
  });
  await hold(page, 6_000);

  const video = page.video();
  await page.close();
  if (!video) throw new Error("no video was recorded");
  mkdirSync("pitch", { recursive: true });
  await video.saveAs(WEBM);
  execFileSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-i", WEBM, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23"].concat([
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      MP4,
    ]),
    { stdio: "inherit" },
  );
});
