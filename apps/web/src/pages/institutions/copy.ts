/**
 * Institutions copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. Names, places and registry values
 * come from the node and are shown as served; only the page's own words are here.
 */
const en = {
  sceneLabel: "Institutions",
  h1: "Institutions",
  foot: "All three are fictional. Scroll to meet them.",
  fictional: "Fictional",
  panels: [
    {
      tag: "Institution 1 of 3",
      sub: "In the demo it is the sending side: the buyer's agent is its customer. It sends the Travel Rule request, opens the clearance and records the settlement.",
    },
    {
      tag: "Institution 2 of 3",
      sub: "In the demo it is the receiving side: sellers' agents are its customers. It verifies the mandate, screens the sender and co-signs the clearance.",
    },
    {
      tag: "Regulator, 3 of 3",
      sub: "It opens one record at a time, with its own key. Each opening is checked against HSK Chain first, and every access is logged.",
    },
  ],
  cta: "Read the Details",
  dots: (i: number, n: number) => `Show ${i} of ${n}`,

  listEyebrow: "Directory",
  listTitle: ["Who Is Who,", "in This Demo"],
  listLead:
    "Two institutions and one regulator, all fictional. Search them by name, role, place or status; each name opens its card below.",
  live: "Live from the node",
  recorded: "Recorded Snapshot",
  recordedNote:
    "This is the static site, so no node is running here. The names, places and roles are those of the demo world; the registry status and the customers are unavailable.",
  loadError: "The node could not be read, so the registry status and the customers are unavailable.",
  searchLabel: "Search institutions",
  searchPlaceholder: "Name, role, place, status",
  shown: (n: number, m: number) => `${n} of ${m} institutions`,
  noMatch: "No institution matches this search.",
  heads: ["Name", "Role", "Jurisdiction", "Status"],
  roles: {
    "HANGANG-KR": "Sending institution",
    "HARBOUR-HK": "Receiving institution",
    REGULATOR: "Regulator",
  } as Record<string, string>,
  roleOther: "Institution",
  openings: (n: number) => `${n} ${n === 1 ? "opening" : "openings"} logged`,

  cardsEyebrow: "The Three, One by One",
  cardsTitle: ["What Each", "One Does"],
  cardsLead:
    "The facts below are what the node serves for each institution, and what the code says it does in a payment.",
  about: {
    "HANGANG-KR":
      "The buyer's agent is its customer, so it is always the sending side: it sends the Travel Rule request, screens the other side's customer, opens the clearance and records the settlement. When the seller is also its customer, it is the receiving side too.",
    "HARBOUR-HK":
      "Sellers' agents are its customers. When one of them is paid, it is the receiving side: it answers the Travel Rule request, verifies the mandate, screens the sender and co-signs the clearance.",
    REGULATOR:
      "The supervisor opens one record at a time. The record is checked against HSK Chain, decrypted with the regulator key, and the access is logged.",
  } as Record<string, string>,
  aboutOther: "An institution of the demo world.",
  facts: {
    legal: "Legal Name",
    seat: "Seat",
    jurisdiction: "Jurisdiction",
    lei: "LEI (Demo Value)",
    risk: "Risk Tier",
    status: "Registry Status",
    signer: "Signer",
    customers: "Customers",
    noCustomers: "None listed",
    opened: "Records Opened",
    last: "Last Opening",
  },
  buyer: "Buyer Agent",
  seller: "Seller Agent",
  agentLink: (name: string) => `Open ${name} in the registry`,
  regulatorLink: "Open the Regulator View",

  keepGoing: "Keep Going",
  keepLead: "See the agents these institutions serve, watch them screen a payment, or read how the pieces fit.",
  linkAgents: "Agent Registry",
  linkCompliance: "Open Compliance",
  linkHow: "How It Works",
};

const ko: typeof en = {
  sceneLabel: "기관",
  h1: "기관",
  foot: "세 곳 모두 가상입니다. 스크롤해서 만나 보세요.",
  fictional: "가상",
  panels: [
    {
      tag: "기관 3곳 중 1",
      sub: "데모에서는 송신 기관입니다. 구매 에이전트가 이 기관의 고객이며, Travel Rule 요청을 보내고 사전 승인을 시작하며 정산을 기록합니다.",
    },
    {
      tag: "기관 3곳 중 2",
      sub: "데모에서는 수취 기관입니다. 판매 에이전트들이 이 기관의 고객이며, 위임장을 검증하고 송금인을 심사하며 사전 승인에 공동 서명합니다.",
    },
    {
      tag: "감독기관, 3곳 중 3",
      sub: "감독기관은 기록을 한 번에 하나씩, 자신의 키로 엽니다. 열람할 때마다 먼저 HSK 체인과 대조하며, 모든 열람은 기록됩니다.",
    },
  ],
  cta: "자세히 보기",
  dots: (i: number, n: number) => `${n}곳 중 ${i} 보기`,

  listEyebrow: "목록",
  listTitle: ["이 데모의", "구성원"],
  listLead:
    "기관 두 곳과 감독기관 하나, 모두 가상입니다. 이름, 역할, 지역, 상태로 검색하세요. 이름을 누르면 아래의 카드로 이동합니다.",
  live: "노드에서 직접 읽음",
  recorded: "기록된 스냅샷",
  recordedNote:
    "정적 사이트라서 여기에는 노드가 실행되지 않습니다. 이름, 지역, 역할은 데모 세계의 것이며, 레지스트리 상태와 고객은 확인할 수 없습니다.",
  loadError: "노드를 읽을 수 없어 레지스트리 상태와 고객을 확인할 수 없습니다.",
  searchLabel: "기관 검색",
  searchPlaceholder: "이름, 역할, 지역, 상태",
  shown: (n: number, m: number) => `기관 ${m}곳 중 ${n}곳`,
  noMatch: "이 검색에 맞는 기관이 없습니다.",
  heads: ["이름", "역할", "관할", "상태"],
  roles: {
    "HANGANG-KR": "송신 기관",
    "HARBOUR-HK": "수취 기관",
    REGULATOR: "감독기관",
  },
  roleOther: "기관",
  openings: (n: number) => `열람 ${n}건 기록됨`,

  cardsEyebrow: "세 곳을 하나씩",
  cardsTitle: ["각자 하는", "일"],
  cardsLead: "아래 내용은 노드가 각 기관에 대해 제공하는 값과, 결제에서 코드가 하도록 정한 일입니다.",
  about: {
    "HANGANG-KR":
      "구매 에이전트가 이 기관의 고객이므로 항상 송신 기관입니다. Travel Rule 요청을 보내고, 상대편 고객을 심사하고, 사전 승인을 시작하고, 정산을 기록합니다. 판매자도 이 기관의 고객이면 수취 기관도 맡습니다.",
    "HARBOUR-HK":
      "판매 에이전트들이 이 기관의 고객입니다. 그중 한 곳이 대금을 받을 때 수취 기관이 되어, Travel Rule 요청에 응답하고 위임장을 검증하고 송금인을 심사하며 사전 승인에 공동 서명합니다.",
    REGULATOR:
      "감독기관은 기록을 한 번에 하나씩 엽니다. HSK 체인과 대조하고 감독기관 키로 복호화하며, 열람은 기록됩니다.",
  },
  aboutOther: "데모 세계의 기관입니다.",
  facts: {
    legal: "법인명",
    seat: "소재지",
    jurisdiction: "관할",
    lei: "LEI(데모 값)",
    risk: "위험 등급",
    status: "레지스트리 상태",
    signer: "서명 주소",
    customers: "고객",
    noCustomers: "등록된 고객 없음",
    opened: "열람한 기록",
    last: "마지막 열람",
  },
  buyer: "구매 에이전트",
  seller: "판매 에이전트",
  agentLink: (name: string) => `레지스트리에서 ${name} 열기`,
  regulatorLink: "감독기관 화면 열기",

  keepGoing: "이어서 보기",
  keepLead:
    "이 기관들의 에이전트를 확인하거나, 결제를 심사하는 모습을 보거나, 구성 요소가 어떻게 맞물리는지 읽어 보세요.",
  linkAgents: "에이전트 레지스트리",
  linkCompliance: "컴플라이언스 열기",
  linkHow: "작동 방식",
};

export const IN = { en, ko };
