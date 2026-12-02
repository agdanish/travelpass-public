/** Control Room scene and console-intro copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. */
const en = {
  sceneLabel: "Control Room introduction",
  h1: ["Compliance Built into", "Every Agent Payment"],
  sub: ["Both institutions screen. A human approves twice.", "Live runs record every decision on HSK Chain."],
  run: "Run the Sandbox Trip",
  runLive: "Run the HSP QA Trip",
  running: "Starting...",
  console: "Go to Console",
  recorded: "See the Recorded Evidence",
  statInstitutions: "Institutions",
  statAgents: "Agents",
  statApprovals: "Human Approvals per Payment",
  consoleEyebrow: "Console",
  consoleTitle: "Run a scenario. Watch every check.",
  consoleLead:
    "Five scenarios run end to end on the sandbox rail: the happy path, a deny-listed vendor, a tampered payee, an over-limit step-up and a structuring attempt. A human approves before signing and again before submitting.",
  consoleLeadLive:
    "Five scenarios run end to end against HashKey HSP QA with test tokens: the happy path, a deny-listed vendor, a tampered payee, an over-limit step-up and a structuring attempt. A human approves before signing and again before submitting, and each approval authorizes a real test-network payment.",
  consoleLeadDemo:
    "Five runs, replayed in your browser from the real sandbox engine: the happy path, a deny-listed vendor, a tampered payee, the receiving institution freezing its agent, and an AI procurement objective. You approve before signing and again before submitting; Decline takes the branch the engine produced for a decline.",
  runFailed: "The node refused to start the scenario",
  staticTitle: "Recorded Snapshot",
  staticEyebrow: "Static Site",
  staticCounters: "Counters in the Recording",
  staticLead:
    "This is the static site, so the console is not running here and nothing can be run. The numbers below are the run recorded earlier in proof.json; the badge beside them says whether that run used the sandbox rail or live HSP QA. Start the node service (pnpm demo) to run the scenarios yourself.",
  staticPayments: "Payments in the recording",
  staticNone: "No payments were recorded.",
  staticMissing: "No recorded snapshot is published with this site yet.",
  staticProof: "Open Proof",
};

const ko: typeof en = {
  sceneLabel: "컨트롤 룸 소개",
  h1: ["모든 에이전트 결제에", "컴플라이언스를 내장"],
  sub: ["두 기관이 심사하고, 사람이 두 번 승인합니다.", "실제 실행에서는 모든 결정이 HSK 체인에 기록됩니다."],
  run: "샌드박스 여정 실행",
  runLive: "HSP QA 여정 실행",
  running: "시작하는 중...",
  console: "콘솔로 이동",
  recorded: "기록된 증빙 보기",
  statInstitutions: "기관",
  statAgents: "에이전트",
  statApprovals: "결제당 사람 승인",
  consoleEyebrow: "콘솔",
  consoleTitle: "시나리오를 실행하고 모든 검사를 확인하세요.",
  consoleLead:
    "다섯 가지 시나리오가 샌드박스 결제망에서 끝까지 실행됩니다. 정상 흐름, 거래금지 판매자, 변조된 수취인, 한도 초과 추가 승인, 분할 결제 시도입니다. 서명 전과 제출 전에 사람이 승인합니다.",
  consoleLeadLive:
    "다섯 가지 시나리오가 테스트 토큰으로 HashKey HSP QA에 대해 끝까지 실행됩니다. 정상 흐름, 거래금지 판매자, 변조된 수취인, 한도 초과 추가 승인, 분할 결제 시도입니다. 서명 전과 제출 전에 사람이 승인하며, 각 승인은 실제 테스트 네트워크 결제를 승인합니다.",
  consoleLeadDemo:
    "실제 샌드박스 엔진 기록을 브라우저에서 재생하는 다섯 가지 실행: 정상 흐름, 거래금지 판매자, 변조된 수취인, 수취 기관의 에이전트 동결, AI 조달 목표. 서명 전과 제출 전에 직접 승인하며, 거절하면 엔진이 거절 시 실제로 만든 경로를 따릅니다.",
  runFailed: "노드가 시나리오 시작을 거부했습니다",
  staticTitle: "기록된 스냅샷",
  staticEyebrow: "정적 사이트",
  staticCounters: "기록된 집계",
  staticLead:
    "정적 사이트라서 콘솔이 여기서 실행되지 않으며 아무것도 실행할 수 없습니다. 아래 수치는 이전에 proof.json에 기록한 실행 결과이며, 옆의 표시가 그 실행이 샌드박스 결제망인지 라이브 HSP QA인지 알려 줍니다. 시나리오를 직접 실행하려면 노드 서비스(pnpm demo)를 시작하세요.",
  staticPayments: "기록에 포함된 결제",
  staticNone: "기록된 결제가 없습니다.",
  staticMissing: "이 사이트에는 아직 기록된 스냅샷이 게시되지 않았습니다.",
  staticProof: "증빙 보기",
};

export const CR = { en, ko };
