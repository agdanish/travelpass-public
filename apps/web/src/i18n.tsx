import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

export type Lang = "en" | "ko";

const S = {
  controlRoom: { en: "Control Room", ko: "컨트롤 룸" },
  compliance: { en: "Compliance", ko: "컴플라이언스" },
  approvals: { en: "Approvals", ko: "승인함" },
  agentRegistry: { en: "Agent Registry", ko: "에이전트 레지스트리" },
  institutions: { en: "Institutions", ko: "기관" },
  mandates: { en: "Mandates", ko: "위임장" },
  trust: { en: "Trust and Limits", ko: "신뢰와 한계" },
  useCases: { en: "Statuses and Use Cases", ko: "상태와 활용 사례" },
  developers: { en: "Developers", ko: "개발자" },
  regulation: { en: "Regulation Map", ko: "규제 지도" },
  audit: { en: "Audit Log", ko: "감사 로그" },
  proof: { en: "Proof", ko: "증빙" },
  about: { en: "About", ko: "소개" },
  judge: { en: "Reviewer Path", ko: "심사자 경로" },
  // The mode label (header chip, popover, footer line) replaced the full-width banner; see docs/design/ko-review.md.
  chipSandbox: { en: "Sandbox", ko: "샌드박스" },
  sandboxName: { en: "Sandbox - simulated payment rail", ko: "샌드박스 - 모의 결제망" },
  chipLive: { en: "Live Testnet Evidence", ko: "라이브 테스트넷 증빙" },
  chipBodySandbox: {
    en: "Every institution, agent and payment on this page is fictional and runs on a simulated payment rail. No real transaction is made. Live evidence from HSK Chain testnet is on Proof.",
    ko: "이 페이지의 모든 기관, 에이전트, 결제는 가상이며 모의 결제망에서 실행됩니다. 실제 거래는 발생하지 않습니다. HSK 체인 테스트넷의 실제 증빙은 증빙 페이지에 있습니다.",
  },
  chipBodyRecorded: {
    en: "No TravelPass node runs behind this site, so no payment is made and no chain is touched. On the public demo site, scenario runs replay the sandbox engine's recorded responses in your browser. Any numbers are a snapshot recorded earlier in proof.json; the badge beside them says whether that run used the sandbox (a simulated payment rail) or live HSP QA. Live testnet evidence is on Proof.",
    ko: "이 사이트 뒤에는 TravelPass 노드가 실행되지 않으므로 결제가 발생하지 않고 체인도 건드리지 않습니다. 공개 데모 사이트에서 시나리오를 실행하면 샌드박스 엔진의 기록된 응답이 브라우저에서 재생됩니다. 수치는 이전에 proof.json에 기록한 스냅샷이며, 옆의 표시가 그 실행이 샌드박스(모의 결제망)인지 라이브 HSP QA인지 알려 줍니다. 실제 테스트넷 증빙은 증빙 페이지에 있습니다.",
  },
  chipBodyLive: {
    en: "This page shows evidence from real runs on HSK Chain testnet and the HashKey HSP QA environment, paid in test USDC on Ethereum Sepolia. Open any transaction in the block explorer and check it yourself.",
    ko: "이 페이지는 HSK 체인 테스트넷과 HashKey HSP QA 환경에서 실제로 실행한 증빙을 보여 주며, 결제는 Ethereum Sepolia의 테스트 USDC로 이루어졌습니다. 거래를 블록 탐색기에서 열어 직접 확인해 보세요.",
  },
  chipBodyLiveRecorded: {
    en: "This page shows evidence recorded from real runs on HSK Chain testnet and the HashKey HSP QA environment, paid in test USDC on Ethereum Sepolia. Open any transaction in the block explorer and check it yourself.",
    ko: "이 페이지는 HSK 체인 테스트넷과 HashKey HSP QA 환경에서 실제로 실행해 기록한 증빙을 보여 주며, 결제는 Ethereum Sepolia의 테스트 USDC로 이루어졌습니다. 거래를 블록 탐색기에서 열어 직접 확인해 보세요.",
  },
  footerSandbox: {
    en: "Sandbox - simulated payment rail. A page that shows live testnet evidence says so in the label beside the language switch.",
    ko: "샌드박스 - 모의 결제망. 실제 테스트넷 증빙을 보여 주는 페이지는 언어 전환 옆 표시에 그렇게 적혀 있습니다.",
  },
  footer: {
    en: "All institutions, companies and people shown are fictional. Prototype: not legal compliance, not audited, not a licensed service.",
    ko: "표시된 모든 기관·회사·인물은 가상입니다. 프로토타입이며 법적 준수, 감사 또는 인가 서비스가 아닙니다.",
  },
  scenarios: { en: "Scenarios", ko: "시나리오" },
  run: { en: "Run", ko: "실행" },
  timeline: { en: "Live Timeline", ko: "실시간 타임라인" },
  flows: { en: "Recent Flows", ko: "최근 흐름" },
  agents: { en: "Agents (On-Chain Status)", ko: "에이전트 (온체인 상태)" },
  approvalNeeded: { en: "Your approval is needed", ko: "승인이 필요합니다" },
  approve: { en: "Approve", ko: "승인" },
  decline: { en: "Decline", ko: "거절" },
  recipient: { en: "Recipient (pay_to)", ko: "수취인 (pay_to)" },
  payer: { en: "Payer", ko: "지급인" },
  raw: { en: "Raw Authorization Amount (Raw Units)", ko: "원시 승인 금액 (원시 단위)" },
  human: { en: "Human-Readable Amount", ko: "표시 금액" },
  network: { en: "Network", ko: "네트워크" },
  merchant: { en: "Team (merchant_name)", ko: "팀 (merchant_name)" },
  checks: { en: "TravelPass Checks", ko: "TravelPass 검사" },
  quoteExpires: { en: "Quote expires in", ko: "견적 만료까지" },
  freeze: { en: "Freeze", ko: "동결" },
  unfreeze: { en: "Unfreeze", ko: "동결 해제" },
  records: { en: "Records on HSK", ko: "HSK 기록" },
  regulator: { en: "Regulator", ko: "감독기관" },
  open: { en: "Open", ko: "열람" },
  accessLog: { en: "Access Log", ko: "열람 기록" },
  token: { en: "Access token (live mode)", ko: "접근 토큰 (라이브 모드)" },
  noFlows: { en: "No flows yet. Run a scenario.", ko: "아직 흐름이 없습니다. 시나리오를 실행하세요." },

  // ── Added by the design phase (docs/design/ko-review.md). The English is final; every Korean string below is a DRAFT: needs review. ──
  copy: { en: "Copy", ko: "복사" },
  copied: { en: "Copied", ko: "복사됨" },
  explorer: { en: "opens in the block explorer", ko: "블록 탐색기에서 열림" },
  unavailable: { en: "unavailable", ko: "확인 불가" },
  loading: { en: "Loading…", ko: "불러오는 중…" },
  skipToContent: { en: "Skip to Content", ko: "본문으로 건너뛰기" },
  themeToLight: { en: "Switch to the light theme", ko: "라이트 테마로 전환" },
  themeToDark: { en: "Switch to the dark theme", ko: "다크 테마로 전환" },
  proofLink: { en: "Open Proof", ko: "증빙 보기" },
  // On the static site a "run it" link leads to the recorded snapshot, so it says that instead of promising a run.
  runRecorded: { en: "See the Recorded Snapshot", ko: "기록된 스냅샷 보기" },
  nav: { en: "Main", ko: "주 메뉴" },
  footerBuiltOn: { en: "Built on HSK Chain · Payments via HashKey HSP", ko: "HSK 체인 기반 · HashKey HSP로 결제" },
  footerIndependent: {
    en: "Independent hackathon project, not an official HashKey product.",
    ko: "독립 해커톤 프로젝트이며 HashKey의 공식 제품이 아닙니다.",
  },
  footerCredit: {
    en: "Scene designs adapted from licensed Motionsites templates.",
    ko: "장면 디자인은 라이선스를 받은 Motionsites 템플릿을 바탕으로 만들었습니다.",
  },
  fictionalTag: { en: "fictional", ko: "가상" },
  trustScreened: { en: "Screened", ko: "심사 완료" },
  trustCosigned: { en: "Co-signed", ko: "공동 서명" },
  trustAnchored: { en: "Anchored on HSK", ko: "HSK에 기록" },
  trustAnchoredSandbox: { en: "Anchored on the sandbox chain", ko: "샌드박스 체인에 기록" },

  // ── Added by the motion-pages phase (docs/design/ko-review.md). The Korean below is a DRAFT: needs review. ──
  home: { en: "Home", ko: "홈" },
  themeOnLight: { en: "Light theme on", ko: "라이트 테마를 켰습니다" },
  themeOnDark: { en: "Dark theme on", ko: "다크 테마를 켰습니다" },
  more: { en: "More", ko: "더보기" },
  language: { en: "Language", ko: "언어" },
  groupOperate: { en: "Operate", ko: "운영" },
  groupEvidence: { en: "Evidence", ko: "검증·증빙" },
  groupLearn: { en: "Learn", ko: "알아보기" },
  menu: { en: "Menu", ko: "메뉴" },
  openMenu: { en: "Open menu", ko: "메뉴 열기" },
  closeMenu: { en: "Close menu", ko: "메뉴 닫기" },
  faq: { en: "FAQ", ko: "자주 묻는 질문" },
  landing: { en: "Landing Page", ko: "소개 페이지" },
  videos: { en: "Demo Video", ko: "데모 영상" },
  buidl: { en: "DoraHacks BUIDL", ko: "DoraHacks BUIDL" },
  source: { en: "Source Code", ko: "소스 코드" },
  pageOpened: { en: "Page opened:", ko: "열린 페이지:" },
  receipt: { en: "Payment Receipt", ko: "결제 영수증" },
  verify: { en: "Verify Payment", ko: "결제 검증" },
  howItWorks: { en: "How It Works", ko: "작동 방식" },
  legal: { en: "Disclaimer and Privacy", ko: "고지 및 개인정보" },
  notFoundTitle: { en: "Page Not Found", ko: "페이지를 찾을 수 없습니다" },
  notFoundBody: {
    en: "This address does not match a page in TravelPass. Nothing was lost: head back to a page that exists.",
    ko: "이 주소와 일치하는 TravelPass 페이지가 없습니다. 잃어버린 것은 없으니, 있는 페이지로 돌아가세요.",
  },
  // ── Polish round (docs/design/ko-review.md, "Polish round"). Korean is a DRAFT. ──
  routeErrorTitle: { en: "This page could not load", ko: "이 페이지를 불러오지 못했습니다" },
  routeErrorBody: {
    en: "Part of the page did not arrive. This usually means the site was rebuilt while this tab was open, or the connection dropped. The error did not approve, sign or send anything. Try again, or reload.",
    ko: "페이지의 일부를 받지 못했습니다. 이 탭을 연 채로 사이트가 다시 빌드되었거나 연결이 끊겼을 때 흔히 생깁니다. 이 오류로 승인, 서명, 전송된 것은 없습니다. 다시 시도하거나 새로고침하세요.",
  },
  retry: { en: "Retry", ko: "다시 시도" },
  reloadPage: { en: "Reload the Page", ko: "페이지 새로고침" },
  errorDetail: { en: "Technical Detail", ko: "기술 정보" },
  rootErrorTitle: { en: "TravelPass stopped", ko: "TravelPass가 멈췄습니다" },
  rootErrorBody: {
    en: "Something failed in the page frame itself. Reloading starts it again; the records live on the server and on chain, not in this tab.",
    ko: "화면 틀 자체에서 문제가 생겼습니다. 새로고침하면 다시 시작됩니다. 기록은 이 탭이 아니라 서버와 체인에 있습니다.",
  },
} as const;

export type Key = keyof typeof S;
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (k: Key) => string }>({
  lang: "en",
  setLang: () => {},
  t: (k) => S[k].en,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const initial = (() => {
    try {
      return (localStorage.getItem("travelpass.lang") as Lang | null) ?? "en";
    } catch {
      return "en" as Lang;
    }
  })();
  const [lang, setLangState] = useState<Lang>(initial);
  // Keep <html lang> in step with the switch: screen readers pick the voice, and the Korean typography rules apply.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = (l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem("travelpass.lang", l);
    } catch {
      /* ignore */
    }
  };
  return <Ctx.Provider value={{ lang, setLang, t: (k) => S[k][lang] }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
