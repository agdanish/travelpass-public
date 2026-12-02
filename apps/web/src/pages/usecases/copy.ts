/**
 * Statuses and use cases: scene and page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md.
 * The facts come from the repo itself: docs/SDD.md section 1.4 (the fictional demo world), 1.5 (scenarios S1, S2, S4, S5) and
 * 1.7 (honest scope), and the status pills the app already shows (apps/web/src/ui.tsx). Nothing here is live data. Entity names
 * stay in English in both languages, as the app shows them. Words in `backticks` are shown as code.
 */
import type { Tone } from "../../ui";

export type StatusId = "cleared" | "refused" | "pending" | "frozen" | "verified" | "simulated" | "real";

export type StatusRow = {
  id: StatusId;
  tone: Tone;
  label: string;
  means: string;
  not: string;
  /** Where the status is shown in the app. */
  where: string;
  path: string;
};

export type UseCase = {
  id: string;
  title: string;
  story: string;
  /** The statuses a person sees, in order. */
  steps: StatusId[];
  note: string;
  link: string;
  path: string;
};

const en = {
  sceneLabel: "Statuses and Use Cases",
  pill: "Real Checks, Fictional Entities",
  h1: ["Seven statuses,", "four stories."],
  sub: [
    "Every screen says what happened with one of seven words.",
    "Read them once here, then watch them work in the demo world.",
  ],
  cta: "See the Statuses",
  chipsLabel: "Jump to a status",
  scrollA: "real",
  scrollB: "simulated",

  legendEyebrow: "Legend",
  legendTitle: ["Seven Words,", "One Meaning Each"],
  legendLead:
    "The same words and colours appear on every page. Each one says what happened, and just as clearly what it does not say.",
  colStatus: "Status",
  colMeans: "What it means",
  colNot: "What it does not mean",
  colWhere: "Where to See It",
  statuses: [
    {
      id: "cleared",
      tone: "cleared",
      label: "Cleared",
      means:
        "Both institutions screened the payment and checked the agent's signed mandate, and the ledger on HSK Chain recorded the pre-clearance.",
      not: "That any money has moved. Payment comes later, after a person approves.",
      where: "Compliance",
      path: "/compliance",
    },
    {
      id: "refused",
      tone: "refused",
      label: "Refused",
      means:
        "A check failed, so the payer signed nothing and nothing was paid. The refusal and its reason code are recorded on-chain.",
      not: "A technical fault. Refusing is the checks doing their job.",
      where: "Control Room",
      path: "/app",
    },
    {
      id: "pending",
      tone: "pending",
      label: "Pending approval",
      means:
        "A person has to decide: before signing, before submitting, or a one-time step-up above the mandate's limit. Nothing moves until they approve.",
      not: "Approved by software. The AI can never approve, sign or submit.",
      where: "Approvals",
      path: "/approvals",
    },
    {
      id: "frozen",
      tone: "frozen",
      label: "Frozen",
      means:
        "A registry freeze stops the next controlled signing/submission check. Previously issued token signatures cannot be recalled by this layer.",
      not: "Deleted or revoked. An unfreeze restores the agent.",
      where: "Agent Registry",
      path: "/agents",
    },
    {
      id: "verified",
      tone: "verified",
      label: "Verified on-chain",
      means:
        "TravelPass checked the transfer on the settlement chain itself, instead of trusting a status that HSP reported.",
      not: "That HSP finalized the payment. `payment-included` is not success, and `payment-safe` is not finalized.",
      where: "Verify Payment",
      path: "/verify",
    },
    {
      id: "simulated",
      tone: "simulated",
      label: "Simulated",
      means:
        "Fictional data, the sandbox's simulated payment rail, or the public demo site's in-browser replay of it. Every screen that shows it says so.",
      not: "Evidence of a live payment.",
      where: "Proof",
      path: "/proof",
    },
    {
      id: "real",
      tone: "real",
      label: "Real",
      means:
        "A real component, not a mock: the protocol code, the signatures, the contracts, HSP's QA service. Proof lists the recorded HSK testnet evidence of 25 Nov 2026; the 2 Dec 2026 mainnet runs are on the Reviewer Path.",
      not: "A production payment. HSP payments run in its QA environment and move test USDC on Ethereum Sepolia.",
      where: "Proof",
      path: "/proof",
    },
  ] as StatusRow[],

  storiesEyebrow: "Use Cases",
  storiesTitle: ["Four Stories,", "Told in Statuses"],
  storiesLead:
    "From the fictional demo world: every institution, company and person below is invented, and every screen says so.",
  fictional: "Fictional entities",
  sequence: "What you see, in order",
  cases: [
    {
      id: "trip",
      title: "A Cross-Border Purchase",
      story:
        "Mirae Robotics' procurement agent in Seoul buys a dataset from Kowloon Data Labs in Hong Kong for 0.50 USD. Hangang Custody and Harbourline Securities each screen their own side and check the signed mandate. A person approves twice, and TravelPass then checks the transfer on-chain itself.",
      steps: ["cleared", "pending", "verified", "simulated"],
      note: "In the sandbox the payment rail is simulated.",
      link: "Run It in the Control Room",
      path: "/app",
    },
    {
      id: "denied",
      title: "The Cheapest Vendor Is Deny-Listed",
      story:
        "The ranker prefers the 0.20 USD offer from Shadow Data Trading, but the regulator's deny list holds its wallet. The payment is refused before the payer signs, and the refusal is recorded on HSK Chain.",
      steps: ["refused"],
      note: "The payer signed nothing, so nothing could be paid.",
      link: "Run It in the Control Room",
      path: "/app",
    },
    {
      id: "frozen",
      title: "An Agent Is Frozen",
      story:
        "Harbourline Securities freezes Kowloon Data Labs' agent in the registry. The next purchase is refused, the time from the freeze to the stop is measured, and an unfreeze restores the agent.",
      steps: ["frozen", "refused"],
      note: "Participating controlled signers stop at their next authorization check. Issued token signatures cannot be recalled.",
      link: "Open Compliance",
      path: "/compliance",
    },
    {
      id: "stepup",
      title: "A Payment Above the Limit",
      story:
        "Busan Port Analytics asks 2.00 USD for a monthly feed, above the mandate's 1.00 USD per-payment limit. A person approves a one-time step-up before the Travel Rule session, and the override is recorded in the authority hash.",
      steps: ["pending", "cleared"],
      note: "The limit in the signed mandate is never edited: the person approves one exception.",
      link: "Run It in the Control Room",
      path: "/app",
    },
  ] as UseCase[],
  keepGoing: "Keep Going",
  keepLead: "Read the evidence behind the words, or ask the questions people ask first.",
  linkProof: "Open Proof",
  linkFaq: "Read the FAQ",
};

const ko: typeof en = {
  sceneLabel: "상태와 활용 사례",
  pill: "검사는 실제, 기관은 가상",
  h1: ["일곱 가지 상태,", "네 가지 이야기."],
  sub: [
    "모든 화면은 일곱 가지 말 중 하나로 무슨 일이 있었는지 알려 줍니다.",
    "여기서 한 번 읽고, 데모 세계에서 어떻게 쓰이는지 확인하세요.",
  ],
  cta: "상태 보기",
  chipsLabel: "상태로 이동",
  scrollA: "실제",
  scrollB: "모의",

  legendEyebrow: "범례",
  legendTitle: ["일곱 가지 말,", "뜻은 하나씩"],
  legendLead:
    "모든 페이지에서 같은 말과 같은 색이 쓰입니다. 각 상태는 무슨 일이 있었는지, 그리고 무엇을 뜻하지 않는지도 분명히 말합니다.",
  colStatus: "상태",
  colMeans: "뜻",
  colNot: "뜻하지 않는 것",
  colWhere: "볼 수 있는 곳",
  statuses: [
    {
      id: "cleared",
      tone: "cleared",
      label: "사전 승인",
      means:
        "두 기관이 결제를 심사하고 에이전트의 서명된 위임장을 확인했으며, HSK 체인의 원장이 사전 승인을 기록했습니다.",
      not: "돈이 움직였다는 뜻이 아닙니다. 결제는 사람이 승인한 뒤에 이루어집니다.",
      where: "컴플라이언스",
      path: "/compliance",
    },
    {
      id: "refused",
      tone: "refused",
      label: "거절",
      means:
        "검사 하나가 실패해서 지급인은 아무것도 서명하지 않았고 아무것도 결제되지 않았습니다. 거절과 사유 코드는 온체인에 기록됩니다.",
      not: "기술적 오류가 아닙니다. 거절은 검사가 제 할 일을 한 것입니다.",
      where: "컨트롤 룸",
      path: "/app",
    },
    {
      id: "pending",
      tone: "pending",
      label: "승인 대기",
      means:
        "사람이 결정해야 합니다. 서명 전, 제출 전, 또는 위임장 한도를 넘는 1회 추가 승인입니다. 승인하기 전에는 아무것도 움직이지 않습니다.",
      not: "소프트웨어가 승인한 것이 아닙니다. AI는 승인, 서명, 제출을 할 수 없습니다.",
      where: "승인함",
      path: "/approvals",
    },
    {
      id: "frozen",
      tone: "frozen",
      label: "동결",
      means:
        "참여 서명 서비스가 다음 서명·제출 단계에서 동결을 확인하고 거절합니다. 이미 발급한 토큰 서명은 이 계층에서 회수할 수 없습니다.",
      not: "삭제나 폐기가 아닙니다. 동결을 풀면 에이전트가 복구됩니다.",
      where: "에이전트 레지스트리",
      path: "/agents",
    },
    {
      id: "verified",
      tone: "verified",
      label: "온체인 검증",
      means: "HSP가 보고한 상태를 믿는 대신, TravelPass가 정산 체인에서 이체를 직접 확인했습니다.",
      not: "HSP가 결제를 최종 확정했다는 뜻이 아닙니다. `payment-included`는 성공이 아니고, `payment-safe`는 최종 확정이 아닙니다.",
      where: "결제 검증",
      path: "/verify",
    },
    {
      id: "simulated",
      tone: "simulated",
      label: "모의",
      means:
        "가상의 데이터, 샌드박스의 모의 결제망, 또는 이를 브라우저에서 재생하는 공개 데모 사이트입니다. 이를 보여 주는 모든 화면이 그렇게 표시합니다.",
      not: "실제 결제의 증거가 아닙니다.",
      where: "증빙",
      path: "/proof",
    },
    {
      id: "real",
      tone: "real",
      label: "실제",
      means:
        "모의가 아닌 실제 구성 요소입니다. 프로토콜 코드, 서명, 컨트랙트, HSP의 QA 서비스가 그렇습니다. 증빙 페이지에는 2026년 11월 25일의 HSK 테스트넷 기록 증빙이, 심사자 경로에는 2026년 12월 2일의 메인넷 실행이 있습니다.",
      not: "운영 환경의 결제가 아닙니다. HSP 결제는 QA 환경에서 실행되며 Ethereum Sepolia의 테스트 USDC를 옮깁니다.",
      where: "증빙",
      path: "/proof",
    },
  ],

  storiesEyebrow: "활용 사례",
  storiesTitle: ["네 가지 이야기,", "상태로 들려 드립니다"],
  storiesLead:
    "가상의 데모 세계에서 가져왔습니다. 아래의 모든 기관, 회사, 인물은 지어낸 것이며 모든 화면이 그렇게 표시합니다.",
  fictional: "가상의 기관·인물",
  sequence: "보이는 순서",
  cases: [
    {
      id: "trip",
      title: "국경 간 구매",
      story:
        "서울의 Mirae Robotics 구매 에이전트가 홍콩의 Kowloon Data Labs에서 데이터셋을 0.50 USD에 삽니다. Hangang Custody와 Harbourline Securities가 각자 자기 쪽을 심사하고 서명된 위임장을 확인합니다. 사람이 두 번 승인하고, TravelPass는 온체인에서 이체를 직접 확인합니다.",
      steps: ["cleared", "pending", "verified", "simulated"],
      note: "샌드박스에서는 결제망이 모의입니다.",
      link: "컨트롤 룸에서 실행",
      path: "/app",
    },
    {
      id: "denied",
      title: "최저가 판매자가 거래금지",
      story:
        "순위를 매기는 기능은 Shadow Data Trading의 0.20 USD 제안을 선호하지만, 감독기관의 거래금지 목록에 그 지갑이 있습니다. 결제는 지급인이 서명하기 전에 거절되고, 거절은 HSK 체인에 기록됩니다.",
      steps: ["refused"],
      note: "지급인이 서명한 것이 없으니 결제될 수도 없었습니다.",
      link: "컨트롤 룸에서 실행",
      path: "/app",
    },
    {
      id: "frozen",
      title: "에이전트가 동결됨",
      story:
        "Harbourline Securities가 레지스트리에서 Kowloon Data Labs의 에이전트를 동결합니다. 다음 구매는 거절되고, 동결부터 중단까지의 시간이 측정되며, 동결을 풀면 에이전트가 복구됩니다.",
      steps: ["frozen", "refused"],
      note: "참여 서명 서비스는 다음 서명·제출 단계에서 동결 상태를 확인하고 멈춥니다. 이미 발급한 토큰 서명은 회수할 수 없습니다.",
      link: "컴플라이언스 열기",
      path: "/compliance",
    },
    {
      id: "stepup",
      title: "한도를 넘는 결제",
      story:
        "Busan Port Analytics가 월간 피드에 2.00 USD를 요구하는데, 위임장의 건당 한도 1.00 USD를 넘습니다. 사람이 트래블룰 세션 전에 1회 추가 승인을 하고, 예외는 권한 해시에 기록됩니다.",
      steps: ["pending", "cleared"],
      note: "서명된 위임장의 한도는 고치지 않습니다. 사람이 예외 하나를 승인할 뿐입니다.",
      link: "컨트롤 룸에서 실행",
      path: "/app",
    },
  ],
  keepGoing: "이어서 보기",
  keepLead: "이 말들의 근거가 되는 증빙을 읽거나, 사람들이 먼저 묻는 질문을 확인하세요.",
  linkProof: "증빙 보기",
  linkFaq: "자주 묻는 질문 읽기",
};

export const UC = { en, ko };
