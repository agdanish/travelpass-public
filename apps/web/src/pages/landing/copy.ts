import type { Lang } from "../../i18n";

type Qa = { q: string; a: string; where: string };

export type LandingCopy = {
  /** Labels of the three sections, shown on the rail. */
  rail: [string, string, string];
  intro: {
    promptNote: string;
    prompts: string[];
    feats: [string, string, string, string];
    kicker: string;
    frames: [string, string];
    sub: string;
    scroll: string;
  };
  product: { h2: [string, string]; lede: string; caps: string[] };
  questions: {
    h2: string;
    qa: Qa[];
    role: (k: number) => string;
    tryIt: (where: string) => string;
    tryApp: string;
    prev: string;
    next: string;
  };
};

/** The landing page's text. The six questions are the About page's, with the same answers in short form. */
export const LP: Record<Lang, LandingCopy> = {
  en: {
    rail: ["Intro", "Product", "Questions"],
    intro: {
      promptNote:
        "Example instructions a principal gives an agent: buy a dataset under a signed mandate, send the Travel Rule data encrypted, screen both parties before signing, ask a human to approve before signing and before submitting.",
      prompts: [
        "Buy the Kowloon Data Labs dataset for 1.00 USD under my signed mandate.",
        "Send the Travel Rule data to Harbourline, encrypted for the regulator too.",
        "Screen both parties before the payer signs.",
        "Ask a human to approve before signing and again before submitting.",
      ],
      feats: [
        "Travel Rule (IVMS101)",
        "Signed agent mandate",
        "Screening by both institutions",
        "And two human approvals",
      ],
      kicker: "Agent Payments With Institutional Consent",
      frames: ["Know-Your-Agent", "Travel Rule"],
      sub: "HSP moves the money; TravelPass records delegated authority and institutional consent. Compliance first, then the payment moves.",
      scroll: "Scroll",
    },
    product: {
      h2: ["Compliance First,", "Then It Moves"],
      lede: "Two institutions (fictional here and run by one prototype operator; licensed firms in a real deployment) exchange the Travel Rule data and the principal's signed mandate over A2A. Both screen, both co-sign a pre-clearance on HSK Chain, a human approves twice, and only then HashKey HSP settles, in test USDC on Ethereum Sepolia. TravelPass then checks that settlement on-chain itself.",
      caps: [
        "Signed agent mandate",
        "IVMS101 Travel Rule data",
        "Encrypted A2A envelopes",
        "Screening by both institutions",
        "Co-signed pre-clearance on HSK",
        "Verify-before-sign checks",
        "Two human approvals",
        "HashKey HSP Agentic Payment",
        "On-chain settlement check",
      ],
    },
    questions: {
      h2: "The Six Know-Your-Agent Questions",
      qa: [
        {
          q: "Who is the principal?",
          a: "IVMS101 originator and beneficiary data is exchanged between the two institutions; a principal reference is recorded on HSK Chain.",
          where: "S1 · regulator view",
        },
        {
          q: "What is the agent allowed to do?",
          a: "A principal-signed mandate (purposes, limits, assets, jurisdictions, expiry) travels inside the Travel Rule envelope, and both institutions verify it.",
          where: "S1 · S5 step-up",
        },
        {
          q: "Whose instruction is this?",
          a: "The mandate's hash is committed at clearance; the hash of the human approvals is committed at settlement.",
          where: "Proof",
        },
        {
          q: "Who owns the sanctions hit?",
          a: "Both institutions screen before the payer signs; a refusal is anchored on HSK by the institution that found it.",
          where: "S2",
        },
        {
          q: "What will the agent learn to game?",
          a: "STRUCTURING flags three sub-limit payments to one payee within 120 seconds.",
          where: "S5b",
        },
        {
          q: "How do you take the authority back?",
          a: "Participating controlled signers recheck registry freezes before signing and submission, and time-to-stop is measured. A signature already issued cannot be recalled.",
          where: "S4",
        },
      ],
      role: (k) => `Know-Your-Agent question ${k} of 6`,
      tryIt: (where) => `Try it: ${where}`,
      tryApp: "Try It in the App (Sandbox) ↗",
      prev: "Previous Question",
      next: "Next Question",
    },
  },
  ko: {
    rail: ["소개", "제품", "질문"],
    intro: {
      promptNote:
        "위임인이 에이전트에게 내리는 지시의 예: 서명된 위임장에 따라 데이터셋을 구매하고, 트래블룰 데이터를 암호화해 보내고, 서명하기 전에 양측을 심사하고, 서명 전과 제출 전에 사람의 승인을 받는다.",
      prompts: [
        "서명된 위임장에 따라 Kowloon Data Labs 데이터셋을 1.00 USD에 구매해 줘.",
        "Harbourline에 트래블룰 데이터를 보내되, 규제 당국용으로도 암호화해 줘.",
        "무엇이든 서명하기 전에 양측을 심사해 줘.",
        "서명 전과 제출 전에 사람의 승인을 받아 줘.",
      ],
      feats: ["트래블룰(IVMS101)", "서명된 에이전트 위임장", "두 기관의 심사", "그리고 사람의 두 번 승인"],
      kicker: "기관 동의를 거친 에이전트 결제",
      frames: ["에이전트 신원 확인", "트래블룰"],
      sub: "HSP는 돈을 옮기고, TravelPass는 위임된 권한과 기관의 동의를 기록합니다. 규정 준수가 먼저이고, 결제는 그다음입니다.",
      scroll: "스크롤",
    },
    product: {
      h2: ["먼저 규정 준수,", "그다음 결제"],
      lede: "두 기관(여기서는 가상이며 한 프로토타입 운영자가 운영하고, 실제 배포에서는 인가 기관)이 A2A로 트래블룰 데이터와 위임인이 서명한 위임장을 주고받습니다. 양측이 심사하고, 둘 다 HSK 체인에서 사전 승인에 공동 서명하며, 사람이 두 번 승인한 뒤에야 HashKey HSP가 Ethereum Sepolia의 테스트 USDC로 정산합니다. 그 정산은 TravelPass가 직접 온체인에서 확인합니다.",
      caps: [
        "서명된 에이전트 위임장",
        "IVMS101 트래블룰 데이터",
        "암호화된 A2A 봉투",
        "두 기관의 심사",
        "HSK 사전 승인 공동 서명",
        "서명 전 검증 점검",
        "사람의 두 번 승인",
        "HashKey HSP 에이전트 결제",
        "온체인 정산 확인",
      ],
    },
    questions: {
      h2: "에이전트 신원 확인의 여섯 가지 질문",
      qa: [
        {
          q: "위임인은 누구인가?",
          a: "두 기관이 IVMS101 송신인·수취인 데이터를 주고받고, 위임인 참조는 HSK 체인에 기록됩니다.",
          where: "S1 · 규제 당국 조회",
        },
        {
          q: "에이전트는 무엇을 할 수 있는가?",
          a: "위임인이 서명한 위임장(목적, 한도, 자산, 관할, 만료)이 트래블룰 봉투 안에 담겨 이동하고, 두 기관이 검증합니다.",
          where: "S1 · S5 추가 승인",
        },
        {
          q: "이 지시는 누구의 것인가?",
          a: "위임장의 해시는 사전 승인 시점에, 사람 승인의 해시는 정산 시점에 기록됩니다.",
          where: "증빙",
        },
        {
          q: "제재 대상 적중은 누가 책임지는가?",
          a: "서명하기 전에 두 기관이 모두 심사하며, 거절은 이를 찾아낸 기관이 HSK에 기록합니다.",
          where: "S2",
        },
        {
          q: "에이전트는 무엇을 악용하도록 학습하는가?",
          a: "STRUCTURING은 120초 안에 한 수취인에게 한도 미만 결제 세 건이 이어지면 표시합니다.",
          where: "S5b",
        },
        {
          q: "권한은 어떻게 회수하는가?",
          a: "참여 서명 서비스가 서명·제출 전에 레지스트리 동결 상태를 다시 확인하고, 중단까지 걸린 시간을 측정합니다. 이미 발급한 토큰 서명은 회수할 수 없습니다.",
          where: "S4",
        },
      ],
      role: (k) => `에이전트 신원 확인 질문 ${k} / 6`,
      tryIt: (where) => `체험: ${where}`,
      tryApp: "앱에서 해 보기 (샌드박스) ↗",
      prev: "이전 질문",
      next: "다음 질문",
    },
  },
};
