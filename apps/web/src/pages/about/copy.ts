/**
 * Copy of the About page (/about): the scene on top (template "Targo Hero + About") and the page that was here before it, below.
 * The English of the old page is kept word for word (the e2e test pins its heading); the Korean is a draft
 * (docs/design/ko-review.md), except the lede, which was already translated. Nothing here is legal advice.
 */
export type Lang = "en" | "ko";

/** A staircase of short lines: the lines from `from` on are indented, and the line `accent` is set in the accent colour. */
export type Stairs = { lines: string[]; from: number; accent: number };

export type AboutCopy = {
  sceneLabel: string;
  hero: Stairs & { name: string; cta: string };
  about: Stairs & { text: string; cta: string };

  counters: { eyebrow: string; title: [string, string]; lead: string };
  intro: {
    eyebrow: string;
    title: [string, string, string];
    lede: string;
    rule: string;
    proof: string;
    buidl: string;
    source: string;
  };
  questions: {
    title: string;
    label: string;
    heads: [string, string, string];
    rows: [string, string, string][];
  };
  how: { title: string; steps: string[] };
  fresh: { title: string; aspect: string; typical: string; ours: string; rows: [string, string, string][] };
  roadmap: { title: string; items: [string, string][] };
  scope: { title: string; text: string };
  keep: { title: string; lead: string };
};

export const AB: Record<Lang, AboutCopy> = {
  en: {
    sceneLabel: "Introduction",
    hero: {
      name: "Know your agent before it pays",
      lines: ["Know", "your", "agent", "before", "it", "pays"],
      from: 3,
      accent: 5,
      cta: "Run the Sandbox",
    },
    about: {
      lines: ["About", "TravelPass"],
      from: 1,
      accent: 1,
      text: "Before one AI agent pays another, TravelPass checks who stands behind each of them. The two institutions swap encrypted Travel Rule data and screen the payment, a human approves twice, HSP settles test USDC on Ethereum Sepolia, and the evidence is anchored on HSK Chain. Sandbox first, then recorded runs on HSK Chain mainnet and testnet. All institutions and companies are fictional.",
      cta: "See the Proof",
    },

    counters: {
      eyebrow: "From the Proof Snapshot",
      title: ["What the node", "has recorded"],
      lead: "Every number here is read from the proof snapshot, never typed in. A missing value says unavailable.",
    },
    intro: {
      eyebrow: "HSK Chain Horizon Hackathon · Seoul · Track 2",
      title: ["TravelPass: The ", "Know-Your-Agent", " Travel Rule for HSP"],
      lede: "When an AI agent acting for a client of one licensed institution pays an agent acting for a client of another, TravelPass carries the principal's signed mandate together with the Travel Rule data between the two institutions, screens both sides, gets a human's approval twice, pays through HashKey's HSP, and anchors every decision on HSK Chain.",
      rule: "HSP moves the money; TravelPass records delegated authority and institutional consent. Korea's Travel Rule is set to cover every transfer between registered exchanges with no minimum amount from February 2027 (approved; enforcement pending). Agent micro-payments between institutions would then be in scope.",
      proof: "Proof on HSK Chain",
      buidl: "DoraHacks BUIDL",
      source: "Source",
    },
    questions: {
      title: "The six Know-Your-Agent questions, and where to see each answer",
      label: "The Six Know-Your-Agent Questions",
      heads: ["Question", "Answer", "Where to See It"],
      rows: [
        [
          "Who is the principal?",
          "IVMS101 originator/beneficiary data exchanged between the two institutions; principalRef on HSK",
          "S1 · regulator view",
        ],
        [
          "What is the agent allowed to do?",
          "A principal-signed AgentAuthority mandate (purposes, limits, assets, jurisdictions, expiry) travels inside the Travel Rule envelope; both institutions verify it",
          "S1 · S5 step-up",
        ],
        [
          "Whose instruction is this?",
          "authorityHash committed at clearance; approvalsHash (the human approvals) committed at settlement",
          "Proof",
        ],
        [
          "Who owns the sanctions hit?",
          "Both institutions screen before the payer signs; refusals are anchored on HSK by the institution that found them",
          "S2",
        ],
        [
          "What will the agent learn to game?",
          "STRUCTURING flags three sub-limit payments to one payee within 120 s",
          "S5b",
        ],
        [
          "How do you take the authority back?",
          "Participating controlled signers recheck registry freezes before signing and submission; time-to-stop is measured. A signature already issued cannot be recalled",
          "S4",
        ],
      ],
    },
    how: {
      title: "How It Works",
      steps: [
        "The AI proposes (plans, ranks, explains). Deterministic code decides. A human approves twice.",
        "Vendor agent creates the HSP order with its registered address; the payer verifies it against HSK and HSP's own copy.",
        "Hangang (KR) and Harbourline (HK) exchange IVMS101 + the signed mandate over A2A, encrypted for the counterparty, the regulator and themselves.",
        "Both screen; both co-sign an EIP-712 attestation; ComplianceLedger.attest() pre-clears the payment on HSK Chain.",
        "HSP prepare → verify-before-sign (10 checks) → approval → sign → finalize → approval → submit → poll every 15 s.",
        "TravelPass verifies the transfer on-chain itself, records the settlement on HSK, and the vendor delivers.",
      ],
    },
    fresh: {
      title: "What Is New",
      aspect: "Aspect",
      typical: "Existing building blocks",
      ours: "TravelPass",
      rows: [
        ["Who is checked", "counterparty checks already exist", "both principals, by both institutions"],
        [
          "Agent authority travels with the payment",
          "delegation and binding exist in AP2",
          "yes, a signed mandate inside the encrypted Travel Rule envelope",
        ],
        [
          "Payment rail",
          "varies",
          "HashKey HSP Agentic Payment (implements all 8 tools of the official guide; 7 used live)",
        ],
        ["Revocation", "custody-specific controls", "registry status rechecked at controlled signing and submission"],
        ["Machine-speed structuring", "existing AML/risk engines", "fictional demonstration policy"],
        [
          "Regulator View",
          "different access models",
          "selected-record API, integrity checked; shared regulator key has broader access",
        ],
      ],
    },
    roadmap: {
      title: "Roadmap",
      items: [
        [
          "30 Days",
          "Pilot with one KR and one HK institution sandbox · signed Agent Cards (JWS) · NexaID zkTLS KYC proofs for principals · public A2A extension spec",
        ],
        [
          "60 Days",
          "Bridges to existing Travel Rule networks (IVMS101 over TRP/TRISA-style transports) · per-supervisor selective-disclosure keys · HSK mainnet settlement once HSP offers it",
        ],
        [
          "90 Days",
          "Security audit of the contracts · KRW-stablecoin readiness for the Feb-2027 zero-threshold rule · institution onboarding kit",
        ],
      ],
    },
    scope: {
      title: "Honest Scope",
      text: "Prototype and reference design: not legal compliance, not audited, not a licensed service. Institutions, companies, people, KYC records and watch-lists are fictional, and one prototype operator runs both institutions as separate processes with their own keys. HSP payments run in HSP's QA environment and move test USDC on Ethereum Sepolia (organizer Q&A Q30). HSK Chain records clearances, countersigned settlements and refusals; it does not move the money. The contracts run on HSK Chain mainnet (chain 177, recorded runs on 2 December 2026) and testnet (chain 133). The public demo site replays the sandbox engine in the browser. No custody of user funds, no token. KRW amounts are indicative display only.",
    },
    keep: {
      title: "Keep Going",
      lead: "Open the evidence, read where the limits are, or follow one payment from mandate to receipt.",
    },
  },

  ko: {
    sceneLabel: "개요",
    hero: {
      name: "결제 전에 에이전트 신원을 먼저 확인",
      lines: ["결제", "전에", "에이전트", "신원을", "먼저", "확인"],
      from: 3,
      accent: 5,
      cta: "샌드박스 실행",
    },
    about: {
      lines: ["TravelPass", "소개"],
      from: 1,
      accent: 0,
      text: "AI 에이전트가 다른 에이전트에게 결제하기 전에, TravelPass는 각 에이전트 뒤에 누가 있는지 확인합니다. 두 기관이 암호화된 트래블룰 데이터를 주고받으며 결제를 심사하고, 사람이 두 번 승인하면 HSP가 Ethereum Sepolia의 테스트 USDC로 정산하고, 증빙은 HSK 체인에 기록됩니다. 먼저 샌드박스에서, 그다음 HSK 체인 메인넷과 테스트넷에서 기록된 실행으로 진행합니다. 모든 기관과 회사는 가상입니다.",
      cta: "증빙 보기",
    },

    counters: {
      eyebrow: "증빙 스냅샷에서",
      title: ["노드가", "기록한 내용"],
      lead: "여기 있는 모든 숫자는 증빙 스냅샷에서 읽어 오며 손으로 입력하지 않습니다. 없는 값은 확인 불가로 표시합니다.",
    },
    intro: {
      eyebrow: "HSK Chain Horizon Hackathon · 서울 · 트랙 2",
      title: ["TravelPass: HSP를 위한 ", "에이전트 신원 확인(Know-Your-Agent)", " 트래블룰"],
      lede: "AI 에이전트가 다른 기관 고객의 에이전트에게 결제할 때, TravelPass는 위임인이 서명한 위임장과 트래블룰 정보를 두 기관 사이에 전달하고, 양측을 심사하고, 사람의 승인을 두 번 받은 뒤 HashKey HSP로 결제하며, 모든 결정을 HSK 체인에 기록합니다.",
      rule: "HSP는 돈을 옮기고, TravelPass는 위임된 권한과 기관의 동의를 기록합니다. 한국의 트래블룰은 2027년 2월부터 등록 거래소 간 모든 이체에 최소 금액 없이 적용될 예정입니다(승인됨, 시행 대기 중). 그러면 기관 사이의 에이전트 소액 결제도 적용 대상이 됩니다.",
      proof: "HSK 체인의 증빙",
      buidl: "DoraHacks BUIDL",
      source: "소스 코드",
    },
    questions: {
      title: "에이전트 신원 확인의 여섯 가지 질문과 각 답을 볼 수 있는 곳",
      label: "에이전트 신원 확인의 여섯 가지 질문",
      heads: ["질문", "답", "확인할 수 있는 곳"],
      rows: [
        [
          "위임인은 누구인가?",
          "두 기관이 주고받는 IVMS101 송신인·수취인 데이터와 HSK의 principalRef",
          "S1 · 규제 당국 조회",
        ],
        [
          "에이전트는 무엇을 할 수 있는가?",
          "위임인이 서명한 AgentAuthority 위임장(목적, 한도, 자산, 관할, 만료)이 트래블룰 봉투 안에 담겨 이동하고, 두 기관이 검증합니다.",
          "S1 · S5 추가 승인",
        ],
        [
          "이 지시는 누구의 것인가?",
          "사전 승인 시점에 authorityHash를, 정산 시점에 approvalsHash(사람의 승인)를 기록합니다",
          "증빙",
        ],
        [
          "제재 대상 적중은 누가 책임지는가?",
          "서명하기 전에 두 기관이 모두 심사하며, 거절은 이를 찾아낸 기관이 HSK에 기록합니다",
          "S2",
        ],
        [
          "에이전트는 무엇을 악용하도록 학습하는가?",
          "STRUCTURING은 120초 안에 한 수취인에게 한도 미만 결제 세 건이 이어지면 표시합니다",
          "S5b",
        ],
        [
          "권한은 어떻게 회수하는가?",
          "참여 서명 서비스가 서명·제출 전에 레지스트리 동결 상태를 다시 확인하고, 중단까지 걸린 시간을 측정합니다. 이미 발급한 토큰 서명은 회수할 수 없습니다",
          "S4",
        ],
      ],
    },
    how: {
      title: "작동 방식",
      steps: [
        "AI는 제안하고(계획, 순위, 설명) 결정은 결정론적 코드가 하며, 사람이 두 번 승인합니다.",
        "판매자 에이전트가 등록된 주소로 HSP 주문을 만들고, 지급인은 이를 HSK와 HSP가 가진 사본에 대조해 검증합니다.",
        "Hangang(KR)과 Harbourline(HK)이 A2A로 IVMS101과 서명된 위임장을 주고받으며, 상대 기관, 규제 당국, 자기 자신을 위해 암호화합니다.",
        "두 기관이 모두 심사하고 EIP-712 증명에 공동 서명하며, ComplianceLedger.attest()가 HSK 체인에서 결제를 사전 승인합니다.",
        "HSP prepare → 서명 전 검증(10개 검사) → 승인 → 서명 → finalize → 승인 → 제출 → 15초마다 조회.",
        "TravelPass가 이체를 직접 온체인에서 검증하고 HSK에 정산을 기록하며, 그다음 판매자가 상품을 전달합니다.",
      ],
    },
    fresh: {
      title: "무엇이 새로운가",
      aspect: "항목",
      typical: "기존 구성 요소",
      ours: "TravelPass",
      rows: [
        ["누가 확인되는가", "상대방 확인 기능은 이미 존재", "두 위임인을 두 기관이 모두 확인"],
        ["에이전트 권한이 결제와 함께 이동", "AP2의 위임 및 거래 바인딩", "암호화된 트래블룰 봉투 안의 서명된 위임장"],
        ["결제망", "제각각", "HashKey HSP Agentic Payment (공식 가이드의 도구 8개 구현, 7개 실사용)"],
        ["권한 회수", "커스터디별 통제", "참여 서명 서비스가 서명·제출 단계에서 레지스트리 상태를 확인"],
        ["기계 속도의 쪼개기 결제(structuring)", "기존 AML·리스크 엔진", "가상 시연 정책"],
        ["규제 당국 조회", "다양한 접근 모델", "API는 선택 기록을 확인하지만 공유 키는 다른 기록도 복호화 가능"],
      ],
    },
    roadmap: {
      title: "로드맵",
      items: [
        [
          "30일",
          "KR·HK 기관 샌드박스 각 한 곳과 파일럿 · 서명된 에이전트 카드(JWS) · 위임인용 NexaID zkTLS KYC 증명 · 공개 A2A 확장 명세",
        ],
        [
          "60일",
          "기존 트래블룰 네트워크와의 연동(TRP·TRISA 방식 전송 위의 IVMS101) · 감독 기관별 선택적 공개 키 · HSP가 지원하면 HSK 메인넷 정산",
        ],
        [
          "90일",
          "컨트랙트 보안 감사 · 2027년 2월 시행 예정 무기준 규칙에 대비한 원화 스테이블코인 준비 · 기관 온보딩 키트",
        ],
      ],
    },
    scope: {
      title: "솔직한 범위",
      text: "프로토타입이자 참조 설계이며, 법적 준수가 아니고 감사를 받지 않았으며 인가받은 서비스도 아닙니다. 기관, 회사, 인물, KYC 기록, 감시 목록은 모두 가상이며, 한 프로토타입 운영자가 두 기관을 각자의 키를 가진 별도 프로세스로 운영합니다. HSP 결제는 HSP의 QA 환경에서 실행되며 Ethereum Sepolia의 테스트 USDC를 옮깁니다(주최 측 Q&A 30번). HSK 체인은 사전 승인, 연서된 정산, 거절을 기록할 뿐 돈을 옮기지 않습니다. 컨트랙트는 HSK 체인 메인넷(체인 177, 2026년 12월 2일 실행 기록)과 테스트넷(체인 133)에서 운영됩니다. 공개 데모 사이트는 샌드박스 엔진을 브라우저에서 재생합니다. 사용자 자금을 보관하지 않으며 토큰도 없습니다. 원화 금액은 참고용 표시일 뿐입니다.",
    },
    keep: {
      title: "이어서 보기",
      lead: "증빙을 열어 보거나, 한계가 어디인지 읽거나, 위임장에서 영수증까지 결제 하나를 따라가 보세요.",
    },
  },
};
