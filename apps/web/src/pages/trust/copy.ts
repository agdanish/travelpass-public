/**
 * Trust and limits scene and page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. The facts come
 * from the repo itself: docs/SDD.md section 1.7 (honest scope), section 5 (what is on-chain) and section 16 (threat model).
 */
type Pair = [string, string];

const en = {
  sceneLabel: "Trust and limits introduction",
  title: "Trust and Limits",
  subtitle: "What is real, and where it stops",
  counterLabel: (n: number) => `${n} limits are listed below`,
  chips: ["All", "Real vs simulated", "On-chain", "Threats", "Limits"],
  chipsLabel: "Sections",
  cardsLabel: "Sections, as cards",
  cards: [
    ["Real vs simulated", "an honest split"],
    ["On-chain, off-chain", "hashes only"],
    ["Threat Model", "what stops what"],
    ["Limits", "where the claim ends"],
  ] as Pair[],
  cardMeta: [
    (n: number) => ["Table", `${n} rows`],
    (n: number) => ["Table", `${n} items`],
    (n: number) => ["Table", `${n} threats`],
    (n: number) => ["List", `${n} limits`],
  ] as ((n: number) => Pair)[],
  infoHead: "info",
  info: "The particles are decoration and run on your graphics card, so they may not run on every device. Nothing on this page is a payment.",
  aimsHead: "aims",
  aims: [
    "TravelPass makes one claim: before an agent pays, two institutions and a person can check who it is, what it may do and that the payment matches.",
    "This page says where that claim stops.",
  ],
  exploringHead: "exploring",
  exploring: ["Real vs Simulated", "On-Chain vs Off-Chain", "Threat Model", "Limits"],
  connectHead: "connect",
  connect: [
    ["Proof", "/proof"],
    ["Verify a Payment", "/verify"],
    ["How It Works", "/how-it-works"],
  ] as Pair[],
  fallbackNote: "Still image: the particle scene is off (reduced motion or no WebGL).",

  // Section 1: real vs simulated (the rows themselves are the Proof page's, so the two pages cannot disagree)
  realEyebrow: "Real vs Simulated",
  realTitle: ["Nothing Is Claimed", "Beyond Its Evidence"],
  realLead: "The same table as on Proof, here so that every claim on this site sits next to its limit.",

  chainEyebrow: "On-Chain vs Off-Chain",
  chainTitle: ["Hashes on the Chain,", "the Data Stays Home"],
  chainLead:
    "Two contracts on HSK Chain hold the registry and the ledger. They never hold personal data: only hashes of it.",
  onTitle: "On HSK Chain",
  onSub: "TravelPassRegistry and ComplianceLedger",
  on: [
    ["Institutions", "id, name, jurisdiction, signer, encryption key, endpoint and status."],
    [
      "Agents",
      "the institution, a hash of the customer reference (no personal data), the Agent Card URL and the status: active, frozen or revoked.",
    ],
    ["The Deny List", "an address and a reason code, set by the regulator."],
    [
      "Ledger Records",
      "cleared, settled, refused or voided; both agents and institutions; the amount in USD; hashes of the Travel Rule payload, the screening, the mandate and the human approvals; the settlement transaction; the reason code.",
    ],
  ] as Pair[],
  offTitle: "Off-Chain",
  offSub: "kept by the institutions and the node",
  off: [
    [
      "The Travel Rule Payload",
      "IVMS101 data, encrypted for each recipient and sent between the two institutions over A2A. Only its hash goes on-chain.",
    ],
    [
      "The Signed Mandate",
      "what the agent may do, signed by its principal (EIP-712). Only its hash goes on-chain, as the authority hash.",
    ],
    [
      "Screening and Approvals",
      "every check, its result and the human approvals are kept by the node; their hashes go on-chain.",
    ],
    [
      "HSP Orders and Payments",
      "passed through unchanged. The payment itself is a token transfer on the settlement chain: test USDC in HSP's QA environment.",
    ],
    ["Agent Cards and AI Text", "data, never instructions. The AI is advisory."],
  ] as Pair[],

  threatsEyebrow: "Threat Model",
  threatsTitle: ["What Could Go Wrong,", "and What Stops It"],
  threatsLead: "From the design document (section 16). Each threat has a check that is code, not a promise.",
  colThreat: "Threat",
  colStops: "What Stops It",
  threats: [
    [
      "A compromised vendor agent changes the payee",
      "The terms are verified against the registry and the institution's signed attestation before signing and again before submitting: caught twice (scenario S3).",
    ],
    [
      "Prompt injection through an Agent Card or an offer",
      "AI is advisory only. Text from cards and offers is data: it never reaches the code that signs, approves or decides.",
    ],
    [
      "An agent exceeds its authority",
      "A signed mandate (purposes, limits, assets, jurisdictions, expiry) is verified by both institutions; a step-up approval is recorded in the authority hash.",
    ],
    ["Payments split to dodge the rules", "The STRUCTURING check watches velocity and cumulative amounts per payee."],
    [
      "Replay of an attestation or an authorization",
      "A unique record id and an expiry for attestations; for payments an EIP-3009 nonce, a local store and the on-chain authorization state.",
    ],
    [
      "Forged institution data",
      "Attestations carry EIP-712 co-signatures that the ledger checks on-chain against the signers in the registry.",
    ],
    [
      "Personal data leaking",
      "Only hashes go on-chain and each recipient gets its own encrypted envelope. The regulator API opens one record at a time and logs the access; this is a policy control, not per-record encryption, since the regulator's key can decrypt other records.",
    ],
    [
      "HSP reports an ambiguous success",
      "TravelPass follows the guide's status rules and verifies the payment on-chain itself.",
    ],
    [
      "An opaque HSP object is changed on the way",
      "HSP objects are passed through byte for byte; tests compare them with the canonical originals.",
    ],
    ["A key leaks", "Keys live in .env.local (git-ignored, mode 600), are never logged, and CI scans for secrets."],
    ["Public endpoints are abused", "Write endpoints need bearer tokens; the public site is static and read-only."],
  ] as Pair[],

  limitsEyebrow: "Limits",
  limitsTitle: ["Where the Claim", "Ends"],
  limitsLead: "The honest scope, in the order a careful reader would ask.",
  limits: [
    "A prototype and a reference design. It is not legal compliance, not audited and not a licensed service.",
    "Institutions, companies, people, KYC records and the watch-list are fictional mocks.",
    "Both institutions run as separate processes with their own keys, under one prototype administrator. They are not independent organizations.",
    "Payments run in HSP's QA environment and settle in test USDC on Ethereum Sepolia. The sandbox uses a simulated payment rail and says so on every screen. The public website replays the sandbox engine's recorded responses in the browser: no wallet, chain, HSP call or model runs there.",
    "Registry and ledger records are written to HSK Chain. HSK mainnet (chain 177) records clearances, countersigned settlements and refusals; it does not move the money, and reading two chains is not atomic settlement. Proof shows the recorded HSK testnet snapshot of 25 Nov 2026 (or, on a sandbox node, its local chain); the 2 Dec 2026 mainnet runs are on the Reviewer Path.",
    "It holds no user funds, issues no token and does no KRW stablecoin settlement. KRW amounts are indicative display only.",
    "Korea's zero-threshold Travel Rule is approved and expected from February 2027; it is not yet enforced.",
    "AI may draft and explain. It cannot approve, sign, submit, freeze, deny-list, pick a payee or an amount, or change a verdict.",
  ] as string[],
  openProof: "Open Proof",
  openVerify: "Verify a Payment",
};

const ko: typeof en = {
  sceneLabel: "신뢰와 한계 소개",
  title: "신뢰와 한계",
  subtitle: "무엇이 실제이고, 어디까지인가",
  counterLabel: (n) => `아래에 한계 ${n}가지가 있습니다`,
  chips: ["전체", "실제와 모의", "온체인", "위협", "한계"],
  chipsLabel: "섹션",
  cardsLabel: "카드로 보는 섹션",
  cards: [
    ["실제와 모의", "정직한 구분"],
    ["온체인과 오프체인", "해시만 기록"],
    ["위협 모델", "무엇이 무엇을 막는가"],
    ["한계", "주장이 끝나는 곳"],
  ],
  cardMeta: [
    (n) => ["표", `${n}행`],
    (n) => ["표", `${n}개`],
    (n) => ["표", `위협 ${n}개`],
    (n) => ["목록", `한계 ${n}개`],
  ],
  infoHead: "안내",
  info: "입자는 장식이며 그래픽 카드에서 실행되므로 모든 기기에서 돌아가지는 않을 수 있습니다. 이 화면의 어떤 것도 결제가 아닙니다.",
  aimsHead: "목적",
  aims: [
    "TravelPass는 하나만 주장합니다. 에이전트가 결제하기 전에 두 기관과 사람이 누구인지, 무엇을 할 수 있는지, 결제가 맞는지 확인할 수 있다는 것입니다.",
    "이 화면은 그 주장이 어디서 끝나는지 말합니다.",
  ],
  exploringHead: "둘러보기",
  exploring: ["실제와 모의", "온체인과 오프체인", "위협 모델", "한계"],
  connectHead: "이동",
  connect: [
    ["증빙", "/proof"],
    ["결제 검증", "/verify"],
    ["작동 방식", "/how-it-works"],
  ],
  fallbackNote: "정지 이미지입니다. 입자 화면이 꺼져 있습니다(동작 줄이기 또는 WebGL 없음).",

  realEyebrow: "실제와 모의",
  realTitle: ["증빙을 넘어서는", "주장은 하지 않습니다"],
  realLead: "증빙 페이지와 같은 표입니다. 이 사이트의 모든 주장 옆에 그 한계가 함께 보이도록 여기에도 둡니다.",

  chainEyebrow: "온체인과 오프체인",
  chainTitle: ["체인에는 해시만,", "데이터는 집에"],
  chainLead:
    "HSK 체인의 컨트랙트 두 개가 레지스트리와 원장을 맡습니다. 컨트랙트에는 개인정보가 아니라 그 해시만 들어갑니다.",
  onTitle: "HSK 체인",
  onSub: "TravelPassRegistry와 ComplianceLedger",
  on: [
    ["기관", "ID, 이름, 관할, 서명자, 암호화 키, 엔드포인트, 상태."],
    ["에이전트", "소속 기관, 고객 참조의 해시(개인정보 없음), 에이전트 카드 URL, 상태(활성, 동결, 폐기)."],
    ["거래금지 목록", "주소와 사유 코드이며 감독기관이 설정합니다."],
    [
      "원장 기록",
      "승인, 정산, 거절, 무효 중 하나. 양쪽 에이전트와 기관, USD 금액, 트래블룰 데이터·심사·위임장·사람 승인의 해시, 정산 트랜잭션, 사유 코드.",
    ],
  ],
  offTitle: "오프체인",
  offSub: "기관과 노드가 보관",
  off: [
    [
      "트래블룰 데이터",
      "IVMS101 데이터를 수신자별로 암호화해 두 기관이 A2A로 주고받습니다. 해시만 온체인에 기록됩니다.",
    ],
    [
      "서명된 위임장",
      "에이전트가 할 수 있는 일을 본인이 서명한 것입니다(EIP-712). 해시만 권한 해시로 온체인에 기록됩니다.",
    ],
    ["심사와 승인", "모든 검사와 결과, 사람의 승인은 노드가 보관하고 해시만 온체인에 기록됩니다."],
    [
      "HSP 주문과 결제",
      "그대로 전달됩니다. 결제 자체는 정산 체인의 토큰 전송이며, HSP QA 환경에서는 테스트 USDC입니다.",
    ],
    ["에이전트 카드와 AI 글", "데이터이며 지시가 아닙니다. AI는 보조일 뿐입니다."],
  ],

  threatsEyebrow: "위협 모델",
  threatsTitle: ["무엇이 잘못될 수 있고,", "무엇이 막는가"],
  threatsLead: "설계 문서(16절)에서 가져왔습니다. 위협마다 약속이 아니라 코드인 검사가 있습니다.",
  colThreat: "위협",
  colStops: "막는 방법",
  threats: [
    [
      "탈취된 공급자 에이전트가 수취인을 바꿈",
      "서명 전과 제출 전에 두 번, 레지스트리와 기관이 서명한 사전 승인에 대해 조건을 검증합니다(시나리오 S3).",
    ],
    [
      "에이전트 카드나 상품을 통한 프롬프트 주입",
      "AI는 보조일 뿐입니다. 카드와 상품의 글은 데이터이며 서명, 승인, 판정을 하는 코드에 닿지 않습니다.",
    ],
    [
      "에이전트가 권한을 넘음",
      "서명된 위임장(목적, 한도, 자산, 관할, 만료)을 두 기관이 검증하며, 추가 승인은 권한 해시에 기록됩니다.",
    ],
    ["규칙을 피하려는 결제 분할", "STRUCTURING 검사가 수취인별 빈도와 누적 금액을 감시합니다."],
    [
      "사전 승인이나 결제 승인의 재사용",
      "사전 승인은 고유한 기록 ID와 만료, 결제는 EIP-3009 논스, 로컬 저장소, 온체인 승인 상태로 막습니다.",
    ],
    ["위조된 기관 데이터", "사전 승인의 EIP-712 공동 서명을 원장이 레지스트리의 서명자와 온체인에서 대조합니다."],
    [
      "개인정보 유출",
      "해시만 온체인에 기록하고 수신자마다 암호화 봉투를 따로 만듭니다. 감독기관 API는 기록을 한 번에 하나씩 열고 열람을 기록하지만, 이는 정책상 통제이며 기록별 암호화가 아닙니다. 감독기관 키로 다른 기록도 복호화할 수 있습니다.",
    ],
    ["HSP의 모호한 성공 보고", "가이드의 상태 규칙을 따르고 결제를 온체인에서 직접 검증합니다."],
    ["전달 중 HSP 객체가 바뀜", "HSP 객체는 바이트 그대로 전달하며, 테스트가 원본과 대조합니다."],
    ["키 유출", "키는 .env.local(깃 제외, 권한 600)에만 두고 기록하지 않으며 CI가 비밀 값을 검사합니다."],
    ["공개 엔드포인트 남용", "쓰기 엔드포인트는 토큰이 필요하며 공개 사이트는 정적이고 읽기 전용입니다."],
  ],

  limitsEyebrow: "한계",
  limitsTitle: ["주장이", "끝나는 곳"],
  limitsLead: "꼼꼼한 독자가 물을 순서대로 적은 정직한 범위입니다.",
  limits: [
    "프로토타입이자 참조 설계입니다. 법적 준수가 아니고, 감사를 받지 않았으며, 인가된 서비스가 아닙니다.",
    "기관, 회사, 인물, KYC 기록, 감시 목록은 가상의 모의 데이터입니다.",
    "두 기관은 각자의 키를 가진 별도 프로세스로 실행되지만, 한 명의 프로토타입 관리자가 운영합니다. 독립된 조직이 아닙니다.",
    "결제는 HSP QA 환경에서 실행되며 Ethereum Sepolia의 테스트 USDC로 정산됩니다. 샌드박스는 모의 결제망을 쓰며 모든 화면에 그렇게 표시합니다. 공개 웹사이트는 샌드박스 엔진의 기록된 응답을 브라우저에서 재생할 뿐이며, 지갑, 체인, HSP 호출, 모델은 실행되지 않습니다.",
    "레지스트리와 원장 기록은 HSK 체인에 남습니다. HSK 메인넷(체인 177)은 사전 승인, 연서 정산, 거절을 기록할 뿐 자금을 옮기지 않으며, 두 체인을 읽는 것은 원자적 정산이 아닙니다. 증빙 페이지는 2026년 11월 25일의 HSK 테스트넷 기록 스냅샷(샌드박스 노드에서는 그 로컬 체인)을 보여 주며, 2026년 12월 2일의 메인넷 실행은 심사자 경로에 있습니다.",
    "사용자 자금을 보관하지 않고, 토큰을 발행하지 않으며, 원화 스테이블코인 결제도 하지 않습니다. 원화 금액은 참고용 표시일 뿐입니다.",
    "한국의 건당 기준 없는 트래블룰은 승인되었고 2027년 2월부터 시행될 예정이며, 아직 시행 전입니다.",
    "AI는 초안을 쓰고 설명할 수 있습니다. 승인, 서명, 제출, 동결, 거래금지 등록, 수취인·금액 선택, 판정 변경은 할 수 없습니다.",
  ],
  openProof: "증빙 보기",
  openVerify: "결제 검증",
};

export const TC = { en, ko };
