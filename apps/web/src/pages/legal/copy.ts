/**
 * Copy of the Disclaimer and privacy page (/legal): the scene on top (template "Signal ID") and the notice below it. Korean is a
 * draft (docs/design/ko-review.md). Every statement was checked against the repo: the browser keys against apps/web/src (api.ts,
 * i18n.tsx, theme-provider.tsx, scene/motion.ts, pages/verify/EyeScene.tsx), the node's tables against services/node/src/store.ts,
 * the absence of third-party requests against apps/web/src/pages/landing/robot.ts (three.js is bundled), the licences against the package files and the font folder.
 * Nothing here is legal advice, and it says so.
 */
export type Lang = "en" | "ko";

export type Clause = { id: string; title: string; text: string };
export type Entry = { id: string; names: string[]; kept: string; holds: string; lasts: string };
export type Block = { id: string; title: string; text: string };
export type CreditRow = { id: string; name: string; what: string; licence: string; note: string };

export type LegalCopy = {
  sceneLabel: string;
  chip: string;
  h1: [string, string];
  tagline: string;
  field: string;
  ghost: string;
  solid: string;
  ref: string;
  legal: { before: string; d: string; mid: string; p: string; after: string };

  disclaimer: { eyebrow: string; title: [string, string]; lead: string; clauses: Clause[] };

  privacy: {
    eyebrow: string;
    title: [string, string];
    lead: string;
    browser: { title: string; lead: string; entries: Entry[]; kept: string; lasts: string };
    blocks: Block[];
    leaves: { title: string; items: string[] };
    never: { title: string; items: string[] };
  };

  credits: { eyebrow: string; title: [string, string]; lead: string; rows: CreditRow[]; licence: string };

  more: { title: string; lead: string; questions: string; repo: string };
  links: { about: string; trust: string; faq: string; regulation: string; proof: string };
};

export const LG: Record<Lang, LegalCopy> = {
  en: {
    sceneLabel: "Disclaimer and Privacy",
    chip: "Disclaimer and Privacy",
    h1: ["Independent", "Project"],
    tagline: "Sandbox only. Fictional entities.",
    field: "Not an official HashKey, HSK Chain or HSP product.",
    ghost: "Read the Disclaimer",
    solid: "What Data Is Stored",
    ref: "Credits and Licences",
    legal: {
      before: "No sign-up, no cookies, no analytics. Read the ",
      d: "Disclaimer",
      mid: " and the ",
      p: "Privacy Notice",
      after: ".",
    },

    disclaimer: {
      eyebrow: "Disclaimer",
      title: ["An Independent Project,", "Not an Official Product"],
      lead: "TravelPass was built for the HSK Chain Horizon Hackathon Seoul. This is what it is, and what it is not.",
      clauses: [
        {
          id: "independent",
          title: "Independent",
          text: "TravelPass is an independent hackathon project. It is not an official HashKey, HSK Chain or HashKey HSP product, and it does not claim to be endorsed by any of them.",
        },
        {
          id: "names",
          title: "Names, Not Logos",
          text: "HashKey, HSK Chain and HSP appear as plain text, to say what the prototype connects to. No logo or other brand asset of theirs is used.",
        },
        {
          id: "sandbox",
          title: "A Sandbox",
          text: "The demo runs on a simulated payment rail, and every institution, company and person in it is fictional. Anything that is real is labelled as real, with its network: the 25 Nov 2026 HSK testnet snapshot on the Proof page and the 2 Dec 2026 HSK mainnet runs on the Reviewer Path.",
        },
        {
          id: "compliance",
          title: "Not Compliance",
          text: "TravelPass is a prototype and a reference design. It has not been audited and holds no licence, and using it does not make anyone compliant with the Travel Rule or any other rule. Nothing here is legal, tax or investment advice.",
        },
        {
          id: "sources",
          title: "Rules as We Read Them",
          text: "Our reading of the Korean and Hong Kong rules comes from the public sources listed on the Regulation map. Where a source is an industry guide and not the regulator, that page says so. Check the rule itself before you rely on anything here.",
        },
        {
          id: "amounts",
          title: "Amounts",
          text: "Won (KRW) amounts are indicative only. They are not a quote, and not an exchange rate to rely on.",
        },
        {
          id: "ai",
          title: "AI Text Is Advisory",
          text: "Drafts and explanations written by AI can help a reader, but they never approve, sign or submit a payment and never change an outcome. People decide.",
        },
        {
          id: "warranty",
          title: "No Warranty",
          text: "The software is provided as is, under the MIT licence in the source repository. Pages, links and live endpoints may change or go offline after the hackathon.",
        },
      ],
    },

    privacy: {
      eyebrow: "Privacy Notice",
      title: ["What Data Is", "Stored, and Where"],
      lead: "In short: no accounts, no cookies, no analytics, and the app pages load nothing from third parties. The rest of this section is the exact list.",
      browser: {
        title: "In Your Browser",
        lead: "A handful of small entries, all on your device. Clear the site's data in your browser and they are gone.",
        kept: "Kept in",
        lasts: "Lasts",
        entries: [
          {
            id: "lang",
            names: ["travelpass.lang"],
            kept: "Local storage",
            holds: "Your language choice, EN or KO.",
            lasts: "Until you clear it",
          },
          {
            id: "theme",
            names: ["travelpass.theme"],
            kept: "Local storage",
            holds: "Your theme choice, light or dark.",
            lasts: "Until you clear it",
          },
          {
            id: "token",
            names: ["travelpass.token.approver", "travelpass.token.admin", "travelpass.token.regulator"],
            kept: "Local storage",
            holds:
              "The access token you typed into the Approvals or Compliance console of your own node (empty in the sandbox). It is sent to that node as an Authorization header and nowhere else.",
            lasts: "Until you clear it",
          },
          {
            id: "motion",
            names: ["travelpass.motion"],
            kept: "Session storage",
            holds: "That animation was switched off with `?motion=off`.",
            lasts: "Until the tab closes",
          },
          {
            id: "intro",
            names: ["travelpass.verify.intro"],
            kept: "Session storage",
            holds: "That the intro of the Verify page has already played in this tab.",
            lasts: "Until the tab closes",
          },
        ],
      },
      blocks: [
        {
          id: "node",
          title: "On a Node You Run",
          text: "The demo node keeps its state in a local SQLite file on the machine that runs it: payment flows and their events, approvals, Travel Rule sessions, HSP calls, chain transactions, used nonces, velocity counters, the regulator access log and recorded HSP payments. In the demo all of it is about fictional entities. Nothing leaves that machine except what a live HSP or chain run sends on purpose.",
        },
        {
          id: "chain",
          title: "On the Chain",
          text: "The contracts exclude identity plaintext but publish wallet addresses, hashes, amounts and identifiers that can link payments. Chain data is public and cannot be deleted. The regulator API checks selected records, while its shared key can decrypt other available records; it is not cryptographic per-record access control.",
        },
        {
          id: "host",
          title: "On the Web Host",
          text: "Whoever hosts a copy of this site (GitHub Pages for the static build) may keep ordinary server logs: address, time, page. That is outside our control, and the app adds no analytics to it.",
        },
      ],
      leaves: {
        title: "What Leaves Your Device",
        items: [
          "Requests to the host that served the page, for the page, its scripts, fonts, pictures and videos. The app pages host all of these themselves.",
          "Calls to the API of your own node, if you run one. In live HSP mode that node sends the order and payment details HSP needs (payee, payer, amount) to HashKey HSP.",
          "The landing page's 3D scene is part of the app bundle, so no page loads a script from a third-party server.",
          "Links you click (block explorers, regulators, GitHub, DoraHacks) open other sites with their own policies.",
        ],
      },
      never: {
        title: "What This Site Never Does",
        items: [
          "Set a cookie.",
          "Run analytics, advertising or tracking scripts.",
          "Ask you to sign up or log in.",
          "Load a third-party font, script or picture in the app pages.",
        ],
      },
    },

    credits: {
      eyebrow: "Credits and Licences",
      title: ["Built on Other", "People's Work"],
      lead: "What this app uses, who made it and under which licence. Licence texts ship with the files.",
      licence: "Licence",
      rows: [
        {
          id: "scenes",
          name: "Scene Designs",
          what: "Scene designs adapted from licensed Motionsites templates.",
          licence: "Motionsites terms",
          note: "`docs/design/motion-licence.md` has the terms and the list of every self-hosted video and still.",
        },
        {
          id: "fonts",
          name: "Typefaces",
          what: "Poppins, Inter, JetBrains Mono, Quantico and Pretendard.",
          licence: "SIL Open Font License 1.1",
          note: "Self-hosted. The licence texts sit next to the files, in `apps/web/src/assets/fonts/LICENSE-*.txt`.",
        },
        {
          id: "icons",
          name: "Icons",
          what: "lucide-react 1.78.0.",
          licence: "ISC",
          note: "Bundled with the app.",
        },
        {
          id: "three",
          name: "3D Graphics",
          what: "three.js 0.169.0.",
          licence: "MIT",
          note: "The glass on the Mandates page follows the technique of vercel-labs/vgpu (MIT License, Copyright (c) Vercel, Inc.); no code was copied from it.",
        },
        {
          id: "code",
          name: "Source Code",
          what: "TravelPass.",
          licence: "MIT",
          note: "`LICENSE` in the source repository.",
        },
        {
          id: "sources",
          name: "Regulatory Sources",
          what: "Public rules and guides on the Korean and Hong Kong Travel Rule.",
          licence: "Their owners' terms",
          note: "Named, numbered and dated on the Regulation map.",
        },
      ],
    },

    more: {
      title: "Questions or Corrections",
      lead: "Found a mistake, or want something removed? Tell the author through the source repository.",
      questions: "Keep Going",
      repo: "Open the Source Repository",
    },
    links: {
      about: "What TravelPass Is",
      trust: "Trust and Limits",
      faq: "FAQ",
      regulation: "Regulation Map",
      proof: "Open Proof",
    },
  },

  ko: {
    sceneLabel: "고지 및 개인정보",
    chip: "고지 및 개인정보",
    h1: ["독립", "프로젝트"],
    tagline: "샌드박스 전용. 가상의 기관.",
    field: "HashKey, HSK 체인, HSP의 공식 제품이 아닙니다.",
    ghost: "고지 사항 읽기",
    solid: "저장되는 데이터",
    ref: "크레딧과 라이선스",
    legal: {
      before: "가입, 쿠키, 분석 도구가 없습니다. ",
      d: "고지 사항",
      mid: "과 ",
      p: "개인정보 안내",
      after: "를 확인하세요.",
    },

    disclaimer: {
      eyebrow: "고지 사항",
      title: ["독립 프로젝트이며,", "공식 제품이 아닙니다"],
      lead: "TravelPass는 HSK Chain Horizon Hackathon Seoul을 위해 만들었습니다. 무엇이고 무엇이 아닌지 정리했습니다.",
      clauses: [
        {
          id: "independent",
          title: "독립 프로젝트",
          text: "TravelPass는 독립적인 해커톤 프로젝트입니다. HashKey, HSK 체인, HashKey HSP의 공식 제품이 아니며, 이들의 보증을 받았다고 주장하지 않습니다.",
        },
        {
          id: "names",
          title: "이름만 사용",
          text: "HashKey, HSK 체인, HSP는 이 프로토타입이 무엇과 연결되는지 설명하기 위해 일반 텍스트로만 표기합니다. 이들의 로고나 다른 브랜드 자산은 사용하지 않습니다.",
        },
        {
          id: "sandbox",
          title: "샌드박스",
          text: "데모는 모의 결제망에서 동작하며, 등장하는 모든 기관, 회사, 인물은 가상입니다. 실제인 것은 실제라고 네트워크와 함께 표시합니다. 2026년 11월 25일의 HSK 테스트넷 스냅샷은 증빙 페이지에, 2026년 12월 2일의 HSK 메인넷 실행은 심사자 경로에 있습니다.",
        },
        {
          id: "compliance",
          title: "법적 준수가 아님",
          text: "TravelPass는 프로토타입이자 참조 설계입니다. 감사를 받지 않았고 인가도 없으며, 사용한다고 해서 트래블룰이나 다른 규정을 준수하게 되지 않습니다. 여기 있는 어떤 내용도 법률, 세무, 투자 자문이 아닙니다.",
        },
        {
          id: "sources",
          title: "우리가 읽은 규정",
          text: "한국과 홍콩 규정에 대한 설명은 규제 지도에 적은 공개 자료를 바탕으로 합니다. 자료가 규제 당국이 아니라 업계 가이드인 경우 그 페이지에 그렇게 적었습니다. 이곳의 내용에 의존하기 전에 규정 원문을 확인하세요.",
        },
        {
          id: "amounts",
          title: "금액",
          text: "원화(KRW) 금액은 참고용일 뿐이며, 견적이나 믿고 쓸 수 있는 환율이 아닙니다.",
        },
        {
          id: "ai",
          title: "AI 문구는 참고용",
          text: "AI가 쓴 초안과 설명은 읽는 사람을 도울 수 있지만, 결제를 승인, 서명, 제출하거나 결과를 바꾸지 않습니다. 결정은 사람이 합니다.",
        },
        {
          id: "warranty",
          title: "보증 없음",
          text: "소프트웨어는 소스 저장소의 MIT 라이선스에 따라 있는 그대로 제공됩니다. 해커톤 이후 페이지, 링크, 라이브 엔드포인트는 바뀌거나 중단될 수 있습니다.",
        },
      ],
    },

    privacy: {
      eyebrow: "개인정보 안내",
      title: ["어떤 데이터가", "어디에 저장되나요"],
      lead: "요약하면 계정도, 쿠키도, 분석 도구도 없고, 앱 페이지는 제3자로부터 아무것도 불러오지 않습니다. 이 섹션의 나머지는 정확한 목록입니다.",
      browser: {
        title: "내 브라우저에서",
        lead: "모두 내 기기에 있는 작은 항목들입니다. 브라우저에서 사이트 데이터를 지우면 사라집니다.",
        kept: "저장 위치",
        lasts: "보관 기간",
        entries: [
          {
            id: "lang",
            names: ["travelpass.lang"],
            kept: "로컬 저장소",
            holds: "선택한 언어(EN 또는 KO).",
            lasts: "직접 지울 때까지",
          },
          {
            id: "theme",
            names: ["travelpass.theme"],
            kept: "로컬 저장소",
            holds: "선택한 테마(라이트 또는 다크).",
            lasts: "직접 지울 때까지",
          },
          {
            id: "token",
            names: ["travelpass.token.approver", "travelpass.token.admin", "travelpass.token.regulator"],
            kept: "로컬 저장소",
            holds:
              "본인 노드의 승인 또는 컴플라이언스 콘솔에 입력한 액세스 토큰(샌드박스에서는 비어 있음). Authorization 헤더로 그 노드에만 전송되며 다른 곳으로는 보내지 않습니다.",
            lasts: "직접 지울 때까지",
          },
          {
            id: "motion",
            names: ["travelpass.motion"],
            kept: "세션 저장소",
            holds: "`?motion=off`로 애니메이션을 껐다는 표시.",
            lasts: "탭을 닫을 때까지",
          },
          {
            id: "intro",
            names: ["travelpass.verify.intro"],
            kept: "세션 저장소",
            holds: "이 탭에서 결제 검증 페이지의 인트로를 이미 재생했다는 표시.",
            lasts: "탭을 닫을 때까지",
          },
        ],
      },
      blocks: [
        {
          id: "node",
          title: "직접 실행하는 노드에서",
          text: "데모 노드는 실행하는 컴퓨터의 로컬 SQLite 파일에 상태를 저장합니다. 결제 흐름과 이벤트, 승인, 트래블룰 세션, HSP 호출, 체인 트랜잭션, 사용한 논스, 한도 집계, 규제 당국 열람 기록, 기록된 HSP 결제입니다. 데모에서는 모두 가상의 기관에 관한 내용입니다. 라이브 HSP 또는 체인 실행이 의도적으로 보내는 것 외에는 그 컴퓨터를 벗어나지 않습니다.",
        },
        {
          id: "chain",
          title: "체인에서",
          text: "컨트랙트에는 해시와 식별자만 기록하며 개인정보는 기록하지 않습니다. 체인 데이터는 공개되고 삭제할 수 없습니다.",
        },
        {
          id: "host",
          title: "웹 호스트에서",
          text: "이 사이트의 사본을 호스팅하는 곳(정적 빌드는 GitHub Pages)은 접속 주소, 시각, 페이지 같은 일반적인 서버 로그를 남길 수 있습니다. 이는 우리 통제 밖이며, 앱은 거기에 분석 도구를 더하지 않습니다.",
        },
      ],
      leaves: {
        title: "내 기기 밖으로 나가는 것",
        items: [
          "페이지와 스크립트, 글꼴, 그림, 영상을 받기 위해 페이지를 제공한 호스트로 보내는 요청. 앱 페이지는 이 모두를 직접 호스팅합니다.",
          "노드를 직접 실행한다면 그 노드의 API 호출. 라이브 HSP 모드에서는 그 노드가 HSP에 필요한 주문과 결제 정보(수취인, 지급인, 금액)를 HashKey HSP로 보냅니다.",
          "소개 페이지의 3D 장면은 앱에 포함되어 있어, 어떤 페이지도 제3자 서버에서 스크립트를 불러오지 않습니다.",
          "내가 누르는 링크(블록 탐색기, 규제 기관, GitHub, DoraHacks)는 자체 정책을 가진 다른 사이트를 엽니다.",
        ],
      },
      never: {
        title: "이 사이트가 하지 않는 일",
        items: [
          "쿠키를 설정하지 않습니다.",
          "분석, 광고, 추적 스크립트를 실행하지 않습니다.",
          "가입이나 로그인을 요구하지 않습니다.",
          "앱 페이지에서 제3자 글꼴, 스크립트, 그림을 불러오지 않습니다.",
        ],
      },
    },

    credits: {
      eyebrow: "크레딧과 라이선스",
      title: ["다른 사람들의", "작업 위에 지었습니다"],
      lead: "이 앱이 쓰는 것, 만든 사람, 라이선스입니다. 라이선스 전문은 파일과 함께 배포됩니다.",
      licence: "라이선스",
      rows: [
        {
          id: "scenes",
          name: "장면 디자인",
          what: "장면 디자인은 라이선스를 받은 Motionsites 템플릿을 바탕으로 만들었습니다.",
          licence: "Motionsites 약관",
          note: "`docs/design/motion-licence.md`에 약관과 직접 호스팅하는 모든 영상과 이미지의 목록이 있습니다.",
        },
        {
          id: "fonts",
          name: "글꼴",
          what: "Poppins, Inter, JetBrains Mono, Quantico, Pretendard.",
          licence: "SIL Open Font License 1.1",
          note: "직접 호스팅합니다. 라이선스 전문은 파일 옆 `apps/web/src/assets/fonts/LICENSE-*.txt`에 있습니다.",
        },
        {
          id: "icons",
          name: "아이콘",
          what: "lucide-react 1.78.0.",
          licence: "ISC",
          note: "앱에 포함되어 있습니다.",
        },
        {
          id: "three",
          name: "3D 그래픽",
          what: "three.js 0.169.0.",
          licence: "MIT",
          note: "위임장 페이지의 유리 효과는 vercel-labs/vgpu(MIT License, Copyright (c) Vercel, Inc.)의 기법을 따랐으며 코드는 가져오지 않았습니다.",
        },
        {
          id: "code",
          name: "소스 코드",
          what: "TravelPass.",
          licence: "MIT",
          note: "소스 저장소의 `LICENSE`.",
        },
        {
          id: "sources",
          name: "규제 자료",
          what: "한국과 홍콩 트래블룰에 관한 공개 규정과 가이드.",
          licence: "각 소유자의 약관",
          note: "규제 지도에 이름, 번호, 날짜와 함께 적었습니다.",
        },
      ],
    },

    more: {
      title: "질문이나 정정 요청",
      lead: "잘못된 내용을 찾았거나 삭제를 원하시나요? 소스 저장소를 통해 작성자에게 알려 주세요.",
      questions: "더 보기",
      repo: "소스 저장소 열기",
    },
    links: {
      about: "TravelPass란",
      trust: "신뢰와 한계",
      faq: "자주 묻는 질문",
      regulation: "규제 지도",
      proof: "증빙 보기",
    },
  },
};
