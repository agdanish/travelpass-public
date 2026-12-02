/**
 * Audit log copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. The log itself (event titles, details,
 * states) comes from the node and is shown as served; only the page's own words are here.
 */
const en = {
  sceneLabel: "Audit Log",
  eyebrow: "Audit Log",
  h1: ["Readable by people.", "Exportable by machines."],
  lead: "Every step of every payment is logged once and shown two ways: as a line a person can read, and as the exact JSON a machine can parse. Filter the log below and download what you see.",
  cta: "Open the Log",
  badge: {
    label: "Entry as JSON",
    bytes: (n: number) => `${n.toLocaleString("en-US")} bytes`,
    fields: (n: number) => `${n} ${n === 1 ? "field" : "fields"}`,
  },
  pause: "Pause the Belt",
  play: "Play the Belt",
  emptyTitle: "No Events Yet",
  emptyDetail: "Run a scenario in the Control Room to write the first line.",

  logEyebrow: "Event Log",
  logTitle: ["Every Step,", "in Order"],
  logLead:
    "The events of every flow this node has run, newest first. Filter them, then download exactly what is on screen.",
  live: "Live from the node",
  recorded: "Recorded Snapshot",
  recordedNote:
    "This is the static site, so no node is running here. The log lists the payments held in the recorded proof snapshot, one line each; the snapshot keeps no time per payment, so none is shown.",
  generated: "Snapshot generated",
  searchLabel: "Search the log",
  searchPlaceholder: "Flow, actor, state, text",
  scenarioLabel: "Scenario",
  allScenarios: "All scenarios",
  shown: (n: number, m: number) => `${n} of ${m} events`,
  exportJson: "Export JSON",
  exportCsv: "Export CSV",
  exportNote:
    "The export is the events as the node serves them, with each flow's scenario added and the time of the export. The file is made in your browser; nothing is uploaded.",
  heads: ["Time", "Flow", "Event", "Actor", "State", "Proof"],
  noMatch: "No event matches this filter.",
  none: "No events yet. Run a scenario in the Control Room and they appear here.",
  more: (n: number) => `Show ${n} More`,
  error: "The log could not be read. Start the node with `pnpm demo`.",
  tx: "transaction",

  recEyebrow: "Ledger",
  recTitle: ["On the Chain,", "One Record Each"],
  recLead:
    "What the compliance ledger holds for each payment: the record ID, who sent and who received it, the amount and the status. The Travel Rule data itself is encrypted and is not on this page.",
  recHeads: ["Record", "Status", "From and To", "Amount (USD)", "Reason", "Transactions"],
  recNone: "No ledger record yet.",
  recRecordedLead:
    "The recorded snapshot holds the counters, not the records. Start the node (`pnpm demo`) to read and export the records themselves.",
  counters: {
    records: "Records",
    cleared: "Cleared",
    settled: "Settled",
    refused: "Refused",
    voided: "Voided",
  } as Record<string, string>,

  keepGoing: "Keep Going",
  keepLead: "Check one payment on its own, open the regulator's view, or read the evidence.",
  linkVerify: "Verify a Payment",
  linkCompliance: "Open Compliance",
  linkProof: "Open Proof",
};

const ko: typeof en = {
  sceneLabel: "감사 로그",
  eyebrow: "감사 로그",
  h1: ["사람이 읽고,", "기계가 내려받습니다."],
  lead: "모든 결제의 모든 단계는 한 번 기록되고 두 가지로 보입니다. 사람이 읽는 한 줄, 그리고 기계가 읽을 수 있는 정확한 JSON입니다. 아래 로그를 걸러서 보이는 그대로 내려받으세요.",
  cta: "로그 열기",
  badge: {
    label: "항목을 JSON으로",
    bytes: (n: number) => `${n.toLocaleString("ko-KR")}바이트`,
    fields: (n: number) => `${n}개 필드`,
  },
  pause: "벨트 멈춤",
  play: "벨트 재생",
  emptyTitle: "아직 이벤트가 없습니다",
  emptyDetail: "컨트롤 룸에서 시나리오를 실행하면 첫 줄이 기록됩니다.",

  logEyebrow: "이벤트 로그",
  logTitle: ["모든 단계를", "순서대로"],
  logLead:
    "이 노드가 실행한 모든 흐름의 이벤트를 최신순으로 보여 줍니다. 걸러서 화면에 보이는 그대로 내려받을 수 있습니다.",
  live: "노드에서 직접 읽음",
  recorded: "기록된 스냅샷",
  recordedNote:
    "정적 사이트라서 여기에는 노드가 실행되지 않습니다. 로그는 기록된 증빙 스냅샷에 담긴 결제를 한 줄씩 보여 주며, 스냅샷에는 결제별 시각이 없어서 시각은 표시하지 않습니다.",
  generated: "스냅샷 생성",
  searchLabel: "로그 검색",
  searchPlaceholder: "흐름, 행위자, 상태, 텍스트",
  scenarioLabel: "시나리오",
  allScenarios: "모든 시나리오",
  shown: (n: number, m: number) => `이벤트 ${m}건 중 ${n}건`,
  exportJson: "JSON 내보내기",
  exportCsv: "CSV 내보내기",
  exportNote:
    "내보내는 파일은 노드가 제공한 이벤트 그대로이며, 각 흐름의 시나리오와 내보낸 시각이 더해집니다. 파일은 브라우저에서 만들어지며 어디에도 업로드되지 않습니다.",
  heads: ["시각", "흐름", "이벤트", "행위자", "상태", "증빙"],
  noMatch: "이 조건에 맞는 이벤트가 없습니다.",
  none: "아직 이벤트가 없습니다. 컨트롤 룸에서 시나리오를 실행하면 여기에 나타납니다.",
  more: (n: number) => `${n}건 더 보기`,
  error: "로그를 읽을 수 없습니다. `pnpm demo`로 노드를 시작하세요.",
  tx: "트랜잭션",

  recEyebrow: "원장",
  recTitle: ["체인 위에,", "기록 하나씩"],
  recLead:
    "컴플라이언스 원장이 결제마다 담고 있는 것: 기록 ID, 보낸 쪽과 받은 쪽, 금액, 상태입니다. Travel Rule 정보 자체는 암호화되어 있으며 이 페이지에 없습니다.",
  recHeads: ["기록", "상태", "보낸 쪽과 받은 쪽", "금액(USD)", "사유", "트랜잭션"],
  recNone: "아직 원장 기록이 없습니다.",
  recRecordedLead:
    "기록된 스냅샷에는 기록 자체가 아니라 집계 수치만 담겨 있습니다. 기록을 읽고 내보내려면 노드(`pnpm demo`)를 시작하세요.",
  counters: { records: "기록", cleared: "사전 승인", settled: "정산", refused: "거절", voided: "무효" },

  keepGoing: "이어서 보기",
  keepLead: "결제 하나를 따로 확인하거나, 감독기관의 화면을 열거나, 증빙을 읽어 보세요.",
  linkVerify: "결제 검증",
  linkCompliance: "컴플라이언스 열기",
  linkProof: "증빙 보기",
};

export const AU = { en, ko };
