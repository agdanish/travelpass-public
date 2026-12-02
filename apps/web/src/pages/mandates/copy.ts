/**
 * Mandates copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. Field names, addresses, hashes, ids and
 * statuses come from the node and are shown as served; only the page's own words are here.
 */
import type { FieldKey, MandateStatus } from "./data";

const en = {
  sceneLabel: "Mandates",
  word: "Mandates",
  lede: ["One signed mandate,", "split into its fields."],
  tabsLabel: "What to copy",
  tabs: { mandate: "Mandate", payment: "Payment", api: "API" },
  apiCmd: "GET /api/world",
  copy: "Copy",
  copied: "Copied",
  unavailable: "unavailable",
  cmdMandate: "the signed mandate, as JSON",
  cmdPayment: "the latest payment's fields, as JSON",
  fieldsLabel: "The six fields",
  statusLabel: { valid: "Valid", notYet: "Not yet valid", expired: "Expired" } as Record<MandateStatus, string>,
  fields: {
    payee: {
      name: "Payee",
      what: "Who gets the money: the `pay_to` of the HSP order, the vendor's own registered address. Verify-before-sign matches it to the HSK registry before anything is signed.",
      from: "order.payTo",
    },
    limit: {
      name: "Limit",
      what: "The most the agent may pay at once and in a day. Above the per-payment limit a person must approve a one-time step-up.",
      from: "maxPerPaymentUsd · dailyBudgetUsd",
    },
    expiry: {
      name: "Expiry",
      what: "When the mandate stops working, and when the HSP quote for one payment stops being valid: a payment is refused or re-quoted after either.",
      from: "expiresAt · quoteExpiresAt",
    },
    nonce: {
      name: "Nonce",
      what: "A 32-byte number in the payment authorization that can be used only once: the node refuses to submit the same one twice.",
      from: "prepared.nonce",
    },
    signature: {
      name: "Signature",
      what: "The principal's EIP-712 signature over the mandate. It must recover to the principal's own address; the agent's signature on a payment is a different one.",
      from: "signature · principalSigner",
    },
    status: {
      name: "Status",
      what: "Whether the mandate can be used now (after `validFrom`, before `expiresAt`), and where each payment checked against it stands.",
      from: "validFrom · expiresAt · flow state",
    },
  } as Record<FieldKey, { name: string; what: string; from: string }>,

  consoleEyebrow: "The Mandate on File",
  consoleTitle: ["What the Principal", "Let the Agent Do"],
  consoleLead:
    "A mandate says what the principal lets one agent do: purposes, limits, assets, jurisdictions and a validity window, signed with EIP-712 by the principal's own key. It travels inside the Travel Rule envelope and both institutions verify it before anything is signed.",
  live: "Live from the node",
  recorded: "Recorded Snapshot",
  recordedNote:
    "This is the static site, so no node is running here and there is no mandate to read. Run `pnpm demo` to see the mandate the node holds, field by field.",
  loadError: "The node could not be read, so the mandate is unavailable. Start it with `pnpm demo`.",
  rows: {
    id: "Mandate ID",
    principal: "Principal (Signer)",
    principalRef: "Principal Reference",
    agent: "Agent",
    purposes: "Purposes",
    perPayment: "Per Payment",
    perDay: "Per Day",
    assets: "Assets",
    jurisdictions: "Jurisdictions",
    presence: "Human Presence",
    validFrom: "Valid From",
    expires: "Expires",
    signature: "Signature",
    status: "Status",
  },
  presence: {
    required: "Required: a person approves before signing and again before submitting",
    "not-required": "Not required",
  } as Record<string, string>,
  jsonTitle: "Signed Mandate",
  jsonHint: "Exactly what the node serves at `/api/world`: the authority and its signature.",
  checksTitle: "How It Is Checked",
  checksLead:
    "Before anything is signed, the node recovers the signer from the signature, then checks the agent, the window, the purpose, the asset, the jurisdictions, the per-payment limit (a step-up can lift it once) and the daily budget.",
  checksLink: "Read the Eight Checks",

  usesEyebrow: "Uses",
  usesTitle: ["Payments Checked", "Against It"],
  usesLead:
    "Every payment the node has run, newest first, with the fields of its payment mandate. Pick one to see it as JSON.",
  heads: ["Payment", "Payee", "Limit", "Expiry", "Nonce", "Status"],
  noPayments: "No payment yet. Run a scenario in the Control Room and it appears here.",
  detailTitle: "Selected Payment",
  detailNone: "Pick a payment above.",
  detailSig: "Authorization Signature",
  detailSigNote: "The node keeps only the start of a payment's signature in its log.",
  amount: "Amount",
  stepUp: "one-time step-up",
  jsonPayment: "Payment mandate",
  pick: (id: string) => `Show ${id}`,
  selected: "Shown below",

  fieldsEyebrow: "The Six Fields",
  fieldsTitle: ["What Each Field", "Is For"],
  fieldsLead:
    "The six colours of the light above are these six fields. Each card says what a field means and where it comes from.",
  fromLabel: "Comes From",
  valueLabel: "Now",

  keepGoing: "Keep Going",
  keepLead: "Read the code behind the mandate, check one payment on its own, or see the agent it was issued to.",
  linkDevelopers: "Developers: The Mandate",
  linkVerify: "Verify a Payment",
  linkAgents: "Agent Registry",
};

const ko: typeof en = {
  sceneLabel: "위임장",
  word: "위임장",
  lede: ["서명된 위임장 하나가", "여러 필드로 나뉩니다."],
  tabsLabel: "복사할 대상",
  tabs: { mandate: "위임장", payment: "결제", api: "API" },
  apiCmd: "GET /api/world",
  copy: "복사",
  copied: "복사됨",
  unavailable: "확인 불가",
  cmdMandate: "서명된 위임장(JSON)",
  cmdPayment: "최근 결제의 필드(JSON)",
  fieldsLabel: "여섯 개의 필드",
  statusLabel: { valid: "유효", notYet: "아직 유효하지 않음", expired: "만료" },
  fields: {
    payee: {
      name: "수취인",
      what: "대금을 받는 곳입니다. HSP 주문의 `pay_to`, 곧 판매자가 등록한 자기 주소입니다. 서명하기 전에 검증 단계가 HSK 레지스트리와 대조합니다.",
      from: "order.payTo",
    },
    limit: {
      name: "한도",
      what: "에이전트가 한 번에, 그리고 하루에 결제할 수 있는 최대 금액입니다. 건당 한도를 넘으면 사람이 일회성 추가 승인을 해야 합니다.",
      from: "maxPerPaymentUsd · dailyBudgetUsd",
    },
    expiry: {
      name: "만료",
      what: "위임장이 효력을 잃는 시점과, 결제 한 건의 HSP 견적이 효력을 잃는 시점입니다. 둘 중 하나가 지나면 결제는 거절되거나 다시 견적을 받습니다.",
      from: "expiresAt · quoteExpiresAt",
    },
    nonce: {
      name: "논스",
      what: "결제 승인에 들어 있는 32바이트 숫자로, 한 번만 쓸 수 있습니다. 노드는 같은 것을 두 번 제출하지 않습니다.",
      from: "prepared.nonce",
    },
    signature: {
      name: "서명",
      what: "위임장에 대한 위임인의 EIP-712 서명입니다. 위임인 본인의 주소로 복구되어야 하며, 결제에 하는 에이전트의 서명과는 다른 것입니다.",
      from: "signature · principalSigner",
    },
    status: {
      name: "상태",
      what: "위임장을 지금 쓸 수 있는지(`validFrom` 이후, `expiresAt` 이전), 그리고 이 위임장으로 검사한 각 결제가 어디까지 왔는지입니다.",
      from: "validFrom · expiresAt · 흐름 상태",
    },
  },

  consoleEyebrow: "보관 중인 위임장",
  consoleTitle: ["위임인이 에이전트에게", "허락한 일"],
  consoleLead:
    "위임장은 위임인이 에이전트 하나에게 허락한 일(목적, 한도, 자산, 관할, 유효 기간)을 위임인 본인의 키로 EIP-712 서명한 것입니다. 트래블룰 봉투 안에 담겨 이동하며, 서명하기 전에 두 기관이 검증합니다.",
  live: "노드에서 실시간으로",
  recorded: "기록된 스냅샷",
  recordedNote:
    "정적 사이트라서 여기에는 노드가 실행되지 않으며 읽을 위임장이 없습니다. `pnpm demo`를 실행하면 노드가 가진 위임장을 필드별로 볼 수 있습니다.",
  loadError: "노드를 읽을 수 없어 위임장을 확인할 수 없습니다. `pnpm demo`로 노드를 시작하세요.",
  rows: {
    id: "위임장 ID",
    principal: "위임인(서명자)",
    principalRef: "위임인 참조",
    agent: "에이전트",
    purposes: "목적",
    perPayment: "건당",
    perDay: "하루",
    assets: "자산",
    jurisdictions: "관할",
    presence: "사람 참여",
    validFrom: "유효 시작",
    expires: "만료",
    signature: "서명",
    status: "상태",
  },
  presence: { required: "필수: 서명 전과 제출 전에 사람이 승인합니다", "not-required": "필수 아님" },
  jsonTitle: "서명된 위임장",
  jsonHint: "노드가 `/api/world`에서 제공하는 그대로입니다. 권한 내용과 서명입니다.",
  checksTitle: "검증 방법",
  checksLead:
    "서명하기 전에 노드는 서명에서 서명자를 복구한 뒤, 에이전트, 유효 기간, 목적, 자산, 관할, 건당 한도(추가 승인으로 한 번 올릴 수 있음), 하루 예산을 확인합니다.",
  checksLink: "여덟 가지 검사 읽기",

  usesEyebrow: "사용 내역",
  usesTitle: ["이 위임장으로", "검사한 결제"],
  usesLead:
    "노드가 실행한 모든 결제를 최신순으로, 결제 위임의 필드와 함께 보여 줍니다. 하나를 고르면 JSON으로 볼 수 있습니다.",
  heads: ["결제", "수취인", "한도", "만료", "논스", "상태"],
  noPayments: "아직 결제가 없습니다. 컨트롤 룸에서 시나리오를 실행하면 여기에 나타납니다.",
  detailTitle: "선택한 결제",
  detailNone: "위에서 결제를 고르세요.",
  detailSig: "승인 서명",
  detailSigNote: "노드는 결제 서명의 앞부분만 로그에 남깁니다.",
  amount: "금액",
  stepUp: "일회성 추가 승인",
  jsonPayment: "결제 위임",
  pick: (id: string) => `${id} 보기`,
  selected: "아래에 표시 중",

  fieldsEyebrow: "여섯 개의 필드",
  fieldsTitle: ["각 필드는", "무엇을 위한 것인가"],
  fieldsLead: "위 빛의 여섯 가지 색이 바로 이 여섯 필드입니다. 각 카드는 필드의 뜻과 출처를 설명합니다.",
  fromLabel: "출처",
  valueLabel: "현재 값",

  keepGoing: "이어서 보기",
  keepLead: "위임장 뒤의 코드를 읽거나, 결제 하나를 따로 확인하거나, 위임장을 받은 에이전트를 확인하세요.",
  linkDevelopers: "개발자: 위임장",
  linkVerify: "결제 검증",
  linkAgents: "에이전트 레지스트리",
};

export const MD = { en, ko };
