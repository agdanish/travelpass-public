/**
 * FAQ scene and page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. Every answer says what the
 * prototype does today, and the facts come from the repo itself (docs/SDD.md, README.md, AGENTS.md), the same ones the
 * standalone FAQ page (apps/web/pages/faq.html) states. Words in `backticks` are shown as code.
 */
export type QA = {
  q: string;
  a: string;
  /** An in-app link shown after the answer. */
  link?: { label: string; path: string };
};
export type Group = { id: string; title: string; hint: string; items: QA[] };

const en = {
  sceneLabel: "Frequently asked questions",
  title: "Questions, Answered",
  basics: [
    {
      q: "What is TravelPass?",
      a: "TravelPass is a Know-Your-Agent Travel Rule for agent payments. When an AI agent acting for a client of one licensed institution pays an agent acting for a client of another, TravelPass carries the principal's signed mandate together with the Travel Rule data between the two institutions, screens both sides, asks a human to approve twice, pays through HashKey HSP (test USDC on Ethereum Sepolia) and anchors every decision on HSK Chain. HSP moves the money; TravelPass records delegated authority and institutional consent.",
    },
    {
      q: "Is TravelPass an official HashKey product?",
      a: "No. It is an independent project built for the HSK Chain Horizon Hackathon in Seoul (Track 2, Agent Payments & A2A Settlement). HashKey, HSP and HSK Chain are named in plain text only, and no HashKey logo or asset is used.",
    },
    {
      q: "What is real and what is simulated?",
      a: 'The protocol pieces are real code: the A2A messages, the encryption, the signatures and EIP-712 attestations, the contracts and the HSP client. The institutions, companies, people, KYC records and watch-lists are fictional, and one prototype operator runs both institutions. In the sandbox a guide-faithful mock of HSP settles on a local chain, and every screen says "Sandbox - simulated payment rail". The public demo site replays recorded responses of the sandbox engine in your browser, with no wallet, chain, HSP call or model. The live evidence is the recorded runs: HSP settled test USDC on Ethereum Sepolia, and HSK Chain mainnet and testnet recorded the clearances, settlements and refusals. Proof shows the recorded HSK testnet snapshot of 25 Nov 2026 and the Reviewer Path the 2 Dec 2026 mainnet runs; anything missing is shown as "unavailable", never invented.',
      link: { label: "Open Proof", path: "/proof" },
    },
    {
      q: "How can I try it?",
      a: "On the public demo site, open the Control Room: the scenarios replay in your browser. To run the sandbox yourself, clone the repository and run `pnpm demo` (it needs Node, pnpm and Foundry). It starts a local chain, deploys and seeds the contracts and serves the app at localhost:4000 with a simulated payment rail. In the Control Room, run S1 and approve twice; the other scenarios show a refusal, a payee swap, a step-up and structuring, and Compliance has the freeze and the regulator view.",
      link: { label: "Open the Control Room", path: "/app" },
    },
  ] as QA[],
  more: "More Answers",
  panelNav: "Pages",
  panelTagline: "The Know-Your-Agent Travel Rule for agent payments.",

  contEyebrow: "More Answers",
  contTitle: ["More Questions,", "by Topic"],
  contLead: (n: number) =>
    `${n} questions in all: the four above and the rest, grouped by topic. Every answer says what the prototype does today.`,
  count: (n: number) => `${n} questions`,
  groups: [
    {
      id: "rule",
      title: "Travel Rule and Mandates",
      hint: "What travels with the payment, who can read it and why Korea matters.",
      items: [
        {
          q: "What is the Know-Your-Agent Travel Rule?",
          a: "The Travel Rule makes institutions exchange originator and beneficiary data with a transfer. TravelPass adds the agent's authority to it: a mandate signed by the principal (purposes, limits, assets, jurisdictions, expiry) travels inside the Travel Rule envelope, and both institutions verify it before the payer signs.",
        },
        {
          q: "Why does this matter for agent payments in Korea?",
          a: "Korea will apply the Travel Rule to every transfer between registered exchanges, with no minimum amount, from February 2027 (approved; enforcement pending). Agent micro-payments would then all need originator and beneficiary data. The Travel Rule message (IVMS101) has no field for software acting on someone's behalf, and TravelPass carries that too.",
        },
        {
          q: "Who can read the Travel Rule data?",
          a: "It is encrypted (X25519 with XChaCha20-Poly1305) for the counterparty institution, the regulator and the sender only. The regulator view opens one record at a time after the app checks it against HSK Chain, and every access is logged. The regulator key is shared in this prototype, so whoever holds it can decrypt every envelope addressed to the regulator.",
          link: { label: "Open Compliance", path: "/compliance" },
        },
      ],
    },
    {
      id: "pay",
      title: "HSP Payments and Approvals",
      hint: "How the money moves, where a human decides and when a payment counts as done.",
      items: [
        {
          q: "How does a payment run through HSP?",
          a: "The vendor agent creates the HSP order with its registered address. TravelPass then runs prepare, verify-before-sign (10 checks), a human approval, sign, finalize, a second human approval, submit, and polls every 15 seconds, following the official HSP Agentic Payment guide.",
          link: { label: "How It Works", path: "/how-it-works" },
        },
        {
          q: "Can the AI approve or sign a payment?",
          a: "No. The AI proposes: a model turns an objective into bounded request fields and can word explanations. Deterministic code ranks the offers and decides, and a human approves twice, before signing and before submitting. The AI can never approve, sign, submit, freeze or change a verdict.",
          link: { label: "Trust and Limits", path: "/trust" },
        },
        {
          q: "When is a payment considered done?",
          a: "`payment-included` is not success. TravelPass stops at `payment-safe`, `payment-finalized` or `payment-failed`, then verifies the transfer on-chain itself before it settles the record and the vendor delivers. On Proof, `payment-safe` is labelled as not finalized.",
          link: { label: "Verify a Payment", path: "/verify" },
        },
      ],
    },
    {
      id: "chain",
      title: "HSK Chain and Proof",
      hint: "What is written on the chain, how authority is taken back and what a split payment looks like.",
      items: [
        {
          q: "What does TravelPass record on HSK Chain?",
          a: "A registry of institutions and agents, and a ledger where every clearance, settlement, refusal and freeze is a transaction. Only hashes are stored, never personal data. The contracts run on HSK Chain mainnet (chain 177) and testnet (chain 133). Proof lists the testnet addresses and transaction links; the recorded mainnet runs are on the Reviewer Path.",
          link: { label: "Open Proof", path: "/proof" },
        },
        {
          q: "How do you take an agent's authority back?",
          a: "Participating controlled signers recheck registry freezes before signing and submission, and the time from the freeze to the stopped payment is measured (scenario S4). A signature already issued cannot be recalled by this layer.",
        },
        {
          q: "What does STRUCTURING mean?",
          a: "A check that flags three payments below the limit to one payee within 120 seconds, the way an agent might try to split a payment to dodge a limit (scenario S5b).",
        },
      ],
    },
  ] as Group[],

  keepGoing: "Keep Going",
  keepLead: "Read the evidence, or see how the pieces fit.",
  linkProof: "Read the Proof",
  linkHow: "How It Works",
  linkTrust: "Trust and Limits",
  linkDevelopers: "Developers",
};

const ko: typeof en = {
  sceneLabel: "자주 묻는 질문",
  title: "궁금한 점, 답해 드립니다",
  basics: [
    {
      q: "TravelPass란 무엇인가요?",
      a: "TravelPass는 에이전트 결제를 위한 에이전트 신원 확인(Know-Your-Agent) 트래블룰입니다. 한 인가 기관 고객을 대신하는 AI 에이전트가 다른 기관 고객을 대신하는 에이전트에게 결제할 때, TravelPass는 위임인이 서명한 위임장을 트래블룰 데이터와 함께 두 기관 사이에 전달하고, 양쪽을 심사하며, 사람의 승인을 두 번 받고, HashKey HSP로 결제(Ethereum Sepolia의 테스트 USDC)한 뒤 모든 결정을 HSK 체인에 기록합니다. HSP는 돈을 옮기고, TravelPass는 위임된 권한과 기관의 동의를 기록합니다.",
    },
    {
      q: "TravelPass는 HashKey의 공식 제품인가요?",
      a: "아닙니다. 서울에서 열린 HSK Chain Horizon 해커톤(트랙 2, 에이전트 결제 및 A2A 정산)을 위해 만든 독립 프로젝트입니다. HashKey, HSP, HSK 체인은 글자로만 표기하며 HashKey 로고나 브랜드 자산은 쓰지 않습니다.",
    },
    {
      q: "무엇이 실제이고 무엇이 모의인가요?",
      a: '프로토콜 부분은 실제 코드입니다. A2A 메시지, 암호화, 서명과 EIP-712 사전 승인, 컨트랙트, HSP 클라이언트가 그렇습니다. 기관, 회사, 인물, KYC 기록, 감시 목록은 가상이며, 한 프로토타입 운영자가 두 기관을 모두 운영합니다. 샌드박스에서는 가이드를 충실히 따른 HSP 모의 환경이 로컬 체인에서 정산하며, 모든 화면에 "샌드박스 - 모의 결제망"이라고 표시합니다. 공개 데모 사이트는 샌드박스 엔진의 기록된 응답을 브라우저에서 재생하며, 지갑, 체인, HSP 호출, 모델을 쓰지 않습니다. 실제 증빙은 기록된 실행입니다. HSP가 Ethereum Sepolia에서 테스트 USDC를 정산했고, HSK 체인 메인넷과 테스트넷이 사전 승인, 정산, 거절을 기록했습니다. 증빙 페이지는 2026년 11월 25일의 HSK 테스트넷 기록 스냅샷을, 심사자 경로는 2026년 12월 2일의 메인넷 실행을 보여 주며, 없는 것은 지어내지 않고 "확인 불가"로 표시합니다.',
      link: { label: "증빙 보기", path: "/proof" },
    },
    {
      q: "어떻게 써 볼 수 있나요?",
      a: "공개 데모 사이트에서는 컨트롤 룸을 열면 시나리오가 브라우저에서 재생됩니다. 샌드박스를 직접 실행하려면 저장소를 받아 `pnpm demo`를 실행하세요(Node, pnpm, Foundry 필요). 로컬 체인을 띄우고 컨트랙트를 배포·초기화한 뒤, 모의 결제망이 있는 앱을 localhost:4000에서 제공합니다. 컨트롤 룸에서 S1을 실행하고 두 번 승인해 보세요. 나머지 시나리오는 거절, 수취인 변경, 추가 승인, 분할 결제를 보여 주며, 컴플라이언스에서 동결과 감독기관 열람을 볼 수 있습니다.",
      link: { label: "컨트롤 룸 열기", path: "/app" },
    },
  ],
  more: "더 많은 답변",
  panelNav: "페이지",
  panelTagline: "에이전트 결제를 위한 에이전트 신원 확인 트래블룰.",

  contEyebrow: "더 많은 답변",
  contTitle: ["주제별로 보는", "더 많은 질문"],
  contLead: (n) =>
    `모두 ${n}개의 질문입니다. 위의 네 가지와 나머지를 주제별로 모았습니다. 모든 답은 프로토타입이 오늘 실제로 하는 일을 말합니다.`,
  count: (n) => `질문 ${n}개`,
  groups: [
    {
      id: "rule",
      title: "트래블룰과 위임장",
      hint: "결제와 함께 무엇이 전달되는지, 누가 읽을 수 있는지, 왜 한국이 중요한지.",
      items: [
        {
          q: "에이전트 신원 확인 트래블룰이란 무엇인가요?",
          a: "트래블룰은 금융기관이 이체와 함께 송신인과 수취인 정보를 주고받게 하는 규칙입니다. TravelPass는 여기에 에이전트의 권한을 더합니다. 위임인이 서명한 위임장(목적, 한도, 자산, 관할, 만료)이 트래블룰 봉투 안에 담겨 전달되고, 두 기관은 서명하기 전에 이를 검증합니다.",
        },
        {
          q: "한국의 에이전트 결제에 왜 중요한가요?",
          a: "한국은 2027년 2월부터 등록된 거래소 간의 모든 이체에 최소 금액 없이 트래블룰을 적용할 예정입니다(승인됨, 시행 대기). 그러면 에이전트의 소액 결제도 모두 송신인과 수취인 정보가 필요해집니다. 트래블룰 메시지 형식(IVMS101)에는 누군가를 대신해 움직이는 소프트웨어를 나타내는 항목이 없는데, TravelPass가 그것도 함께 전달합니다.",
        },
        {
          q: "트래블룰 데이터는 누가 읽을 수 있나요?",
          a: "상대 기관, 감독기관, 보내는 쪽만 읽을 수 있도록 암호화됩니다(X25519, XChaCha20-Poly1305). 감독기관 화면은 앱이 HSK 체인과 대조해 확인한 뒤에 기록을 한 번에 하나씩 열며, 모든 열람은 기록됩니다. 이 프로토타입에서는 감독기관 키가 공유되므로, 키를 가진 쪽은 감독기관 앞으로 암호화된 모든 봉투를 복호화할 수 있습니다.",
          link: { label: "컴플라이언스 열기", path: "/compliance" },
        },
      ],
    },
    {
      id: "pay",
      title: "HSP 결제와 승인",
      hint: "돈이 어떻게 움직이는지, 사람이 어디서 결정하는지, 결제가 언제 끝난 것으로 보는지.",
      items: [
        {
          q: "HSP에서 결제는 어떻게 진행되나요?",
          a: "판매 에이전트가 자신의 등록된 주소로 HSP 주문을 만듭니다. 그다음 TravelPass가 준비, 서명 전 검증(10개 항목), 사람의 승인, 서명, 마무리, 두 번째 사람의 승인, 제출을 차례로 실행하고, 공식 HSP 에이전트 결제 가이드에 따라 15초마다 상태를 확인합니다.",
          link: { label: "작동 방식", path: "/how-it-works" },
        },
        {
          q: "AI가 결제를 승인하거나 서명할 수 있나요?",
          a: "아니요. AI는 제안할 뿐입니다. 모델은 목표를 제한된 요청 필드로 바꾸고 설명 문구를 다듬을 수 있습니다. 제안의 순위와 판정은 결정론적 코드가 정하고, 사람이 서명 전과 제출 전, 두 번 승인합니다. AI는 승인, 서명, 제출, 동결을 하거나 판정을 바꿀 수 없습니다.",
          link: { label: "신뢰와 한계", path: "/trust" },
        },
        {
          q: "결제는 언제 끝난 것으로 보나요?",
          a: "`payment-included`는 성공이 아닙니다. TravelPass는 `payment-safe`, `payment-finalized`, `payment-failed` 중 하나에서 멈추고, 기록을 정산하고 판매자가 납품하기 전에 온체인에서 직접 이체를 검증합니다. 증빙 페이지에서는 `payment-safe`를 최종 확정이 아닌 것으로 표시합니다.",
          link: { label: "결제 검증", path: "/verify" },
        },
      ],
    },
    {
      id: "chain",
      title: "HSK 체인과 증빙",
      hint: "체인에 무엇을 기록하는지, 권한을 어떻게 거두는지, 분할 결제가 어떤 모습인지.",
      items: [
        {
          q: "TravelPass는 HSK 체인에 무엇을 기록하나요?",
          a: "기관과 에이전트의 레지스트리, 그리고 승인·정산·거절·동결이 모두 트랜잭션으로 남는 원장입니다. 저장되는 것은 해시뿐이며 개인정보는 저장하지 않습니다. 컨트랙트는 HSK 체인 메인넷(체인 177)과 테스트넷(체인 133)에서 운영됩니다. 증빙 페이지에는 테스트넷 주소와 트랜잭션 링크가, 심사자 경로에는 기록된 메인넷 실행이 있습니다.",
          link: { label: "증빙 보기", path: "/proof" },
        },
        {
          q: "에이전트의 권한은 어떻게 거두나요?",
          a: "참여 서명 서비스가 서명·제출 전에 레지스트리 동결 상태를 확인하고, 동결부터 결제 중단까지의 시간을 측정합니다(시나리오 S4). 이미 발급한 토큰 서명은 이 계층에서 회수할 수 없습니다.",
        },
        {
          q: "STRUCTURING은 무슨 뜻인가요?",
          a: "에이전트가 한도를 피하려고 결제를 쪼개는 것처럼, 한도 미만의 결제 세 건이 120초 안에 한 수취인에게 가면 표시하는 검사입니다(시나리오 S5b).",
        },
      ],
    },
  ],

  keepGoing: "이어서 보기",
  keepLead: "증빙을 읽거나, 각 부분이 어떻게 맞물리는지 확인하세요.",
  linkProof: "증빙 읽기",
  linkHow: "작동 방식",
  linkTrust: "신뢰와 한계",
  linkDevelopers: "개발자",
};

export const FQ = { en, ko };
