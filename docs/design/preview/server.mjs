// Design-preview fixture server - NOT the TravelPass node service and NOT a payment rail.
//   pnpm web:build && node docs/design/preview/server.mjs [port=4000]
// Serves apps/web/dist plus canned JSON so the UI can be looked at, measured (`pnpm design:extract --with-ours`) and
// screenshotted on a machine without Foundry/anvil. Every name, address and hash below is fictional and every status
// is a fixture: nothing here is evidence of a payment, a signature or a transaction. Screenshots made with it are labelled
// "fixture" in docs/design/before-after.md and must never be used as product proof.
//   Control: POST /__preview/state {"approval":"none|pre-sign|pre-submit|step-up|queue","mode":"sandbox|live","failCheck":true|false,"approvalMode":"interactive|auto"}
//   ("queue" = three waiting requests for /approvals, the last one with a red check; answers are kept in the history.)
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dist = resolve(process.env.PREVIEW_DIST ?? join(root, "apps", "web", "dist"));
const port = Number(process.argv[2] ?? process.env.PORT ?? 4000);
const state = { approval: "none", mode: "sandbox", failCheck: false, frozen: false, approvalMode: "interactive" };
const BOOT = Date.now();

const hex = (n, seed) => `0x${[...Array(n)].map((_, i) => ((seed * 7 + i * 13 + (i % 5) * 3) % 16).toString(16)).join("")}`;
const addr = (seed) => hex(40, seed);
const tx = (seed) => hex(64, seed);
const bi = (en, ko) => ({ en, ko });
const explorer = (h) => `https://example.invalid/tx/${h}`;

// The node sends each institution's whole world.ts entry plus its registry status (fictional values, the same as the node's).
const institutions = [
  { id: "HANGANG-KR", name: "Hangang Custody (fictional)", legalName: "Hangang Custody Co., Ltd. (fictional)", jurisdiction: "KR", riskTier: "LOW", lei: "DEMO00HANGANGKR0001", town: "Seoul", onchain: { status: "Active", signer: addr(1) } },
  { id: "HARBOUR-HK", name: "Harbourline Securities (fictional)", legalName: "Harbourline Securities Limited (fictional)", jurisdiction: "HK", riskTier: "LOW", lei: "DEMO00HARBOURHK0002", town: "Hong Kong", onchain: { status: "Active", signer: addr(2) } },
];
const agent = (id, name, inst, principal, seed, extra = {}) => ({
  id, name, role: "vendor", institutionId: inst,
  principal: { id: `p-${id}`, legalName: principal }, address: addr(seed), addressUrl: explorer(addr(seed)),
  offers: [], cardUrl: `http://localhost:${port}/a2a/${id}/.well-known/agent-card.json`,
  onchain: { status: "Active", active: true, denyReason: "", institutionId: inst }, freeze: null, ...extra,
});
// The node's roles are "payer" and "vendor"; offers carry what the node's world.ts defines (fictional products).
const EV = { sku: "ev-battery-q4-2026", label: "Asia EV battery supply-chain dataset (Q4 2026)", labelKo: "아시아 EV 배터리 공급망 데이터셋 (2026년 4분기)", usd: "0.50", purpose: "dataset", description: "Fictional sample dataset for the TravelPass demo" };
const FEEDS = [
  { sku: "busan-congestion-monthly", label: "Busan port congestion feed (monthly)", labelKo: "부산항 혼잡도 피드 (월간)", usd: "2.00", purpose: "data-feed", description: "Fictional monthly feed" },
  { sku: "busan-congestion-slice", label: "Busan port congestion - hourly slice", labelKo: "부산항 혼잡도 - 시간별 조각", usd: "0.30", purpose: "data-feed", description: "Fictional hourly slice" },
];
const agents = () => [
  agent("mirae", "Mirae Trading procurement agent (fictional)", "HANGANG-KR", "Mirae Trading Co. Ltd. (fictional)", 3, { role: "payer" }),
  agent("hanriver", "Han River Research agent (fictional)", "HANGANG-KR", "Han River Research Inc. (fictional)", 4, { offers: FEEDS }),
  agent("kowloon", "Kowloon Data Labs agent (fictional)", "HARBOUR-HK", "Kowloon Data Labs Ltd. (fictional)", 5, { offers: [EV], ...(state.frozen
    ? { onchain: { status: "Frozen", active: false, denyReason: "", institutionId: "HARBOUR-HK" }, freeze: { txHash: tx(41), blockTime: "2026-11-24T05:31:12Z", by: "HARBOUR-HK" } } : {}) }),
  agent("pearl", "Pearl Delta Feeds agent (fictional)", "HARBOUR-HK", "Pearl Delta Feeds Ltd. (fictional)", 6,
    { offers: [{ ...EV, usd: "0.20" }], onchain: { status: "Active", active: false, denyReason: "SANCTIONS_LIST", institutionId: "HARBOUR-HK" } }),
];
// The agent's own A2A card, in the shape packages/a2a builds (fictional URIs: this is the preview fixture).
const cardOf = (a) => ({
  name: a.name,
  description: a.role === "payer" ? `${a.principal.legalName} - buys data products for its principal; customer of ${institutions.find((i) => i.id === a.institutionId)?.name}` : `${a.principal.legalName} - sells data products; customer of ${institutions.find((i) => i.id === a.institutionId)?.name}`,
  supportedInterfaces: [{ url: `http://localhost:${port}/a2a/${a.id}`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" }],
  provider: { organization: "TravelPass demo (fictional entities)", url: `http://localhost:${port}/a2a/${a.id}` },
  version: "1.0.0",
  capabilities: {
    streaming: false, pushNotifications: false,
    extensions: [
      { uri: "https://example.invalid/travelpass/ext/kya/v1", description: "TravelPass: Know-Your-Agent mandate inside the Travel Rule exchange; HSK registry + ledger", required: true,
        params: { institutionId: a.institutionId, agentAddress: a.address, registry: { chainId: 31337, address: addr(8) }, travelRuleThresholdUsd: "0", kya: true } },
      ...(a.role === "vendor" ? [{ uri: "https://github.com/google-a2a/a2a-x402/v0.1", description: "x402 v2 via HashKey HSP (payment data produced by HSP, never by the agent)", required: true }] : []),
    ],
  },
  defaultInputModes: ["application/json"], defaultOutputModes: ["application/json"],
  skills: a.role === "payer"
    ? [{ id: "procure", name: "Procure data products", description: "Asks vendors for quotes, orders within the principal's signed mandate and waits for a human before paying", tags: ["procurement", "KR"], examples: [] }]
    : a.offers.map((o) => ({ id: o.sku, name: o.label, description: `${o.description} - ${o.usd} USD`, tags: [o.purpose, institutions.find((i) => i.id === a.institutionId)?.jurisdiction], examples: [] })),
});
const world = () => ({
  mode: state.mode, merchantName: "TravelPass", fictional: "All institutions, companies and people are fictional.",
  ledger: { chainId: 31337, label: "anvil (preview fixture)", registry: addr(8), ledger: addr(9), registryUrl: explorer(addr(8)), ledgerUrl: explorer(addr(9)) },
  settlement: { chainId: 11155111, label: "simulated payment rail", token: { address: addr(10), symbol: "USDC", decimals: 6 } },
  mandate: {
    v: 1, mandateId: "MIRAE-PROC-2026-11", principalRef: tx(40), principalSigner: addr(1), agent: addr(3),
    purposes: ["dataset", "data-feed"], maxPerPaymentUsd: "1.00", dailyBudgetUsd: "25.00",
    assets: [{ chainId: 11155111, token: addr(10) }], allowedJurisdictions: ["KR", "HK"], humanPresence: "required",
    validFrom: "2026-11-20T00:00:00.000Z", expiresAt: "2026-12-31T23:59:59.000Z", signature: hex(130, 44),
  },
  institutions, agents: agents(),
});

const t0 = Date.parse("2026-11-24T05:20:00Z");
const ev = (flowId, seq, state_, actor, en, ko, detail, proof) => ({
  flowId, seq, at: new Date(t0 + seq * 4000).toISOString(), state: state_, actor, title: bi(en, ko), ...(detail ? { detail } : {}), ...(proof ? { proof } : {}),
});
const S1 = "flow_s1_5c0de001";
const S2 = "flow_s2_5c0de002";
const S5B = "flow_s5b_5c0de003";
const flowEvents = {
  [S1]: [
    ev(S1, 1, "STARTED", "Mirae agent", "Mandate signed by the principal", "위임인이 위임장에 서명", "limit 1.00 USD · purposes: data-purchase"),
    ev(S1, 2, "ORDER_CREATED", "Kowloon agent", "Order created with its registered payee", "등록된 수취인으로 주문 생성", "payee matches HSK registry", { kind: "hsp-order", paymentRequestId: "pr_preview_001", flowIdHsp: "hsp_preview_001" }),
    ev(S1, 3, "TRAVEL_RULE_SENT", "Hangang Custody", "Travel Rule + signed mandate sent (encrypted)", "트래블룰 + 서명된 위임장 전송(암호화)", "IVMS101 originator + KR profile"),
    ev(S1, 4, "SCREENING", "Harbourline Securities", "Beneficiary and originator screened", "수취인·위임인 심사 완료", "7 checks PASS · 0 WARN"),
    ev(S1, 5, "CLEARED", "Both institutions", "Pre-cleared on HSK Chain (co-signed attestation)", "HSK 체인에 사전 승인 기록(공동 서명)", undefined, { kind: "attest", chainId: 31337, txHash: tx(21), url: explorer(tx(21)) }),
    ev(S1, 6, "AWAITING_APPROVAL", "Human approver", "Before signing", "서명 전 승인", "10 verify-before-sign checks"),
    ev(S1, 7, "PENDING_CONFIRMATION", "HSP", "Payment submitted; polling every 15 s", "결제 제출, 15초마다 조회"),
    ev(S1, 8, "PAYMENT_CONFIRMED", "TravelPass", "Transfer verified by TravelPass on-chain", "TravelPass가 온체인에서 이체 확인", "amount and payee match the order", { kind: "verify", chainId: 11155111, txHash: tx(22), url: explorer(tx(22)) }),
    ev(S1, 9, "SETTLED", "ComplianceLedger", "Record settled on HSK Chain", "HSK 체인에서 기록 정산", undefined, { kind: "settle", chainId: 31337, txHash: tx(23), url: explorer(tx(23)) }),
    ev(S1, 10, "DELIVERED", "Kowloon agent", "Kowloon Data Labs delivered the dataset", "카오룽 데이터랩이 데이터셋 전달"),
    ev(S1, 11, "DONE", "TravelPass", "Flow complete", "흐름 완료"),
  ],
  [S2]: [
    ev(S2, 1, "STARTED", "Mirae agent", "Cheapest offer selected", "최저가 제안 선택"),
    ev(S2, 2, "SCREENING", "Harbourline Securities", "Beneficiary screened", "수취인 심사"),
    ev(S2, 3, "REFUSED", "Harbourline Securities", "Refused - Beneficiary wallet is on the regulator's deny list", "거절 - 수취인 지갑이 감독기관 거래금지 목록에 있음", "nothing was signed", { kind: "refuse", chainId: 31337, txHash: tx(24), url: explorer(tx(24)) }),
  ],
  [S5B]: [
    ev(S5B, 1, "STARTED", "Mirae agent", "Four 0.30 USD slices in seconds", "몇 초 만에 0.30 USD 4건"),
    ev(S5B, 2, "REFUSED", "Hangang Custody", "Refused - STRUCTURING: 3 sub-limit payments to one payee within 120 s", "거절 - 분할 결제 탐지", undefined, { kind: "refuse", chainId: 31337, txHash: tx(25), url: explorer(tx(25)) }),
  ],
};
// What the node keeps in a flow's data while it runs: the selected offer, the HSP order, the locked quote and a step-up (fictional values).
const orderOf = (n, payTo, usd) => ({ flowId: `hsp_preview_00${n}`, paymentRequestId: `pr_preview_00${n}`, paymentUrl: `https://example.invalid/pay/${n}`, payTo, usd, network: "simulated payment rail", chainId: 11155111, token: addr(10), coin: "USDC", taskId: `task_preview_00${n}` });
const flows = [
  { id: S5B, scenario: "S5b", state: "REFUSED", reason: "STRUCTURING", createdAt: new Date(t0 + 60000).toISOString(),
    data: { selected: { vendor: "hanriver", sku: "busan-congestion-slice", label: "Busan port congestion - hourly slice", usd: "0.30", purpose: "data-feed" }, order: orderOf(3, addr(4), "0.30"), stepUp: null } },
  { id: S2, scenario: "S2", state: "REFUSED", reason: "WALLET_DENY_LISTED", createdAt: new Date(t0 + 30000).toISOString(),
    data: { selected: { vendor: "pearl", sku: "ev-battery-q4-2026", label: "Asia EV battery supply-chain dataset (Q4 2026)", usd: "0.20", purpose: "dataset" }, order: orderOf(2, addr(6), "0.20"), stepUp: null } },
  { id: S1, scenario: "S1", state: "DONE", reason: null, createdAt: new Date(t0).toISOString(),
    data: { recordId: tx(31), selected: { vendor: "kowloon", sku: "ev-battery-q4-2026", label: "Asia EV battery supply-chain dataset (Q4 2026)", usd: "0.50", purpose: "dataset" }, order: orderOf(1, addr(5), "0.50"),
      prepared: { tokenTotalRaw: "500000", quoteExpiresAt: "2026-11-24T05:50:00.000Z", nonce: tx(51), payTo: addr(5), payer: addr(3) }, stepUp: null } },
];
const records = () => [
  { recordId: tx(31), status: "Settled", originatorInstitution: "HANGANG-KR", beneficiaryInstitution: "HARBOUR-HK", originatorAgent: addr(3), beneficiaryAgent: addr(5), amountUsd6: "1000000", reasonCode: "", reasonText: null, settlementTxHash: tx(22), tokenTotalRaw: "1000000", createdAt: new Date(t0).toISOString(),
    txs: [{ hash: tx(21), kind: "attest", url: explorer(tx(21)) }, { hash: tx(23), kind: "settle", url: explorer(tx(23)) }] },
  { recordId: tx(32), status: "Refused", originatorInstitution: "HANGANG-KR", beneficiaryInstitution: "HARBOUR-HK", originatorAgent: addr(3), beneficiaryAgent: addr(6), amountUsd6: "850000", reasonCode: "WALLET_DENY_LISTED", reasonText: bi("Beneficiary wallet is on the regulator's deny list", "수취인 지갑이 거래금지 목록에 있음"), settlementTxHash: "", tokenTotalRaw: "", createdAt: new Date(t0 + 30000).toISOString(),
    txs: [{ hash: tx(24), kind: "refuse", url: explorer(tx(24)) }] },
  { recordId: tx(33), status: "Refused", originatorInstitution: "HANGANG-KR", beneficiaryInstitution: "HARBOUR-HK", originatorAgent: addr(3), beneficiaryAgent: addr(5), amountUsd6: "300000", reasonCode: "STRUCTURING", reasonText: bi("Structuring", "분할 결제"), settlementTxHash: "", tokenTotalRaw: "", createdAt: new Date(t0 + 60000).toISOString(),
    txs: [{ hash: tx(25), kind: "refuse", url: explorer(tx(25)) }] },
];
const proof = () => ({
  generatedAt: "2026-11-24T05:40:00Z", mode: state.mode === "live" ? "live" : "sandbox", merchantName: "TravelPass",
  contracts: { chainId: 31337, registry: { address: addr(8), url: explorer(addr(8)) }, ledger: { address: addr(9), url: explorer(addr(9)) }, deployBlock: 12, gitCommit: "93db030" },
  counters: { records: 3, cleared: 0, settled: 1, refused: 2, voided: 0, hspPaymentsSafeOrFinalAttributed: 0 },
  payments: [{
    flowId: S1, scenario: "S1", status: "unavailable (design preview fixture)", attributionVerified: null, txHash: null,
    report: ["HSP Agentic Payment - QA Result", "Payment status: unavailable", "Hackathon team: TravelPass", "Team attribution verified: unavailable", "Network: unavailable", "Raw authorization amount (raw units): unavailable", "Recipient address: unavailable", "Payer address: unavailable", "Transaction hash: unavailable"].join("\n"),
  }],
});
const approvalOf = (id, kind, status, failCheck, agoMs = 20_000) => {
  const checks = [
    { label: "Payee equals the address registered on HSK", ok: true },
    { label: "Payee equals HSP's own copy of the order", ok: true },
    { label: "merchant_name equals HSP_MERCHANT_NAME", ok: true },
    { label: "Payer is not the payee", ok: true },
    { label: "Payer balance covers token_total_raw", ok: !failCheck },
    { label: "Mandate limit covers the amount", ok: true },
    { label: "Quote has not expired", ok: true },
  ];
  return {
    id, flowId: S1, kind, status, createdAt: new Date(BOOT - agoMs).toISOString(),
    shown: { payTo: addr(5), payer: addr(3), tokenTotalRaw: "1000000", tokenAmountHuman: "1.00 USDC", network: "simulated payment rail (preview fixture)", merchantName: "TravelPass", usd: "1.00", krwIndicative: "≈ ₩1,380 (indicative)", checks, quoteExpiresAt: new Date(BOOT + 30 * 60_000).toISOString() },
  };
};
// Requests waiting for a person. "queue" is the /approvals demo: three at once, the last with a red check.
const answered = new Set();
const approval = () => {
  const list = state.approval === "queue"
    ? [approvalOf("appr_q_1", "pre-sign", "pending", false, 40_000), approvalOf("appr_q_2", "pre-submit", "pending", false, 25_000), approvalOf("appr_q_3", "step-up", "pending", true, 10_000)]
    : state.approval === "none" ? [] : [approvalOf("appr_preview_1", state.approval, "pending", state.failCheck)];
  return list.filter((a) => !answered.has(a.id));
};
// Requests already answered (what /api/approvals returns without a status filter), newest first.
const decidedOf = (id, kind, status, by, agoMs) => ({ ...approvalOf(id, kind, status, false, agoMs + 20_000), decidedAt: new Date(BOOT - agoMs).toISOString(), decidedBy: by });
const history = [
  decidedOf("appr_h_4", "pre-submit", "expired", "system (quote expired)", 4 * 60_000),
  decidedOf("appr_h_3", "pre-sign", "declined", "human (web UI)", 9 * 60_000),
  decidedOf("appr_h_2", "pre-submit", "approved", "human (web UI)", 25 * 60_000),
  decidedOf("appr_h_1", "pre-sign", "approved", "human (web UI)", 26 * 60_000),
];
// What the node returns inside /api/flows/:id: the approvals a human already answered for that flow.
const approvalsFor = (id) => (id === S1 ? [approvalOf("appr_preview_s", "pre-sign", "approved", false), approvalOf("appr_preview_t", "pre-submit", "approved", false)] : []);
const regulatorOpen = (recordId) => ({
  checks: [
    { label: "Record exists on HSK Chain", ok: true }, { label: "Ciphertext hash matches the ledger", ok: true },
    { label: "Originator and beneficiary attestations verify", ok: true }, { label: "Mandate hash equals authorityHash on-chain", ok: true },
  ],
  allChecksPass: true, status: "Settled",
  originator: { name: "Mirae Trading Co. Ltd. (fictional)", representative: "Kim Ji-ho (fictional)", country: "KR" },
  beneficiary: { name: "Kowloon Data Labs Ltd. (fictional)", country: "HK" },
  mandate: { purposes: ["data-purchase"], limitUsd: "1.00", expires: "2026-11-25T00:00:00Z", recordId },
});

const send = (res, status, body, type = "application/json") => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon", ".mp4": "video/mp4", ".glb": "model/gltf-binary" };
const readBody = (req) => new Promise((res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { res(JSON.parse(b || "{}")); } catch { res({}); } }); });

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const p = url.pathname;
  if (p === "/health") return send(res, 200, { ok: true, mode: state.mode, approvalMode: state.approvalMode, preview: true });
  if (p === "/__preview/state" && req.method === "POST") {
    const next = await readBody(req);
    if (next.approval === "queue") answered.clear();
    Object.assign(state, next);
    return send(res, 200, state);
  }
  if (p === "/api/events") { res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" }); res.write(": preview\n\n"); return; }
  if (p === "/api/world") return send(res, 200, world());
  if (p === "/api/flows" && req.method === "GET") return send(res, 200, flows);
  if (p === "/api/flows" && req.method === "POST") return send(res, 200, { flowId: S1 });
  if (p.startsWith("/api/flows/")) {
    const id = p.split("/")[3];
    const f = flows.find((x) => x.id === id);
    if (!f) return send(res, 404, { error: "not found" });
    return send(res, 200, { ...f, events: flowEvents[id] ?? [], approvals: approvalsFor(id), hspCalls: [] });
  }
  if (p === "/api/approvals") {
    const waiting = approval();
    return send(res, 200, url.searchParams.get("status") === "pending" ? waiting : [...waiting, ...history]);
  }
  if (p.startsWith("/api/approvals/")) {
    const [, , , id, action] = p.split("/");
    const item = approval().find((a) => a.id === id);
    if (item && action === "approve" && item.shown.checks.some((c) => !c.ok)) return send(res, 409, { error: "cannot approve while a check is red" });
    if (item) {
      history.unshift({ ...item, id: `${item.id}-${history.length}`, status: action === "approve" ? "approved" : "declined", decidedAt: new Date().toISOString(), decidedBy: "human (web UI)" });
      if (id.startsWith("appr_q_")) answered.add(id);
    }
    if (!id.startsWith("appr_q_")) state.approval = "none";
    return send(res, 200, { ok: true });
  }
  if (p === "/api/records") return send(res, 200, records());
  if (p === "/api/proof") return send(res, 200, proof());
  if (p === "/api/regulator/log") return send(res, 200, [{ recordId: tx(31), at: "2026-11-24T05:36:00Z", who: "Demo Supervisory Authority (fictional)", allChecksPass: true }]);
  if (p === "/api/regulator/open") { const b = await readBody(req); return send(res, 200, regulatorOpen(b.recordId ?? tx(31))); }
  if (p.startsWith("/api/institutions/") && p.endsWith("/status")) { const b = await readBody(req); state.frozen = b.status === "Frozen"; return send(res, 200, { txHash: tx(state.frozen ? 41 : 42), blockTime: "2026-11-24T05:31:12Z" }); }
  if (p.startsWith("/a2a/") && p.endsWith("/.well-known/agent-card.json")) {
    const a = agents().find((x) => x.id === p.split("/")[2]);
    return a ? send(res, 200, cardOf(a)) : send(res, 404, { error: "no such agent" });
  }
  if (p.startsWith("/api/") || p.startsWith("/a2a/")) return send(res, 404, { error: "not in the preview fixture" });
  let file = normalize(join(dist, decodeURIComponent(p)));
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, "index.html");
  if (!existsSync(file)) return send(res, 500, "apps/web/dist is missing: run `pnpm web:build` first", "text/plain");
  // Like the node service's static handler: a known length and HTTP Range, so a <video> can seek (the scrubbing scenes need it).
  const buf = readFileSync(file);
  const head = { "content-type": mime[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", "accept-ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] === "" ? Math.max(0, buf.length - Number(range[2])) : Number(range[1]);
    const end = range[1] === "" || range[2] === "" ? buf.length - 1 : Math.min(Number(range[2]), buf.length - 1);
    if (start > end || start >= buf.length) { res.writeHead(416, { "content-range": `bytes */${buf.length}` }); return res.end(); }
    res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${buf.length}`, "content-length": end - start + 1 });
    return res.end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, { ...head, "content-length": buf.length });
  res.end(buf);
}).listen(port, () => console.log(`design preview (fixture, not the node service) on http://localhost:${port}`));
