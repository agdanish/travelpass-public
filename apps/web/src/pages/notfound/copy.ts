/**
 * Not-found scene and page copy, EN + KO. The Korean is a draft: listed in docs/design/ko-review.md. The title and the first
 * sentence of the body are the app's own strings (`notFoundTitle`, `notFoundBody` in i18n.tsx). The other three messages
 * (403, error, offline) are copy only: the app has no page for them, they say what each state means on this site. The facts
 * come from the repo itself (docs/SDD.md section 16, README.md): access tokens in live mode, a read-only static site, and
 * `pnpm demo` running the whole sandbox. Words in `backticks` are shown as code.
 */
export type Variant = { code: string; title: string; body: string; todo: string };

const en = {
  sceneLabel: "Page Not Found",
  lost: "This address leads nowhere...",
  looked: "Looked for",
  alsoTry: "Or start with the",
  join: " and ",
  end: ".",
  tagFaq: "FAQ",
  tagHow: "How It Works",
  cardsLabel: "Where to go",
  cardLanding: "TravelPass on one page",
  cardControlRoom: "Run a scenario and approve it",
  cardProof: "What is real, with its evidence",

  contEyebrow: "Other Messages",
  contTitle: ["When It Is Not", "a Missing Page"],
  contLead:
    "A missing page is one of four ways a screen can stop. Here are the other three, in the words this site uses.",
  todoLabel: "What to do",
  variants: [
    {
      code: "403",
      title: "Not Allowed",
      body: "In live mode the node checks an access token before it lets you approve a payment, freeze an agent or open a regulator record. The screen asked, and the node said no.",
      todo: "Enter the token in the field on that page. In the sandbox no token is needed, and the static site is read-only.",
    },
    {
      code: "Error",
      title: "Something Went Wrong",
      body: "A screen could not load its data, or the node answered with an error. Nothing on a screen moves money by itself: a payment only moves after a person has approved it, twice.",
      todo: "Reload the page. If it happens again, check Proof for what is recorded, or verify a payment by its id.",
    },
    {
      code: "Offline",
      title: "The Node Cannot Be Reached",
      body: "The Control Room, Compliance and Approvals read from the node service. Without it they have no live data.",
      todo: "Start the node (`pnpm demo` runs everything), or open the static site: it shows recorded data and says so on every screen.",
    },
  ] as Variant[],
};

const ko: typeof en = {
  sceneLabel: "페이지를 찾을 수 없습니다",
  lost: "이 주소는 어디로도 이어지지 않습니다...",
  looked: "요청한 주소",
  alsoTry: "먼저",
  join: "과 ",
  end: "을 살펴보세요.",
  tagFaq: "자주 묻는 질문",
  tagHow: "작동 방식",
  cardsLabel: "이동할 곳",
  cardLanding: "TravelPass를 한 페이지로",
  cardControlRoom: "시나리오를 실행하고 승인하기",
  cardProof: "무엇이 실제인지, 증거와 함께",

  contEyebrow: "다른 안내",
  contTitle: ["페이지가 없는 것이", "아닐 때"],
  contLead: "없는 페이지는 화면이 멈추는 네 가지 경우 중 하나입니다. 나머지 세 가지를 이 사이트의 표현으로 적었습니다.",
  todoLabel: "할 일",
  variants: [
    {
      code: "403",
      title: "허용되지 않음",
      body: "라이브 모드에서는 결제 승인, 에이전트 동결, 감독기관 기록 열람 전에 노드가 접근 토큰을 확인합니다. 화면이 요청했지만 노드가 거절했습니다.",
      todo: "해당 페이지의 토큰 입력란에 토큰을 넣으세요. 샌드박스에서는 토큰이 필요 없고, 정적 사이트는 읽기 전용입니다.",
    },
    {
      code: "오류",
      title: "문제가 생겼습니다",
      body: "화면이 데이터를 불러오지 못했거나 노드가 오류로 답했습니다. 화면에서 하는 일은 스스로 돈을 움직이지 않습니다. 결제는 사람이 두 번 승인한 뒤에만 이동합니다.",
      todo: "페이지를 새로 고치세요. 다시 생기면 증빙에서 기록된 내용을 확인하거나, 결제 ID로 결제를 검증하세요.",
    },
    {
      code: "오프라인",
      title: "노드에 연결할 수 없음",
      body: "컨트롤 룸, 컴플라이언스, 승인함은 노드 서비스에서 데이터를 읽습니다. 노드가 없으면 실시간 데이터가 없습니다.",
      todo: "노드를 시작하거나(`pnpm demo`가 모두 실행합니다) 정적 사이트를 여세요. 정적 사이트는 기록된 데이터를 보여 주며 모든 화면에 그렇게 표시합니다.",
    },
  ],
};

export const NF = { en, ko };
