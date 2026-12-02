/**
 * Regulation map copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. The regulatory facts come from the
 * numbered sources at the end of the page (SOURCES), all fetched on 2026-11-25; the TravelPass side comes from this repository
 * (docs/SDD.md sections 6.3 and 6.6, packages/core: screening.ts, ivms101.ts, reasons.ts). Nothing here is legal advice. Words in
 * `backticks` are shown as code.
 */
export type Ref = "fsc" | "ct" | "a21kr" | "hkma" | "a21hk";
export type Cell = { t: string; r?: Ref[] };
export type Point = { t: string; r?: Ref[] };
type Kind = "primary" | "press" | "guide";

export const SOURCES: {
  id: Ref;
  n: number;
  url: string;
  kind: Kind;
  by: { en: string; ko: string };
  title: { en: string; ko: string };
  date: { en: string; ko: string };
}[] = [
  {
    id: "fsc",
    n: 1,
    url: "https://www.fsc.go.kr/no010101/87499",
    kind: "primary",
    by: { en: "Financial Services Commission (Korea)", ko: "금융위원회" },
    title: {
      en: "Cabinet approves the amended Enforcement Decree of the Act on Reporting and Using Specified Financial Transaction Information, to strengthen transparency in the virtual asset market (press release, in Korean)",
      ko: "가상자산시장의 투명성 강화를 위한 「특정금융정보법 시행령」 개정안 국무회의 의결 (보도자료)",
    },
    date: { en: "11 Aug 2026", ko: "2026년 8월 11일" },
  },
  {
    id: "ct",
    n: 2,
    url: "https://cointelegraph.com/news/south-korea-travel-rule-threshold-crypto-transfers",
    kind: "press",
    by: { en: "Cointelegraph", ko: "Cointelegraph" },
    title: {
      en: "South Korea drops Travel Rule threshold for crypto transfers",
      ko: "South Korea drops Travel Rule threshold for crypto transfers",
    },
    date: { en: "11 Aug 2026", ko: "2026년 8월 11일" },
  },
  {
    id: "a21kr",
    n: 3,
    url: "https://www.21analytics.co/blog/south-korea-travel-rule-what-vasps-need-to-know/",
    kind: "guide",
    by: { en: "21 Analytics", ko: "21 Analytics" },
    title: {
      en: "South Korea's Travel Rule: What VASPs Need to Know",
      ko: "South Korea's Travel Rule: What VASPs Need to Know",
    },
    date: { en: "1 Sep 2026", ko: "2026년 9월 1일" },
  },
  {
    id: "hkma",
    n: 4,
    url: "https://www.hkma.gov.hk/eng/news-and-media/press-releases/2026/04/20260410-4/",
    kind: "primary",
    by: { en: "Hong Kong Monetary Authority", ko: "홍콩금융관리국(HKMA)" },
    title: {
      en: "Granting of stablecoin issuer licences (press release)",
      ko: "Granting of stablecoin issuer licences (보도자료)",
    },
    date: { en: "10 Apr 2026", ko: "2026년 4월 10일" },
  },
  {
    id: "a21hk",
    n: 5,
    url: "https://www.21analytics.co/travel-rule-regulations/hong-kong-travel-rule-regulation/",
    kind: "guide",
    by: { en: "21 Analytics", ko: "21 Analytics" },
    title: {
      en: "Hong Kong Crypto Travel Rule: SFC Requirements",
      ko: "Hong Kong Crypto Travel Rule: SFC Requirements",
    },
    date: { en: "updated 6 Nov 2026", ko: "2026년 11월 6일 갱신" },
  },
];

type Badge = { tone: "neutral" | "warning"; t: string };
type Jur = {
  id: "korea" | "hong-kong";
  title: string;
  badges: Badge[];
  what: Point[];
  how: string[];
  not: string;
};

const en = {
  sceneLabel: "Regulation Map",
  h1: ["Two rulebooks,", "one payment."],
  copy: [
    "Korea and Hong Kong both ask who is behind a transfer.",
    "Read what each rule says, what is already in force and",
    "what is only approved, with sources and our reading.",
  ],
  cta: "Read the Rules",
  panel: { label: "Sources checked", value: "25 Nov 2026" },
  cardsLabel: "Jump to a jurisdiction",
  cards: [
    {
      id: "korea",
      code: "KR",
      name: "South Korea",
      subject: "Zero threshold",
      status: "Approved, not yet enforced",
      button: "Korea Rules",
    },
    {
      id: "hong-kong",
      code: "HK",
      name: "Hong Kong",
      subject: "Travel Rule",
      status: "In force",
      button: "Hong Kong Rules",
    },
  ],

  noteTitle: "Our Reading of Public Sources, Not Legal Advice",
  note: "TravelPass is a prototype and a reference design: not legal compliance, not audited, not a licensed service. Every fact below has a numbered source at the end of the page. Where a source is an industry guide and not the regulator, the page says so.",

  glanceEyebrow: "Regulation Map",
  glanceTitle: ["Two Rules,", "Side by Side"],
  glanceLead:
    "Both rules ask the same question: who is sending this transfer, and who is receiving it? They differ on when the question applies and on what has to be sent.",
  glanceHead: ["South Korea", "Hong Kong", "TravelPass demo"],
  glance: [
    [
      "Status",
      {
        t: "The Travel Rule has applied between registered providers since 25 March 2022. The change that removes the threshold was approved by the Cabinet on 11 August 2026 and is not yet enforced.",
        r: ["fsc", "a21kr"],
      },
      {
        t: "The Travel Rule has been live for virtual asset service providers since 1 June 2023. The supervisor is the Securities and Futures Commission (SFC).",
        r: ["a21hk"],
      },
      { t: "A prototype, not a licensed service. It behaves as if the zero threshold already applied." },
    ],
    [
      "Threshold",
      {
        t: "KRW 1 million today. The approved change removes it, so every transfer between registered providers is covered. It takes effect six months after the decree is promulgated; 21 Analytics expects February 2027.",
        r: ["fsc", "ct", "a21kr"],
      },
      {
        t: "HKD 8,000 (about USD 1,000). Information is required whatever the value, with fewer fields below the line.",
        r: ["a21hk"],
      },
      { t: 'None. Every payment gets a Travel Rule record, and each Agent Card says `travelRuleThresholdUsd: "0"`.' },
    ],
    [
      "What Is Named",
      {
        t: "Originator and beneficiary: full name and wallet address. For a corporation, its name and its representative's name too.",
        r: ["a21kr"],
      },
      {
        t: "Originator and beneficiary: name and account number (or a unique reference). From HKD 8,000 also the originator's address, ID number, or date and place of birth.",
        r: ["a21hk"],
      },
      {
        t: "Both sides: legal name, country, wallet address, institution name and a national identifier or an address. A Korean institution adds its representative's name.",
      },
    ],
  ] as [string, Cell, Cell, Cell][],

  whatTitle: "What the Rule Asks",
  howTitle: "How TravelPass Answers",
  notTitle: "Not Covered Here",
  jurEyebrow: "Jurisdictions",
  jurTitle: ["One Card", "for Each Rule"],
  jurLead:
    "What each rule asks, with its sources, and how the demo answers it. The checks named here are the ones the app runs and shows.",
  kr: {
    id: "korea",
    title: "South Korea",
    badges: [
      { tone: "neutral", t: "Travel Rule in force since 25 Mar 2022" },
      { tone: "warning", t: "Zero threshold: approved, not yet enforced" },
    ],
    what: [
      {
        t: "Today every transfer of KRW 1 million or more between registered providers must carry sender and recipient information. The approved change covers every transfer, whatever the amount.",
        r: ["fsc", "ct"],
      },
      {
        t: "The reason is splitting. The regulator's example: about KRW 200 million paid into an exchange, bought as USDT and withdrawn in 216 transfers, each under KRW 1 million.",
        r: ["fsc", "ct"],
      },
      {
        t: "The receiving provider has to secure the information. If something is missing it asks for it and may refuse the transaction; the counterparty has three business days to answer.",
        r: ["fsc", "a21kr"],
      },
      {
        t: "Named: the full name and wallet address of the originator and the beneficiary. For a corporation or organisation, its name and its representative's name too.",
        r: ["a21kr"],
      },
      {
        t: "Overseas providers and personal wallets are allowed by risk: low-risk overseas exchanges are allowed, other overseas exchanges and personal wallets when sender and recipient are the same person, and high-risk counterparties are prohibited. From KRW 10 million the provider must run its own suspicious-transaction monitoring.",
        r: ["fsc", "ct", "a21kr"],
      },
      {
        t: "Timing: the Travel Rule part takes effect six months after the decree is promulgated. 21 Analytics expects February 2027 and notes that these requirements are approved by the regulators but not yet enforced.",
        r: ["fsc", "a21kr"],
      },
    ],
    how: [
      "No threshold from the first payment. Every payment is cleared or refused before the payer signs. Clearances and institutional refusals are recorded on the ledger; a coordinator cancellation is kept in the flow log.",
      "Corporation and representative: the completeness check (`TRAVEL_RULE_COMPLETE`) needs the legal name, the country, a wallet address, the institution's name and a national identifier or an address. When an institution in the transfer is Korean it also needs the representative's name (`krProfile`). A gap refuses the payment with `TRAVEL_RULE_INCOMPLETE`.",
      "Missing information: the beneficiary institution can answer with a rejection that carries no personal data (the `rejected` message), so nothing is settled on an incomplete record.",
      "Splitting: `STRUCTURING` raises a review when three or more payments, each below the mandate's per-payment limit, go to the same payee within 120 seconds. The demo treats a review as a refusal (scenario S5b: four 0.30 USD slices in 60 seconds).",
      "High-risk counterparties: `COUNTERPARTY_RISK` fails a payment when the regulator rates the other institution high risk (the demo's ratings are fictional).",
      "Information before settlement: both institutions exchange, screen and sign the record first. A person then approves before the payment is signed and again before it is submitted.",
    ],
    not: "Not built: the KRW 10 million monitoring duty (a provider's own system), personal-wallet ownership checks, and any KRW stablecoin (none is used; KRW amounts are indicative display only).",
  } as Jur,
  hk: {
    id: "hong-kong",
    title: "Hong Kong",
    badges: [{ tone: "neutral", t: "Travel Rule in force since 1 Jun 2023" }],
    what: [
      {
        t: "Supervisor: the Securities and Futures Commission (SFC). The Travel Rule has been live for virtual asset service providers since 1 June 2023.",
        r: ["a21hk"],
      },
      {
        t: "Information is required whatever the value. From HKD 8,000 (about USD 1,000) it is the originator's name and account number (or a unique reference), the originator's address, ID number or date and place of birth, and the beneficiary's name and account number. Below that: the names and account numbers only.",
        r: ["a21hk"],
      },
      { t: "It has to be exchanged before or at the same time as the transfer.", r: ["a21hk"] },
      {
        t: "Transfers to or from self-hosted wallets: the information is collected and the provider assesses the risk.",
        r: ["a21hk"],
      },
      {
        t: "Due diligence on the counterparty is mandatory: its business, its reputation, the quality of the AML supervision it is under and its controls, with senior management approval.",
        r: ["a21hk"],
      },
      {
        t: "Stablecoins: on 10 April 2026 the HKMA granted stablecoin issuer licences under the Stablecoins Ordinance to Anchorpoint Financial Limited and The Hongkong and Shanghai Banking Corporation Limited. They said they intend to launch within a few months.",
        r: ["hkma"],
      },
    ],
    how: [
      "The same fields on every payment, so the demo does not depend on the HKD 8,000 line: both sides' legal name, country, wallet address, institution name and a national identifier or an address.",
      "Before the transfer: the record is exchanged, screened on both sides and signed by both institutions before the payment is signed or submitted.",
      "Counterparty checks: each institution screens the other side (registry status, deny list, watch list, risk rating and jurisdiction) and the result is recorded.",
      "Settlement: the demo settles in USDC (simulated in the sandbox; in the live runs, test USDC on Ethereum Sepolia through HSP's QA environment). It uses no HKD stablecoin.",
    ],
    not: "The SFC's own guideline was not re-read for this page: the Hong Kong figures come from one industry guide (21 Analytics, updated 6 November 2026). Check the guideline before relying on a threshold or a field. The demo pays only agents registered by an institution, so personal wallets are out of scope.",
  } as Jur,

  srcEyebrow: "Sources",
  srcTitle: ["Where This", "Comes From"],
  srcLead:
    "Numbered as in the text and checked on 25 November 2026. The regulator's own text is marked primary; the rest is press or an industry guide and should be checked against it.",
  kinds: { primary: "Primary", press: "Press", guide: "Industry guide" } as Record<Kind, string>,
  sourceWord: "Source",
  newTab: "opens in a new tab",

  keepGoing: "Keep Going",
  keepLead: "Watch the checks work in the demo, or read what is real and what is simulated.",
  linkRun: "Run a Payment",
  linkTrust: "Trust and Limits",
  linkDevelopers: "Developers",
};

const ko: typeof en = {
  sceneLabel: "규제 지도",
  h1: ["두 나라의 규정,", "하나의 결제."],
  copy: [
    "한국과 홍콩은 모두 이체 뒤에 누가 있는지 묻습니다.",
    "각 규정이 무엇을 말하는지, 이미 시행 중인 것과",
    "승인만 된 것을 출처와 우리의 해석으로 읽어 보세요.",
  ],
  cta: "규정 읽기",
  panel: { label: "출처 확인일", value: "2026년 11월 25일" },
  cardsLabel: "관할로 이동",
  cards: [
    {
      id: "korea",
      code: "KR",
      name: "대한민국",
      subject: "기준금액 폐지",
      status: "승인됨, 아직 시행 전",
      button: "한국 규정",
    },
    { id: "hong-kong", code: "HK", name: "홍콩", subject: "트래블룰", status: "시행 중", button: "홍콩 규정" },
  ],

  noteTitle: "공개 자료를 바탕으로 한 우리의 해석이며, 법률 자문이 아닙니다",
  note: "TravelPass는 프로토타입이자 참조 설계이며, 법적 준수가 아니고, 감사를 받지 않았으며, 인가된 서비스가 아닙니다. 아래의 모든 사실에는 페이지 끝에 번호가 붙은 출처가 있습니다. 출처가 규제기관이 아니라 업계 안내서인 경우에는 그렇게 표시합니다.",

  glanceEyebrow: "규제 지도",
  glanceTitle: ["두 규정을", "나란히"],
  glanceLead:
    "두 규정 모두 같은 질문을 합니다. 이 이체를 누가 보내고 누가 받는가? 질문이 언제부터 적용되는지, 무엇을 보내야 하는지가 다릅니다.",
  glanceHead: ["대한민국", "홍콩", "TravelPass 데모"],
  glance: [
    [
      "상태",
      {
        t: "트래블룰은 2022년 3월 25일부터 신고된 사업자 간 이체에 적용되고 있습니다. 기준금액을 없애는 개정안은 2026년 8월 11일 국무회의에서 의결되었으며 아직 시행 전입니다.",
        r: ["fsc", "a21kr"],
      },
      {
        t: "트래블룰은 2023년 6월 1일부터 가상자산 서비스 제공자에게 시행 중입니다. 감독기관은 증권선물위원회(SFC)입니다.",
        r: ["a21hk"],
      },
      { t: "프로토타입이며 인가된 서비스가 아닙니다. 기준금액 폐지가 이미 적용되는 것처럼 동작합니다." },
    ],
    [
      "기준금액",
      {
        t: "현재 100만 원입니다. 의결된 개정안은 이를 없애 신고된 사업자 간 모든 이체를 대상으로 합니다. 시행령 공포 후 6개월이 지난 날부터 시행되며, 21 Analytics는 2027년 2월을 예상합니다.",
        r: ["fsc", "ct", "a21kr"],
      },
      {
        t: "8,000 홍콩달러(약 1,000달러)입니다. 금액과 관계없이 정보가 필요하며, 이 선 아래에서는 항목이 적습니다.",
        r: ["a21hk"],
      },
      {
        t: '없음. 모든 결제에 트래블룰 기록이 생기며, 각 에이전트 카드에는 `travelRuleThresholdUsd: "0"`이 적혀 있습니다.',
      },
    ],
    [
      "표시되는 정보",
      {
        t: "송금인과 수취인의 성명과 지갑 주소입니다. 법인이나 단체는 이름과 대표자 이름도 제공합니다.",
        r: ["a21kr"],
      },
      {
        t: "송금인과 수취인의 이름과 계좌번호(또는 고유 참조값)입니다. 8,000 홍콩달러부터는 송금인의 주소, 신분증 번호 또는 생년월일과 출생지도 필요합니다.",
        r: ["a21hk"],
      },
      {
        t: "양쪽의 법인명, 국가, 지갑 주소, 기관명, 그리고 국가 식별자 또는 주소. 한국 기관은 대표자 이름을 더합니다.",
      },
    ],
  ],

  whatTitle: "규정이 요구하는 것",
  howTitle: "TravelPass의 대응",
  notTitle: "여기서 다루지 않는 것",
  jurEyebrow: "관할",
  jurTitle: ["규정마다", "카드 하나씩"],
  jurLead:
    "각 규정이 요구하는 것과 출처, 그리고 데모가 어떻게 대응하는지입니다. 여기 적힌 검사는 앱이 실제로 실행하고 보여 주는 것입니다.",
  kr: {
    id: "korea",
    title: "대한민국",
    badges: [
      { tone: "neutral", t: "트래블룰 2022년 3월 25일부터 시행 중" },
      { tone: "warning", t: "기준금액 폐지: 승인됨, 아직 시행 전" },
    ],
    what: [
      {
        t: "현재는 신고된 사업자 간 100만 원 이상 이체에 송금인·수취인 정보를 담아야 합니다. 의결된 개정안은 금액과 관계없이 모든 이체로 넓힙니다.",
        r: ["fsc", "ct"],
      },
      {
        t: "이유는 쪼개기 송금입니다. 규제기관의 예: 거래소에 약 2억 원을 입금해 USDT를 사고, 100만 원 미만씩 216번에 나누어 출금했습니다.",
        r: ["fsc", "ct"],
      },
      {
        t: "수취 사업자는 정보를 확보해야 합니다. 빠진 것이 있으면 요청하고 거래를 거절할 수 있으며, 상대방은 영업일 기준 3일 안에 답해야 합니다.",
        r: ["fsc", "a21kr"],
      },
      {
        t: "표시 정보: 송금인과 수취인의 성명과 지갑 주소. 법인이나 단체는 이름과 대표자 이름도 함께 제공합니다.",
        r: ["a21kr"],
      },
      {
        t: "해외 사업자와 개인지갑은 위험도에 따라 허용합니다. 저위험 해외 거래소는 허용하고, 그 밖의 해외 거래소와 개인지갑은 송금인과 수취인이 같을 때 허용하며, 고위험 상대는 금지합니다. 1,000만 원 이상은 사업자가 자체 의심거래 관리체계를 운영해야 합니다.",
        r: ["fsc", "ct", "a21kr"],
      },
      {
        t: "시기: 트래블룰 부분은 시행령 공포 후 6개월이 지난 날부터 시행됩니다. 21 Analytics는 2027년 2월을 예상하며, 이 요건이 규제기관의 승인을 받았지만 아직 시행되지 않았다고 밝힙니다.",
        r: ["fsc", "a21kr"],
      },
    ],
    how: [
      "첫 결제부터 기준금액이 없습니다. 모든 결제는 서명 전에 승인되거나 거절됩니다. 승인과 기관의 거절은 원장에 기록되고, 코디네이터 취소는 흐름 기록에 남습니다.",
      "법인과 대표자: 완전성 검사(`TRAVEL_RULE_COMPLETE`)는 법인명, 국가, 지갑 주소, 기관명, 그리고 국가 식별자 또는 주소를 요구합니다. 이체에 한국 기관이 있으면 대표자 이름(`krProfile`)도 필요합니다. 빠진 것이 있으면 `TRAVEL_RULE_INCOMPLETE`로 결제가 거절됩니다.",
      "정보 누락: 수취 기관은 개인정보가 없는 거절 메시지(`rejected`)로 답할 수 있으므로, 불완전한 기록으로는 아무것도 정산되지 않습니다.",
      "쪼개기: `STRUCTURING`은 건별 한도 미만인 결제 세 건 이상이 120초 안에 같은 수취인에게 가면 검토를 요구합니다. 데모는 검토를 거절로 처리합니다(시나리오 S5b: 60초 안에 0.30 USD 네 건).",
      "고위험 상대: 규제기관이 상대 기관을 고위험으로 분류하면 `COUNTERPARTY_RISK`가 결제를 거절합니다(데모의 등급은 가상입니다).",
      "정산 전 정보 교환: 두 기관이 먼저 기록을 교환하고 심사하고 서명합니다. 그다음 사람이 결제 서명 전에 한 번, 제출 전에 한 번 승인합니다.",
    ],
    not: "만들지 않은 것: 1,000만 원 모니터링 의무(사업자 자체 시스템), 개인지갑 소유 확인, 원화 스테이블코인(사용하지 않으며 원화 금액은 참고용 표시일 뿐입니다).",
  },
  hk: {
    id: "hong-kong",
    title: "홍콩",
    badges: [{ tone: "neutral", t: "트래블룰 2023년 6월 1일부터 시행 중" }],
    what: [
      {
        t: "감독기관: 증권선물위원회(SFC). 트래블룰은 2023년 6월 1일부터 가상자산 서비스 제공자에게 시행 중입니다.",
        r: ["a21hk"],
      },
      {
        t: "금액과 관계없이 정보가 필요합니다. 8,000 홍콩달러(약 1,000달러) 이상이면 송금인의 이름과 계좌번호(또는 고유 참조값), 송금인의 주소·신분증 번호 또는 생년월일과 출생지, 수취인의 이름과 계좌번호가 필요합니다. 그 미만이면 이름과 계좌번호만 필요합니다.",
        r: ["a21hk"],
      },
      { t: "정보는 이체 전이나 이체와 동시에 교환해야 합니다.", r: ["a21hk"] },
      { t: "개인지갑(self-hosted wallet)과의 이체: 정보를 수집하고 사업자가 위험을 평가합니다.", r: ["a21hk"] },
      {
        t: "상대방에 대한 실사는 의무입니다. 상대의 사업, 평판, 상대가 받는 자금세탁방지 감독의 수준과 통제를 살피고 경영진의 승인을 받습니다.",
        r: ["a21hk"],
      },
      {
        t: "스테이블코인: 2026년 4월 10일 HKMA가 스테이블코인 조례에 따라 Anchorpoint Financial Limited와 The Hongkong and Shanghai Banking Corporation Limited에 스테이블코인 발행 인가를 내주었습니다. 이들은 몇 달 안에 사업을 시작할 계획이라고 밝혔습니다.",
        r: ["hkma"],
      },
    ],
    how: [
      "모든 결제에 같은 항목: 데모는 8,000 홍콩달러 선에 의존하지 않습니다. 양쪽의 법인명, 국가, 지갑 주소, 기관명, 국가 식별자 또는 주소를 받습니다.",
      "이체 전: 기록을 교환하고, 양쪽에서 심사하고, 두 기관이 서명한 뒤에야 결제를 서명하거나 제출합니다.",
      "상대방 검사: 각 기관이 상대편을 심사하고(레지스트리 상태, 거래금지 목록, 감시 목록, 위험 등급, 관할) 결과를 기록합니다.",
      "정산: 데모는 USDC로 정산합니다(샌드박스에서는 모의, 라이브 실행에서는 HSP QA 환경을 통해 Ethereum Sepolia의 테스트 USDC). 홍콩달러 스테이블코인은 쓰지 않습니다.",
    ],
    not: "이 페이지를 쓰면서 SFC의 지침 원문은 다시 읽지 않았습니다. 홍콩 수치는 업계 안내서 한 곳(21 Analytics, 2026년 11월 6일 갱신)에서 가져왔습니다. 기준금액이나 항목에 의존하기 전에 지침을 확인하세요. 데모는 기관이 등록한 에이전트에게만 지급하므로 개인지갑은 범위 밖입니다.",
  },

  srcEyebrow: "출처",
  srcTitle: ["내용의", "출처"],
  srcLead:
    "본문과 같은 번호이며 2026년 11월 25일에 확인했습니다. 규제기관의 원문은 1차 자료로 표시했고, 나머지는 언론 보도나 업계 안내서이므로 원문과 대조해야 합니다.",
  kinds: { primary: "1차 자료", press: "언론 보도", guide: "업계 안내서" },
  sourceWord: "출처",
  newTab: "새 탭에서 열림",

  keepGoing: "이어서 보기",
  keepLead: "데모에서 검사가 어떻게 작동하는지 보거나, 무엇이 실제이고 무엇이 모의인지 읽어 보세요.",
  linkRun: "결제 실행하기",
  linkTrust: "신뢰와 한계",
  linkDevelopers: "개발자",
};

export const RG = { en, ko };
