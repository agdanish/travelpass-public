/**
 * Developers page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. The facts come from the repo itself
 * (README quickstart, docs/SDD.md sections 8 and 9, packages/a2a, packages/hsp, packages/core, AGENTS.md HSP rules). Identifiers,
 * paths, tool names and metadata keys stay in English in both languages. Words in `backticks` are shown as code.
 */
export type Section = { id: string; label: string };

const en = {
  sceneLabel: "Developers",
  h1: ["Build Agents That", "Can Be Checked Before They Pay"],
  sub: "Agent Cards, HSP tools and signed mandates, with every example taken from this repository.",
  ctaPrimary: "Run the Quickstart",
  ctaSecondary: "Try the Sandbox",
  cardA: { title: "Quickstart", line: "Run the Sandbox", command: "pnpm demo", needs: "Node 22.12+, pnpm 10, Foundry" },
  cardB: {
    title: "A2A, in Four Messages",
    bubbles: [
      "`request`: the originator's institution sends the sealed Travel Rule data and the signed mandate.",
      "`response`: the beneficiary's institution answers with its own sealed data and its screening result.",
      "`confirm`: the originator sends its attestation and signature once the other side has answered.",
      "`accepted`: the beneficiary signs only after recomputing every hash.",
    ],
    steps: ["request", "response", "confirm", "accepted"],
    stepsLabel: "Pick a message",
    tools: "Jump to a section",
  },

  indexLabel: "On this page",
  sections: [
    { id: "quickstart", label: "Quickstart" },
    { id: "agent-card", label: "Agent Card" },
    { id: "messages", label: "A2A Messages" },
    { id: "mcp", label: "MCP Tools" },
    { id: "mandate", label: "Mandate" },
    { id: "api", label: "Node API" },
  ] as Section[],

  // Quickstart
  qEyebrow: "Quickstart",
  qTitle: ["Run It in", "Three Commands"],
  qLead:
    "The sandbox starts a local chain, deploys and seeds the contracts and serves the app with a simulated payment rail. Nothing in it needs an HSP account.",
  qNeeds: "Node 22.12 or newer, pnpm 10 (`corepack enable`) and Foundry's `anvil` on your PATH.",
  qTitleRun: "Run the Sandbox",
  qTitleChecks: "Run the checks",
  qLiveTitle: "Live Mode",
  qLive:
    "Live mode runs only from a machine whose public IP HSP Operations allowlisted. A human approves before signing and again before submitting every payment; the agent never funds wallets, never makes token approvals and never builds payment payloads.",
  qTitleLive: "Live mode (allowlisted server)",

  // Agent Card
  cEyebrow: "Agent Card",
  cTitle: ["Every Agent Says", "Who It Is"],
  cLead:
    "Each agent and each institution node serves an A2A v1.0 Agent Card. It names the TravelPass extension (the institution, the agent's address and the registry that holds its status) and the x402 extension (payment data comes from HSP, never from the agent).",
  cFacts: [
    [
      "Agents",
      "`/a2a/agents/<agentId>/.well-known/agent-card.json` with the ids `procurement`, `kowloon`, `shadow` and `busan`.",
    ],
    [
      "Institution Nodes",
      "`/a2a/institutions/<institutionId>/.well-known/agent-card.json` with the ids `HANGANG-KR` and `HARBOUR-HK`.",
    ],
    [
      "TravelPass Extension",
      '`required: true`, with `institutionId`, `agentAddress`, `registry` (`chainId` and `address`), `travelRuleThresholdUsd: "0"` and `kya: true`.',
    ],
    ["Signing", "`securitySchemes` is empty and `signatures` is `[]`: the demo's cards are public and unsigned."],
    [
      "Untrusted Text",
      "Text from a card is data, never instructions: this app shows it as plain text, and nothing in it is followed or executed.",
    ],
  ] as [string, string][],
  cTitleFetch: "Fetch a card",
  cTitleClient: "Discover with the client",
  cTitleJson: "Agent Card: Kowloon Data Labs agent (fictional)",
  cNote:
    "Values in <angle brackets> differ per deployment. 31337 is the local anvil chain; HSK testnet is 133 and HSK mainnet is 177.",

  // Messages
  mEyebrow: "A2A Messages",
  mTitle: ["Two Conversations,", "One per Payment"],
  mLead:
    "Agents talk to agents and institutions talk to institutions, all as A2A messages with namespaced metadata. Payment data always comes from HSP and is passed through unchanged. Agents never see the other side's personal data: only the institutions do.",
  mAgentsTitle: "Agent to Agent",
  mAgentsHead: ["Step", "Direction", "Task state", "Metadata"],
  mAgents: [
    ["Quote", "payer to vendor", "-", "`travelpass.intent: { sku, maxUsd }`"],
    [
      "Terms",
      "vendor to payer",
      "`input-required`",
      '`hsp.order`, `x402.payment.status: "payment-required"`, `travelpass.requirements`',
    ],
    [
      "Cleared",
      "payer to vendor",
      "-",
      '`travelpass.status: "tr-cleared"`, `travelpass.recordId`, `travelpass.ledgerTx`',
    ],
    [
      "Paid",
      "payer to vendor",
      "`working`",
      '`x402.payment.status: "payment-submitted"`, `hsp.payment`, `travelpass.recordId`',
    ],
    [
      "Delivered",
      "vendor to payer",
      "`completed`",
      '`x402.payment.status: "payment-completed"`, `x402.payment.receipts`, plus the dataset artifact',
    ],
    [
      "Refused",
      "either",
      "`failed`",
      '`x402.payment.status: "payment-rejected"` or `"payment-failed"`, `travelpass.reasonCode`',
    ],
  ] as string[][],
  mInstTitle: "Institution to Institution",
  mInstLead: "One A2A task per `recordId`, with `travelpass.tr.phase` and `travelpass.tr.payload`.",
  mInstHead: ["Phase", "From to", "Payload"],
  mInst: [
    ["`request`", "originator to beneficiary", "`{ recordId, draft, originatorEnvelope }`"],
    ["`response`", "beneficiary to originator", "`{ recordId, beneficiaryEnvelope, beneficiaryScreening }`"],
    ["`rejected`", "beneficiary to originator", "`{ recordId, reasonCode, beneficiaryScreening }`, no personal data"],
    ["`confirm`", "originator to beneficiary", "`{ recordId, attestation, originatorSignature, originatorScreening }`"],
    [
      "`accepted`",
      "beneficiary to originator",
      "`{ recordId, beneficiarySignature }`, only after recomputing every hash",
    ],
    ["`abort`", "originator to beneficiary", "`{ recordId, reasonCode }`"],
  ] as string[][],

  // MCP
  tEyebrow: "MCP Tools",
  tTitle: ["Eight Tools,", "One Rule: Do Not Guess"],
  tLead:
    "TravelPass pays through the HashKey HSP Agentic Payment MCP (Streamable HTTP) and implements all eight tools; seven have been exercised live (`estimate_fee` not yet). The argument names are the ones TravelPass sends; the live input schema decides, and `pnpm hsp:discover` prints it. Nothing here builds payment JSON, a token or a payment script.",
  tHead: ["Tool", "Arguments", "What to know"],
  tools: [
    ["`get_chain_config`", "none", "Networks and tokens. Confirm the settlement chain and token before anything else."],
    [
      "`create_order`",
      "`merchant_name`, `pay_to`, `cart_mandate`",
      "Called by the vendor. `merchant_name` is `HSP_MERCHANT_NAME` exactly. Returns `flow_id` and `payment_request_id`.",
    ],
    ["`get_order`", "`flow_id`", "Reads the order back."],
    [
      "`estimate_fee`",
      "`flow_id`, `network` (optional)",
      "An optional fee estimate. The live schema is authoritative.",
    ],
    [
      "`prepare_payment`",
      "`flow_id`, `payer`, `protocol`",
      "Returns the `eip712` to sign, `token_total_raw` and `cart_hash`. Check that the payer's balance covers `token_total_raw` before signing.",
    ],
    [
      "`finalize_payment`",
      "`signature`, `payment_payload`, `payment_mandate_contents`, `cart_hash`",
      "Pass the payload and the mandate contents through unchanged.",
    ],
    ["`submit_payment`", "`payment_mandate_json`", "Only after the second human approval."],
    [
      "`query_payment`",
      "`expected_merchant_name`, and `flow_id` or `payment_request_id`",
      "Poll every 15 s. Stop at `payment-safe`, `payment-finalized` or `payment-failed`: `payment-included` is not success.",
    ],
  ] as string[][],
  tRulesTitle: "The Rules, in Short",
  tRules: [
    "Mock first. Go live only through `hsp:discover`, `hsp:smoke` or `HSP_MODE=mcp`.",
    "Inspect the live tool schemas. Never invent an argument.",
    "Pass `payment_payload`, `payment_mandate_contents` and `payment_mandate_json` through unchanged, and sign the returned `eip712` exactly.",
    "`merchant_name` and `expected_merchant_name` are `HSP_MERCHANT_NAME`, exactly.",
    "A human approves before signing and again before submitting. Nothing answers an approval for them.",
    "Verify the payment on-chain yourself: `attribution_verified` can be true even when nothing was paid.",
  ],
  tTitleClient: "The adapter's surface",

  // Mandate
  dEyebrow: "Mandate",
  dTitle: ["The Authority Travels", "with the Payment"],
  dLead:
    "A mandate says what the principal lets an agent do: purposes, limits, assets, jurisdictions and an expiry, signed with EIP-712 by the principal's own key. It travels inside the Travel Rule envelope, and both institutions verify it before the payer signs.",
  dTitleTypes: "Mandate types",
  dTitleJson: "A signed mandate (the demo's, fictional)",
  dTitleUse: "Sign and check",
  dChecksTitle: "What `checkAuthority` Checks",
  dChecksHead: ["Check", "If it fails"],
  dChecks: [
    ["The signature recovers to `principalSigner`", "`AUTHORITY_INVALID`"],
    ["The mandate was issued to this agent", "`AUTHORITY_INVALID`"],
    ["Now is between `validFrom` and `expiresAt`", "`AUTHORITY_INVALID`"],
    ["The purpose is in `purposes`", "`MANDATE_EXCEEDED`"],
    ["The settlement asset (chain and token) is in `assets`", "`MANDATE_EXCEEDED`"],
    ["Every counterparty jurisdiction is in `allowedJurisdictions`", "`MANDATE_EXCEEDED`"],
    ["The amount is within `maxPerPaymentUsd`, or a recorded one-time step-up covers it", "`MANDATE_EXCEEDED`"],
    ["Today's spending plus this payment is within `dailyBudgetUsd`", "`MANDATE_EXCEEDED`"],
  ] as string[][],

  // API
  aEyebrow: "Node API",
  aTitle: ["The Node's", "HTTP Surface"],
  aLead:
    "The reference node (`services/node`, Express) serves everything this app shows. Most reads are open; reconciliation, the regulator log and the writes that decide something need a token in live mode.",
  aHead: ["Method and path", "What it does"],
  api: [
    ["`GET /health`", "Liveness, modes, chain ids and HSP health."],
    ["`GET /api/world`", "Institutions, principals and agents, with their live registry status."],
    [
      "`POST /api/flows`",
      "Starts a scenario (`APPROVER_TOKEN` in live mode): `{ scenario, goal? }` with `scenario` one of `S1`, `S2`, `S3`, `S5`, `S5b` and `goal` up to 200 characters; any other field is refused with 400. An optional `Idempotency-Key` header makes a retry return the same flow. Returns `{ flowId, flowIds }`; `S5b` starts four flows in a row and adds `groupId`. S4 (a freeze, then S1) and S6 (a regulator opening) are done with the endpoints below, not started here.",
    ],
    ["`GET /api/flows`, `GET /api/flows/:id`", "Lists flows, or one flow in detail."],
    [
      "`GET /api/flows/:id/events`, `GET /api/events`",
      "A server-sent event stream of one flow's events, or of every flow's.",
    ],
    [
      "`GET /api/flows/:id/reconcile?fromBlock=`",
      "Read-only reconciliation of a flow against the settlement chain (`APPROVER_TOKEN` in live mode). It reports evidence and never submits a replacement payment.",
    ],
    [
      "`POST /api/v1/payment-intents`",
      "Submits an institution's payment intent (`APPROVER_TOKEN` in live mode): exactly `{ vendor, sku, purpose, maxUsd, reference }` for a registered vendor's catalogue item, with a required `Idempotency-Key`. A payee or amount field is refused with 400. The vendor's own quote sets the price, and TravelPass refuses above `maxUsd`. Every clearance, consent, signer and approval control still applies. Returns `{ intentId, statusUrl }`.",
    ],
    [
      "`GET /api/v1/payment-intents/:id`",
      "The intent's decision (`pending`, `settled`, `refused` or `failed`), reason, the deciding institution's policy-bound decision record, and payment, delivery and dispute as separate states, with proof and reconcile links.",
    ],
    ["`GET /api/approvals?status=pending`", "The approvals that wait for a person."],
    ["`POST /api/approvals/:id/approve`, `/decline`", "A human decision (`APPROVER_TOKEN` in live mode)."],
    [
      "`POST /api/institutions/:id/agents/:address/status`",
      "Freezes or unfreezes an agent (`ADMIN_TOKEN`). The response includes the freeze transaction and its block time.",
    ],
    ["`GET /api/records`, `GET /api/records/:recordId`", "Ledger records, read from the chain."],
    [
      "`POST /api/regulator/open`",
      "`{ recordId }` (`REGULATOR_TOKEN`): the integrity checks and the decrypted view of one record. The access is logged.",
    ],
    ["`GET /api/regulator/log`", "The access log of the regulator view (`REGULATOR_TOKEN` in live mode)."],
    ["`GET /api/proof`", "The proof summary the Proof page shows."],
    [
      "`GET /api/proof/bundles/:flowId`",
      "The portable proof bundle of a finished flow, for `#/verify` or the independent verifier. It answers 409 when the consent-bound bundle cannot be built.",
    ],
    [
      "`POST /api/authorities/current/withdraw`",
      "`{ mandateId }` (`APPROVER_TOKEN` in live mode): a human withdraws the current mandate. Controlled signers then refuse; signatures already issued to HSP are not cancelled.",
    ],
    ["`/a2a/agents/:agentId/*`, `/a2a/institutions/:institutionId/*`", "The A2A servers and their Agent Cards."],
  ] as string[][],

  keepGoing: "Keep Going",
  keepLead: "See the words these pages use, or read what is real and what is simulated.",
  linkStatuses: "Statuses and Use Cases",
  linkTrust: "Trust and Limits",
  linkProof: "Open Proof",
};

const ko: typeof en = {
  sceneLabel: "개발자",
  h1: ["결제하기 전에 검증받는", "에이전트를 만드세요"],
  sub: "에이전트 카드, HSP 도구, 서명된 위임장. 모든 예제는 이 저장소에서 가져왔습니다.",
  ctaPrimary: "빠른 시작 보기",
  ctaSecondary: "샌드박스 체험",
  cardA: { title: "빠른 시작", line: "샌드박스 실행", command: "pnpm demo", needs: "Node 22.12+, pnpm 10, Foundry" },
  cardB: {
    title: "A2A, 메시지 네 개",
    bubbles: [
      "`request`: 송금 측 기관이 봉인된 트래블룰 데이터와 서명된 위임장을 보냅니다.",
      "`response`: 수취 측 기관이 자체 봉인 데이터와 스크리닝 결과로 답합니다.",
      "`confirm`: 송금 측이 상대의 답을 받은 뒤 확인서와 서명을 보냅니다.",
      "`accepted`: 수취 측은 모든 해시를 다시 계산한 뒤에만 서명합니다.",
    ],
    steps: ["request", "response", "confirm", "accepted"],
    stepsLabel: "메시지 선택",
    tools: "섹션으로 이동",
  },

  indexLabel: "이 페이지의 내용",
  sections: [
    { id: "quickstart", label: "빠른 시작" },
    { id: "agent-card", label: "에이전트 카드" },
    { id: "messages", label: "A2A 메시지" },
    { id: "mcp", label: "MCP 도구" },
    { id: "mandate", label: "위임장" },
    { id: "api", label: "노드 API" },
  ],

  qEyebrow: "빠른 시작",
  qTitle: ["명령 세 개로", "실행하세요"],
  qLead:
    "샌드박스는 로컬 체인을 띄우고 컨트랙트를 배포·초기화한 뒤, 모의 결제망이 있는 앱을 제공합니다. HSP 계정은 필요하지 않습니다.",
  qNeeds: "Node 22.12 이상, pnpm 10(`corepack enable`), 그리고 PATH에 Foundry의 `anvil`이 필요합니다.",
  qTitleRun: "샌드박스 실행",
  qTitleChecks: "검사 실행",
  qLiveTitle: "라이브 모드",
  qLive:
    "라이브 모드는 공개 IP가 HSP 운영팀의 허용 목록에 있는 기기에서만 실행됩니다. 모든 결제는 서명 전과 제출 전에 사람이 승인하며, 에이전트는 지갑에 자금을 넣지 않고, 토큰 승인을 하지 않고, 결제 페이로드를 직접 만들지 않습니다.",
  qTitleLive: "라이브 모드(허용된 서버)",

  cEyebrow: "에이전트 카드",
  cTitle: ["모든 에이전트가", "자신을 밝힙니다"],
  cLead:
    "각 에이전트와 각 기관 노드는 A2A v1.0 에이전트 카드를 제공합니다. 카드에는 TravelPass 확장(기관, 에이전트 주소, 상태를 담은 레지스트리)과 x402 확장(결제 데이터는 에이전트가 아니라 HSP에서 옵니다)이 적혀 있습니다.",
  cFacts: [
    [
      "에이전트",
      "`/a2a/agents/<agentId>/.well-known/agent-card.json`, ID는 `procurement`, `kowloon`, `shadow`, `busan`입니다.",
    ],
    [
      "기관 노드",
      "`/a2a/institutions/<institutionId>/.well-known/agent-card.json`, ID는 `HANGANG-KR`, `HARBOUR-HK`입니다.",
    ],
    [
      "TravelPass 확장",
      '`required: true`이며 `institutionId`, `agentAddress`, `registry`(`chainId`와 `address`), `travelRuleThresholdUsd: "0"`, `kya: true`를 담습니다.',
    ],
    [
      "서명",
      "`securitySchemes`는 비어 있고 `signatures`는 `[]`입니다. 데모의 카드는 공개되어 있고 서명되지 않았습니다.",
    ],
    [
      "신뢰할 수 없는 글",
      "카드의 글은 데이터이며 지시가 아닙니다. 이 앱은 일반 텍스트로만 보여 주고, 그 안의 어떤 것도 따르거나 실행하지 않습니다.",
    ],
  ],
  cTitleFetch: "카드 가져오기",
  cTitleClient: "클라이언트로 찾아보기",
  cTitleJson: "에이전트 카드: Kowloon Data Labs agent (가상)",
  cNote: "<꺾쇠> 안의 값은 배포마다 다릅니다. 31337은 로컬 anvil 체인이고, HSK 테스트넷은 133, HSK 메인넷은 177입니다.",

  mEyebrow: "A2A 메시지",
  mTitle: ["대화는 두 가지,", "결제마다 하나씩"],
  mLead:
    "에이전트끼리, 기관끼리 대화하며 모두 네임스페이스가 붙은 메타데이터를 가진 A2A 메시지입니다. 결제 데이터는 항상 HSP에서 오고 그대로 전달됩니다. 에이전트는 상대방의 개인정보를 보지 못하고, 기관만 봅니다.",
  mAgentsTitle: "에이전트 간",
  mAgentsHead: ["단계", "방향", "작업 상태", "메타데이터"],
  mAgents: [
    ["견적", "지급인에서 판매자로", "-", "`travelpass.intent: { sku, maxUsd }`"],
    [
      "조건",
      "판매자에서 지급인으로",
      "`input-required`",
      '`hsp.order`, `x402.payment.status: "payment-required"`, `travelpass.requirements`',
    ],
    [
      "사전 승인",
      "지급인에서 판매자로",
      "-",
      '`travelpass.status: "tr-cleared"`, `travelpass.recordId`, `travelpass.ledgerTx`',
    ],
    [
      "결제",
      "지급인에서 판매자로",
      "`working`",
      '`x402.payment.status: "payment-submitted"`, `hsp.payment`, `travelpass.recordId`',
    ],
    [
      "납품",
      "판매자에서 지급인으로",
      "`completed`",
      '`x402.payment.status: "payment-completed"`, `x402.payment.receipts`, 그리고 데이터셋 산출물',
    ],
    [
      "거절",
      "양쪽 모두",
      "`failed`",
      '`x402.payment.status: "payment-rejected"` 또는 `"payment-failed"`, `travelpass.reasonCode`',
    ],
  ],
  mInstTitle: "기관 간",
  mInstLead: "`recordId`마다 A2A 작업 하나, `travelpass.tr.phase`와 `travelpass.tr.payload`를 씁니다.",
  mInstHead: ["단계", "보내는 쪽에서 받는 쪽", "페이로드"],
  mInst: [
    ["`request`", "송금 측에서 수취 측으로", "`{ recordId, draft, originatorEnvelope }`"],
    ["`response`", "수취 측에서 송금 측으로", "`{ recordId, beneficiaryEnvelope, beneficiaryScreening }`"],
    ["`rejected`", "수취 측에서 송금 측으로", "`{ recordId, reasonCode, beneficiaryScreening }`, 개인정보 없음"],
    ["`confirm`", "송금 측에서 수취 측으로", "`{ recordId, attestation, originatorSignature, originatorScreening }`"],
    ["`accepted`", "수취 측에서 송금 측으로", "`{ recordId, beneficiarySignature }`, 모든 해시를 다시 계산한 뒤에만"],
    ["`abort`", "송금 측에서 수취 측으로", "`{ recordId, reasonCode }`"],
  ],

  tEyebrow: "MCP 도구",
  tTitle: ["도구는 여덟 개,", "규칙은 하나: 추측하지 않기"],
  tLead:
    "TravelPass는 HashKey HSP 에이전트 결제 MCP(Streamable HTTP)로 결제하며 도구 여덟 개를 모두 구현했고, 그중 일곱 개를 실제로 사용했습니다(`estimate_fee`는 아직 없음). 인자 이름은 TravelPass가 보내는 그대로이고, 최종 기준은 실제 입력 스키마이며 `pnpm hsp:discover`가 출력합니다. 여기서는 결제 JSON, 토큰, 결제 스크립트를 직접 만들지 않습니다.",
  tHead: ["도구", "인자", "알아둘 점"],
  tools: [
    ["`get_chain_config`", "없음", "네트워크와 토큰입니다. 무엇보다 먼저 정산 체인과 토큰을 확인하세요."],
    [
      "`create_order`",
      "`merchant_name`, `pay_to`, `cart_mandate`",
      "판매자가 호출합니다. `merchant_name`은 `HSP_MERCHANT_NAME`과 정확히 같아야 합니다. `flow_id`와 `payment_request_id`를 돌려줍니다.",
    ],
    ["`get_order`", "`flow_id`", "주문을 다시 읽습니다."],
    ["`estimate_fee`", "`flow_id`, `network`(선택)", "선택 사항인 수수료 추정입니다. 기준은 실제 스키마입니다."],
    [
      "`prepare_payment`",
      "`flow_id`, `payer`, `protocol`",
      "서명할 `eip712`, `token_total_raw`, `cart_hash`를 돌려줍니다. 서명 전에 지급인의 잔액이 `token_total_raw` 이상인지 확인하세요.",
    ],
    [
      "`finalize_payment`",
      "`signature`, `payment_payload`, `payment_mandate_contents`, `cart_hash`",
      "페이로드와 위임 내용은 그대로 전달하세요.",
    ],
    ["`submit_payment`", "`payment_mandate_json`", "두 번째 사람의 승인 뒤에만 호출합니다."],
    [
      "`query_payment`",
      "`expected_merchant_name`, 그리고 `flow_id` 또는 `payment_request_id`",
      "15초마다 확인합니다. `payment-safe`, `payment-finalized`, `payment-failed`에서 멈추세요. `payment-included`는 성공이 아닙니다.",
    ],
  ],
  tRulesTitle: "규칙 요약",
  tRules: [
    "모의 환경이 먼저입니다. 라이브는 `hsp:discover`, `hsp:smoke`, `HSP_MODE=mcp`로만 실행합니다.",
    "실제 도구 스키마를 확인하세요. 인자를 지어내지 마세요.",
    "`payment_payload`, `payment_mandate_contents`, `payment_mandate_json`은 그대로 전달하고, 돌려받은 `eip712`를 정확히 그대로 서명하세요.",
    "`merchant_name`과 `expected_merchant_name`은 `HSP_MERCHANT_NAME`과 정확히 같아야 합니다.",
    "사람이 서명 전과 제출 전에 승인합니다. 아무것도 사람 대신 승인에 답하지 않습니다.",
    "결제는 온체인에서 직접 검증하세요. 아무것도 결제되지 않았어도 `attribution_verified`가 true일 수 있습니다.",
  ],
  tTitleClient: "어댑터의 인터페이스",

  dEyebrow: "위임장",
  dTitle: ["권한이 결제와", "함께 이동합니다"],
  dLead:
    "위임장은 위임인이 에이전트에게 허락한 일(목적, 한도, 자산, 관할, 만료)을 위임인 본인의 키로 EIP-712 서명한 것입니다. 트래블룰 봉투 안에 담겨 전달되고, 두 기관은 서명하기 전에 이를 검증합니다.",
  dTitleTypes: "위임장 타입",
  dTitleJson: "서명된 위임장(데모의 가상 값)",
  dTitleUse: "서명과 검사",
  dChecksTitle: "`checkAuthority`가 확인하는 것",
  dChecksHead: ["확인", "실패하면"],
  dChecks: [
    ["서명이 `principalSigner`로 복구됩니다", "`AUTHORITY_INVALID`"],
    ["위임장이 이 에이전트에게 발급되었습니다", "`AUTHORITY_INVALID`"],
    ["지금이 `validFrom`과 `expiresAt` 사이입니다", "`AUTHORITY_INVALID`"],
    ["목적이 `purposes`에 있습니다", "`MANDATE_EXCEEDED`"],
    ["정산 자산(체인과 토큰)이 `assets`에 있습니다", "`MANDATE_EXCEEDED`"],
    ["상대의 모든 관할이 `allowedJurisdictions`에 있습니다", "`MANDATE_EXCEEDED`"],
    ["금액이 `maxPerPaymentUsd` 이내이거나, 기록된 1회 추가 승인이 이를 덮습니다", "`MANDATE_EXCEEDED`"],
    ["오늘의 지출에 이번 결제를 더해도 `dailyBudgetUsd` 이내입니다", "`MANDATE_EXCEEDED`"],
  ],

  aEyebrow: "노드 API",
  aTitle: ["노드의", "HTTP 인터페이스"],
  aLead:
    "참조 노드(`services/node`, Express)가 이 앱이 보여 주는 모든 것을 제공합니다. 대부분의 읽기는 열려 있고, 정산 대조·감독기관 열람 기록·무언가를 결정하는 쓰기는 라이브 모드에서 토큰이 필요합니다.",
  aHead: ["메서드와 경로", "하는 일"],
  api: [
    ["`GET /health`", "생존 확인, 모드, 체인 ID, HSP 상태입니다."],
    ["`GET /api/world`", "기관, 위임인, 에이전트와 실시간 레지스트리 상태입니다."],
    [
      "`POST /api/flows`",
      "시나리오를 시작합니다(라이브 모드에서는 `APPROVER_TOKEN`). `{ scenario, goal? }`를 보내며 `scenario`는 `S1`, `S2`, `S3`, `S5`, `S5b` 중 하나, `goal`은 200자 이내입니다. 다른 필드는 400으로 거절됩니다. 선택 헤더 `Idempotency-Key`를 쓰면 재시도가 같은 흐름을 돌려줍니다. `{ flowId, flowIds }`를 돌려주며, `S5b`는 흐름 네 개를 연달아 시작하고 `groupId`를 더합니다. S4(동결 후 S1)와 S6(감독기관 열람)은 이 엔드포인트가 아니라 아래 엔드포인트로 수행합니다.",
    ],
    ["`GET /api/flows`, `GET /api/flows/:id`", "흐름 목록, 또는 흐름 하나의 상세입니다."],
    [
      "`GET /api/flows/:id/events`, `GET /api/events`",
      "흐름 하나, 또는 모든 흐름의 이벤트를 서버 전송 이벤트(SSE) 스트림으로 보냅니다.",
    ],
    [
      "`GET /api/flows/:id/reconcile?fromBlock=`",
      "흐름을 정산 체인과 읽기 전용으로 대조합니다(라이브 모드에서는 `APPROVER_TOKEN`). 증거를 보고할 뿐 대체 결제를 제출하지 않습니다.",
    ],
    [
      "`POST /api/v1/payment-intents`",
      "기관의 결제 의도를 제출합니다(라이브 모드에서는 `APPROVER_TOKEN`). 등록된 판매자 카탈로그 품목에 대해 정확히 `{ vendor, sku, purpose, maxUsd, reference }`만 보내며 `Idempotency-Key` 헤더가 필요합니다. 수취인이나 금액 필드는 400으로 거절됩니다. 가격은 판매자 자신의 견적이 정하고, `maxUsd`를 넘으면 TravelPass가 거절합니다. 모든 승인, 동의, 서명자, 사람 승인 통제가 그대로 적용됩니다. `{ intentId, statusUrl }`를 돌려줍니다.",
    ],
    [
      "`GET /api/v1/payment-intents/:id`",
      "의도의 결정(`pending`, `settled`, `refused`, `failed`), 사유, 결정한 기관의 정책 기반 결정 기록, 그리고 결제·전달·분쟁을 각각 별도 상태로 보여 주며 증명과 대사 링크를 함께 돌려줍니다.",
    ],
    ["`GET /api/approvals?status=pending`", "사람을 기다리는 승인입니다."],
    ["`POST /api/approvals/:id/approve`, `/decline`", "사람의 결정입니다(라이브 모드에서는 `APPROVER_TOKEN`)."],
    [
      "`POST /api/institutions/:id/agents/:address/status`",
      "에이전트를 동결하거나 동결을 풉니다(`ADMIN_TOKEN`). 응답에 동결 트랜잭션과 블록 시각이 들어 있습니다.",
    ],
    ["`GET /api/records`, `GET /api/records/:recordId`", "체인에서 읽은 원장 기록입니다."],
    [
      "`POST /api/regulator/open`",
      "`{ recordId }`(`REGULATOR_TOKEN`): 기록 하나의 무결성 검사와 복호화된 내용입니다. 열람은 기록됩니다.",
    ],
    ["`GET /api/regulator/log`", "감독기관 열람 기록입니다(라이브 모드에서는 `REGULATOR_TOKEN`)."],
    ["`GET /api/proof`", "증빙 페이지가 보여 주는 증빙 요약입니다."],
    [
      "`GET /api/proof/bundles/:flowId`",
      "끝난 흐름의 이동 가능한 증빙 번들로, `#/verify`나 독립 검증기에서 씁니다. 동의에 묶인 증빙을 만들 수 없으면 409로 답합니다.",
    ],
    [
      "`POST /api/authorities/current/withdraw`",
      "`{ mandateId }`(라이브 모드에서는 `APPROVER_TOKEN`): 사람이 현재 위임장을 철회합니다. 이후 통제된 서명 서비스는 거절하며, 이미 HSP에 발급한 서명은 취소되지 않습니다.",
    ],
    ["`/a2a/agents/:agentId/*`, `/a2a/institutions/:institutionId/*`", "A2A 서버와 에이전트 카드입니다."],
  ],

  keepGoing: "이어서 보기",
  keepLead: "이 페이지들이 쓰는 말을 확인하거나, 무엇이 실제이고 무엇이 모의인지 읽어 보세요.",
  linkStatuses: "상태와 활용 사례",
  linkTrust: "신뢰와 한계",
  linkProof: "증빙 보기",
};

export const DV = { en, ko };
