import type { Approval } from "../../api";

type Kind = Approval["kind"];

/** Approval inbox scene and page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. */
const en = {
  sceneLabel: "Approval inbox introduction",
  h1: "A Human Decides",
  headline: "A human\ndecides.",
  lead: "Every payment an agent proposes waits here, once before it is signed and once before it is submitted. You see exactly what will happen. Nothing moves until a person answers.",
  waiting: (n: number) => (n === 1 ? "1 request is waiting for a human" : `${n} requests are waiting for a human`),
  none: "Nothing is waiting for a human",
  checking: "Checking the queue",
  offline: "The node did not answer",
  filterTitle: "What needs your decision?",
  filterHint: "Select all that apply",
  kinds: { "pre-sign": "Before Signing", "pre-submit": "Before Submitting", "step-up": "Step-up" } as Record<
    Kind,
    string
  >,
  showingAll: "Showing every kind",
  showing: "Showing",
  waitingShort: (n: number) => `${n} waiting`,
  review: "Review the Queue",
  howLink: "How Approval Works",
  proofLink: "Open Proof",
  recordedChip: "Recorded Snapshot",

  eyebrow: "Queue",
  title: ["Waiting for", "a Person"],
  lead2:
    "Each request shows exactly what will be signed or submitted, with the checks the node ran. Approve stays disabled while any check fails. Every answer is final and is added to the history below.",
  kindHints: {
    "pre-sign": "The payer's wallet is about to sign the payment. Check the payee, the amount and the network first.",
    "pre-submit": "The signed payment is about to be submitted to HSP. Check it once more.",
    "step-up": "The amount is over the mandate limit. One extra approval is needed for this payment only.",
  } as Record<Kind, string>,
  asked: "Asked",
  flow: "Flow",
  openReceipt: "Open the Receipt for This Flow",
  tokenPlaceholder: "not needed in the sandbox",
  redNote: "Approve stays disabled while any check fails.",
  emptyTitle: "Nothing is waiting for a human.",
  emptyBody:
    "A request appears here the moment an agent proposes a payment. Start a scenario in the Control Room to see one arrive.",
  emptyCta: "Open the Control Room",
  emptyFiltered: (n: number) =>
    `No request of the selected kinds is waiting. ${n} ${n === 1 ? "request of another kind is" : "requests of other kinds are"} hidden.`,
  clearFilter: "Show Every Kind",
  loadError: "The node did not answer",
  autoNote:
    "This node answers approvals by itself (sandbox only), so requests do not wait here. The history names the auto-approver.",

  histEyebrow: "History",
  histTitle: ["Already", "Decided"],
  histLead: "Each answer is kept with who gave it, as the node recorded it.",
  histNone: "No request has been decided yet.",
  decisions: { approved: "Approved", declined: "Declined", expired: "Expired" } as Record<string, string>,
  by: "by",
  showAll: (n: number) => `Show All ${n}`,
  showFewer: "Show Fewer",

  gateEyebrow: "Why Two",
  gateTitle: ["Two Answers,", "Never One"],
  gateLead:
    "A person decides before the payment is signed and again before it is submitted. AI can explain a request. It cannot approve one.",
  noAiTitle: "No AI Decisions",
  noAiBody: "AI may draft and explain. It cannot approve, decline, sign, submit or change a verdict.",

  staticEyebrow: "Static Site",
  staticTitle: "Recorded Snapshot",
  staticLead:
    "The queue lives in the node service, so nothing can be approved here and this recording holds no approvals. The steps below are how the live page works.",
};

const ko: typeof en = {
  sceneLabel: "승인함 소개",
  h1: "사람이 결정합니다",
  headline: "사람이\n결정합니다.",
  lead: "에이전트가 제안한 모든 결제는 서명 전과 제출 전, 두 번 여기서 멈춥니다. 무슨 일이 일어날지 정확히 보여 드리고, 사람이 답하기 전에는 아무것도 움직이지 않습니다.",
  waiting: (n) => `${n}건이 사람의 결정을 기다리고 있습니다`,
  none: "사람의 결정을 기다리는 요청이 없습니다",
  checking: "대기열 확인 중",
  offline: "노드가 응답하지 않았습니다",
  filterTitle: "어떤 결정이 필요한가요?",
  filterHint: "해당하는 것을 모두 선택하세요",
  kinds: { "pre-sign": "서명 전", "pre-submit": "제출 전", "step-up": "추가 승인" },
  showingAll: "모든 종류 표시",
  showing: "표시 중",
  waitingShort: (n) => `${n}건 대기`,
  review: "대기열 검토",
  howLink: "승인 방식 보기",
  proofLink: "증빙 보기",
  recordedChip: "기록된 스냅샷",

  eyebrow: "대기열",
  title: ["사람을", "기다리는 요청"],
  lead2:
    "요청마다 서명하거나 제출할 내용을 그대로 보여 주고, 노드가 실행한 검사도 함께 보여 줍니다. 검사를 하나라도 통과하지 못하면 승인은 비활성입니다. 답은 되돌릴 수 없고 아래 기록에 추가됩니다.",
  kindHints: {
    "pre-sign": "지급인 지갑이 결제에 서명하려는 단계입니다. 수취인, 금액, 네트워크를 먼저 확인하세요.",
    "pre-submit": "서명된 결제를 HSP에 제출하려는 단계입니다. 한 번 더 확인하세요.",
    "step-up": "금액이 위임 한도를 넘었습니다. 이 결제에 한해 추가 승인이 한 번 필요합니다.",
  },
  asked: "요청 시각",
  flow: "흐름",
  openReceipt: "이 흐름의 영수증 열기",
  tokenPlaceholder: "샌드박스에서는 필요하지 않습니다",
  redNote: "검사를 하나라도 통과하지 못하면 승인은 비활성입니다.",
  emptyTitle: "사람의 결정을 기다리는 요청이 없습니다.",
  emptyBody: "에이전트가 결제를 제안하면 바로 여기에 나타납니다. 컨트롤 룸에서 시나리오를 시작해 보세요.",
  emptyCta: "컨트롤 룸 열기",
  emptyFiltered: (n) => `선택한 종류의 대기 요청이 없습니다. 다른 종류 ${n}건은 숨겨져 있습니다.`,
  clearFilter: "모든 종류 보기",
  loadError: "노드가 응답하지 않았습니다",
  autoNote:
    "이 노드는 승인을 스스로 처리합니다(샌드박스 전용). 그래서 요청이 여기서 기다리지 않습니다. 기록에 자동 승인기가 표시됩니다.",

  histEyebrow: "기록",
  histTitle: ["이미", "결정된 요청"],
  histLead: "각 답은 노드가 기록한 대로, 누가 답했는지와 함께 보관됩니다.",
  histNone: "아직 결정된 요청이 없습니다.",
  decisions: { approved: "승인됨", declined: "거절됨", expired: "만료됨" },
  by: "결정자",
  showAll: (n) => `${n}건 모두 보기`,
  showFewer: "줄여서 보기",

  gateEyebrow: "왜 두 번인가",
  gateTitle: ["답은 두 번,", "한 번이 아닙니다"],
  gateLead:
    "사람이 결제 서명 전에 한 번, 제출 전에 한 번 결정합니다. AI는 요청을 설명할 수 있지만 승인할 수는 없습니다.",
  noAiTitle: "AI는 결정하지 않습니다",
  noAiBody: "AI는 초안을 쓰고 설명할 수 있습니다. 승인, 거절, 서명, 제출, 판정 변경은 할 수 없습니다.",

  staticEyebrow: "정적 사이트",
  staticTitle: "기록된 스냅샷",
  staticLead:
    "대기열은 노드 서비스에 있어서 여기서는 승인할 수 없고, 이 기록에는 승인 내역이 없습니다. 아래 단계는 실제 페이지가 작동하는 방식입니다.",
};

export const AP = { en, ko };
export type { Kind };
