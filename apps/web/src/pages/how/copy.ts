/** How it works scene and page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. */
const en = {
  sceneLabel: "How TravelPass works",
  h1Label: "How TravelPass Works: Six Questions Every Agent Must Answer",
  canvasLabel: "Rotatable glass cube. Drag to rotate.",
  lines: ["Know", "Your", "Agent"] as [string, string, string],
  tagline: ["Six questions", "every agent"],
  taglineStrong: "must answer.",
  cta: "See the Flow",
  count: "06",
  loading: "Loading model",
  prev: "Previous Question",
  next: "Next Question",
  dotLabel: "Question",
  of: "of",
  eyebrow: "The Flow",
  title: ["Eight Steps from", "Mandate to Receipt"],
  lead: "One sandbox trip, from the principal's signature to the last check. Every step is an event you can watch in the Control Room and read again on the receipt.",
  steps: [
    [
      "The Principal Signs a Mandate",
      "Purposes, limits, assets, jurisdictions and an expiry: what the agent may do, signed by the person who owns it.",
    ],
    [
      "The Agent Discovers and Orders",
      "It reads the vendors' Agent Cards, ranks the offers inside its mandate, and the vendor opens an HSP order with its registered payee.",
    ],
    [
      "The Payer Verifies the Terms",
      "The payee must equal the address registered on HSK and HSP's own copy of the order, and the payer must not be the payee. Any mismatch refuses the payment.",
    ],
    [
      "The Institutions Exchange the Travel Rule",
      "Originator and beneficiary data (IVMS101, Korean profile) and the signed mandate travel in an encrypted envelope between the two institutions.",
    ],
    [
      "Both Screen and Co-Sign",
      "Each institution screens the other principal before the payer signs, then both sign the same attestation.",
    ],
    [
      "The Attestation Is Pre-Cleared on HSK",
      "The co-signed attestation is anchored on HSK Chain before any payment is signed. A refusal is anchored the same way.",
    ],
    [
      "A Human Approves, Twice, and the Payment Is Sent",
      "Once before signing and again before submitting, with every check shown. The payment then goes through HSP.",
    ],
    [
      "TravelPass Verifies, Records and Delivers",
      "It checks the transfer on-chain itself, records the settlement on HSK, and only then is the order delivered.",
    ],
  ],
  stepsAria: "The eight steps",
  actions: "Run it, then check it",
  runIt: "Run It in the Control Room",
  verifyIt: "Verify a Payment",
  readProof: "Read the Proof",
  qEyebrow: "Questions",
  qTitle: ["Six Questions,", "Six Answers"],
  qLead: "Each question is one step of the cube. Every answer is something you can watch happen in the sandbox.",
  questions: [
    [
      "Who is the principal?",
      "IVMS101 originator and beneficiary data is exchanged between the two institutions, and principalRef is on HSK.",
      "S1 · regulator view",
    ],
    [
      "What is the agent allowed to do?",
      "A principal-signed AgentAuthority mandate (purposes, limits, assets, jurisdictions, expiry) travels inside the Travel Rule envelope and both institutions verify it.",
      "S1 · S5 step-up",
    ],
    [
      "Whose instruction is this?",
      "authorityHash is committed at clearance and approvalsHash (the human approvals) at settlement.",
      "Proof",
    ],
    [
      "Who owns the sanctions hit?",
      "Both institutions screen before the payer signs; the institution that finds a hit anchors the refusal on HSK.",
      "S2",
    ],
    [
      "What will the agent learn to game?",
      "STRUCTURING flags three sub-limit payments to one payee within 120 s.",
      "S5b",
    ],
    [
      "How do you take the authority back?",
      "Participating controlled signers recheck registry freezes before signing and submission, and time-to-stop is measured. A signature already issued cannot be recalled.",
      "S4",
    ],
  ] as [string, string, string][],
};

const ko: typeof en = {
  sceneLabel: "TravelPass 작동 방식",
  h1Label: "TravelPass 작동 방식: 모든 에이전트가 답해야 할 여섯 가지 질문",
  canvasLabel: "회전하는 유리 큐브. 끌어서 돌려 보세요.",
  lines: ["Know", "Your", "Agent"],
  tagline: ["에이전트가", "답해야 할"],
  taglineStrong: "여섯 가지 질문.",
  cta: "흐름 보기",
  count: "06",
  loading: "모델 불러오는 중",
  prev: "이전 질문",
  next: "다음 질문",
  dotLabel: "질문",
  of: "/",
  eyebrow: "흐름",
  title: ["위임장에서 영수증까지", "여덟 단계"],
  lead: "위임인의 서명부터 마지막 확인까지, 샌드박스에서 한 번의 거래가 지나가는 길입니다. 모든 단계는 컨트롤 룸에서 지켜볼 수 있고 영수증에서 다시 읽을 수 있는 이벤트입니다.",
  steps: [
    [
      "위임인이 위임장에 서명합니다",
      "목적, 한도, 자산, 관할, 만료 시각. 에이전트가 할 수 있는 일을 그 주인이 서명합니다.",
    ],
    [
      "에이전트가 찾아서 주문합니다",
      "판매자의 에이전트 카드를 읽고 위임 범위 안에서 제안을 고르면, 판매자가 등록된 수취인으로 HSP 주문을 만듭니다.",
    ],
    [
      "지급인이 조건을 검증합니다",
      "수취인은 HSK에 등록된 주소와 HSP가 가진 주문 사본에 일치해야 하고, 지급인이 수취인이어서는 안 됩니다. 하나라도 다르면 결제를 거절합니다.",
    ],
    [
      "두 기관이 트래블룰을 주고받습니다",
      "송신인과 수취인 정보(IVMS101, 한국 프로필)와 서명된 위임장이 암호화된 봉투에 담겨 두 기관 사이를 오갑니다.",
    ],
    [
      "양쪽이 심사하고 공동 서명합니다",
      "서명 전에 각 기관이 상대편 당사자를 심사하고, 이어서 같은 사전 승인에 둘 다 서명합니다.",
    ],
    [
      "사전 승인을 HSK에 기록합니다",
      "공동 서명된 사전 승인이 결제 서명 전에 HSK 체인에 기록됩니다. 거절도 같은 방식으로 기록됩니다.",
    ],
    [
      "사람이 두 번 승인하고 결제가 전송됩니다",
      "서명 전에 한 번, 제출 전에 한 번, 모든 검사 결과를 보여 줍니다. 그다음 HSP를 통해 결제됩니다.",
    ],
    [
      "TravelPass가 검증하고 기록하고 전달합니다",
      "이체를 온체인에서 직접 확인하고, HSK에 정산을 기록한 뒤에야 주문이 전달됩니다.",
    ],
  ],
  stepsAria: "여덟 단계",
  actions: "실행하고, 확인하세요",
  runIt: "컨트롤 룸에서 실행",
  verifyIt: "결제 검증",
  readProof: "증빙 보기",
  qEyebrow: "질문",
  qTitle: ["여섯 가지 질문,", "여섯 가지 답"],
  qLead: "질문 하나가 큐브의 한 단계입니다. 모든 답은 샌드박스에서 직접 확인할 수 있습니다.",
  questions: [
    [
      "위임인은 누구인가요?",
      "두 기관이 IVMS101 송신인·수취인 정보를 주고받고, principalRef가 HSK에 기록됩니다.",
      "S1 · 규제 당국 조회",
    ],
    [
      "에이전트는 무엇을 할 수 있나요?",
      "위임인이 서명한 AgentAuthority 위임장(목적, 한도, 자산, 관할, 만료)이 트래블룰 봉투 안에 담겨 이동하고, 두 기관이 검증합니다.",
      "S1 · S5 추가 승인",
    ],
    [
      "누구의 지시인가요?",
      "사전 승인 시점에 authorityHash를, 정산 시점에 approvalsHash(사람의 승인)를 기록합니다.",
      "증빙",
    ],
    [
      "제재 적중의 책임은 누구에게 있나요?",
      "서명 전에 두 기관이 모두 심사하고, 적중을 찾은 기관이 거절을 HSK에 기록합니다.",
      "S2",
    ],
    [
      "에이전트가 악용하려는 것은 무엇인가요?",
      "STRUCTURING은 120초 안에 한 수취인에게 한도 미만 결제 3건이 이어지면 표시합니다.",
      "S5b",
    ],
    [
      "권한은 어떻게 회수하나요?",
      "참여 서명 서비스는 서명·제출 전에 레지스트리 동결 상태를 다시 확인하고, 중단까지 걸린 시간을 측정합니다. 이미 발급한 토큰 서명은 회수할 수 없습니다.",
      "S4",
    ],
  ],
};

export const HW = { en, ko };
