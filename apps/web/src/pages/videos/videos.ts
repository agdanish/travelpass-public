/**
 * The two demo videos and their chapters: the single source for the Videos page (`#/videos`).
 *
 * - `youtubeId` stays empty until the owner gives the URLs. An empty id never loads YouTube: play shows a short
 *   "Video link coming soon" note instead. Never put a made-up id here.
 * - Chapter start times (seconds) are the scene starts of the final renders (the edit decision lists
 *   `TravelPass_CutB.edl.json` / `TravelPass_CutA.edl.json`, 2 Dec 2026), floored to the second, so `?start=` lands on
 *   the first frame of the chapter. The planned times in `07_TIMING_MANIFEST.json` differ by up to a few seconds.
 * - Titles follow the video dossier (`07_TIMING_MANIFEST.json`), in Title Case (docs/design/COPY_STYLE.md); Korean uses
 *   the canonical glossary in docs/presentation/PRODUCT_TRUTH_REGISTER.md §6.
 */
export type CutId = "A" | "B";
export type L10n = { en: string; ko: string };

export type Video = {
  cut: CutId;
  /** YouTube video id (11 characters), empty until the owner publishes the video. */
  youtubeId: string;
  /** Runtime in seconds. */
  duration: number;
  title: L10n;
};

export const cutB: Video = {
  cut: "B",
  youtubeId: "Z0UYYgWX42g",
  duration: 544,
  title: { en: "Full Walkthrough", ko: "전체 둘러보기" },
};

export const cutA: Video = {
  cut: "A",
  youtubeId: "KfMyqRgD9v0",
  duration: 180,
  title: { en: "Competition Cut", ko: "3분 요약본" },
};

export const VIDEOS: Record<CutId, Video> = { A: cutA, B: cutB };

/** Public repository, for the wall's GitHub icon. */
export const REPO_URL = "https://github.com/agdanish/travelpass-public";

export type Chapter = {
  id: string;
  cut: CutId;
  /** Start in seconds within its cut. */
  start: number;
  title: L10n;
};

/** Every chapter of both cuts, in time order per cut (scene ids of the dossier). */
export const CHAPTERS: Chapter[] = [
  { id: "B01", cut: "B", start: 0, title: { en: "Opening: The Bare Instruction", ko: "시작: 맨 지시문" } },
  { id: "B02", cut: "B", start: 17, title: { en: "The Problem", ko: "문제" } },
  { id: "B03", cut: "B", start: 39, title: { en: "Reviewer Path and Proof Lens", ko: "심사자 경로와 증빙 렌즈" } },
  { id: "B04", cut: "B", start: 59, title: { en: "Landing: The Six Questions", ko: "소개 페이지: 여섯 가지 질문" } },
  { id: "B05", cut: "B", start: 80, title: { en: "How It Works", ko: "작동 방식" } },
  { id: "B06", cut: "B", start: 96, title: { en: "Control Room S1", ko: "컨트롤 룸 S1" } },
  { id: "B07", cut: "B", start: 132, title: { en: "Approvals Inbox", ko: "승인함" } },
  { id: "B08", cut: "B", start: 145, title: { en: "Payment Receipt", ko: "결제 영수증" } },
  { id: "B09", cut: "B", start: 159, title: { en: "AI Procurement", ko: "AI 조달" } },
  { id: "B10", cut: "B", start: 184, title: { en: "Live on HSK Mainnet", ko: "HSK Chain 메인넷 실증" } },
  { id: "B11", cut: "B", start: 213, title: { en: "Refusals S2 and S3", ko: "거절 S2와 S3" } },
  { id: "B12", cut: "B", start: 242, title: { en: "Receiving-Institution Veto", ko: "수취 기관 거부권" } },
  {
    id: "B13",
    cut: "B",
    start: 267,
    title: { en: "Compliance and the Regulator View", ko: "컴플라이언스와 규제 기관 화면" },
  },
  { id: "B14", cut: "B", start: 287, title: { en: "Proof Page", ko: "증빙 페이지" } },
  { id: "B15", cut: "B", start: 307, title: { en: "Verify a Bundle", ko: "증빙 번들 검증" } },
  { id: "B16", cut: "B", start: 325, title: { en: "One Command, Public Chains", ko: "명령 하나, 공개 체인" } },
  { id: "B17", cut: "B", start: 340, title: { en: "Evidence Register and Tamper", ko: "증빙 등록부와 변조 거부" } },
  { id: "B18", cut: "B", start: 358, title: { en: "Mandates", ko: "위임장" } },
  { id: "B19", cut: "B", start: 373, title: { en: "Agent Registry", ko: "에이전트 레지스트리" } },
  { id: "B20", cut: "B", start: 383, title: { en: "Institutions", ko: "기관" } },
  { id: "B21", cut: "B", start: 397, title: { en: "Audit Log", ko: "감사 로그" } },
  { id: "B22", cut: "B", start: 413, title: { en: "Statuses and Use Cases", ko: "상태와 활용 사례" } },
  { id: "B23", cut: "B", start: 421, title: { en: "Trust and Limits", ko: "신뢰와 한계" } },
  { id: "B24", cut: "B", start: 440, title: { en: "Regulation Map", ko: "규제 지도" } },
  { id: "B25", cut: "B", start: 453, title: { en: "Developers", ko: "개발자" } },
  { id: "B26", cut: "B", start: 465, title: { en: "About, FAQ, Legal, 404", ko: "소개, FAQ, 법적 고지, 404" } },
  { id: "B27", cut: "B", start: 482, title: { en: "Korean, Light and Dark", ko: "한국어, 라이트와 다크" } },
  { id: "B28", cut: "B", start: 497, title: { en: "Why It Matters to HashKey", ko: "HashKey에 중요한 이유" } },
  { id: "B29", cut: "B", start: 522, title: { en: "Close", ko: "마무리" } },
  { id: "A1", cut: "A", start: 0, title: { en: "Cold Open: The Bare Instruction", ko: "콜드 오픈: 맨 지시문" } },
  { id: "A2", cut: "A", start: 13, title: { en: "The Problem", ko: "문제" } },
  { id: "A3", cut: "A", start: 29, title: { en: "The Reveal: Five Beats", ko: "공개: 다섯 단계" } },
  { id: "A4", cut: "A", start: 42, title: { en: "The Journey: S1", ko: "여정: S1" } },
  { id: "A5", cut: "A", start: 78, title: { en: "Live on HSK Mainnet", ko: "HSK Chain 메인넷 실증" } },
  { id: "A6", cut: "A", start: 106, title: { en: "Saying No", ko: "거절하기" } },
  { id: "A7", cut: "A", start: 136, title: { en: "The Proof", ko: "증빙" } },
  { id: "A8", cut: "A", start: 159, title: { en: "Close", ko: "마무리" } },
];

/** TravelPass token colours (theme.css) used for spines. */
export const TOKENS = ["#8248f3", "#2dd4bf", "#f79009", "#2e90fa", "#12b76a", "#f04438"] as const;

/**
 * A record on the wall: either a whole video (slots 6 and 7) or a chapter. `featured` records have a cover image and are
 * on the cover row; the others get a drawn sleeve.
 */
export type RecordItem = {
  key: string;
  cut: CutId;
  start: number;
  /** Whole video (plays from 0, meta line "RECOMMENDED" / "SHORT") or one chapter. */
  whole: boolean;
  title: L10n;
  color: string;
  cover?: string;
  /** Motif index (0 to 4) for drawn sleeves. */
  motif: number;
};

const ch = (id: string) => CHAPTERS.find((c) => c.id === id) as Chapter;
const asRecord = (c: Chapter, color: string, cover?: string, motif = 0): RecordItem => ({
  key: c.id,
  cut: c.cut,
  start: c.start,
  whole: false,
  title: c.title,
  color,
  cover,
  motif,
});

/** The twelve cover-row records, in slot order 1 to 12 (slot 6, the default focus, is the recommended Cut B). */
export const FEATURED: RecordItem[] = [
  asRecord(ch("B03"), TOKENS[0], "reviewer-path"),
  asRecord(ch("B06"), TOKENS[1], "control-room"),
  asRecord(ch("B09"), TOKENS[2], "ai-procurement"),
  asRecord(ch("B10"), TOKENS[3], "hsk-mainnet"),
  asRecord(ch("B11"), TOKENS[4], "refusals"),
  {
    key: "cutB",
    cut: "B",
    start: 0,
    whole: true,
    title: cutB.title,
    color: "#8248F3",
    cover: "full-walkthrough",
    motif: 0,
  },
  {
    key: "cutA",
    cut: "A",
    start: 0,
    whole: true,
    title: cutA.title,
    color: "#2DD4BF",
    cover: "competition-cut",
    motif: 0,
  },
  asRecord(ch("B12"), TOKENS[5], "veto"),
  asRecord(ch("B14"), TOKENS[0], "proof-page"),
  asRecord(ch("B15"), TOKENS[1], "verify"),
  asRecord(ch("B17"), TOKENS[2], "tamper"),
  asRecord(ch("B27"), TOKENS[3], "korean"),
];

const featuredIds = new Set(FEATURED.map((f) => f.key));
/** Darker shades of the tokens for drawn sleeves, so cream text stays legible. */
const PLAIN = ["#5b2db8", "#11766b", "#8a4706", "#1d5fb8", "#0b7046", "#b42318", "#3d2a73", "#0f4f63"];
export const PLAIN_RECORDS: RecordItem[] = CHAPTERS.filter((c) => !featuredIds.has(c.id)).map((c, i) =>
  asRecord(c, PLAIN[i % PLAIN.length] as string, undefined, i % 5),
);

/**
 * Shelf order: the twelve featured records spread evenly, each followed by two plain ones and every fourth by three
 * (12 x 2 + 3 = 27 plain records), the same "spread evenly" rule as the design.
 */
export const SHELF: RecordItem[] = (() => {
  const out: RecordItem[] = [];
  let p = 0;
  FEATURED.forEach((f, i) => {
    out.push(f);
    const n = i % 4 === 3 ? 3 : 2;
    for (let k = 0; k < n && p < PLAIN_RECORDS.length; k++) out.push(PLAIN_RECORDS[p++] as RecordItem);
  });
  while (p < PLAIN_RECORDS.length) out.push(PLAIN_RECORDS[p++] as RecordItem);
  return out;
})();

/** "3:05" from seconds. */
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The YouTube embed URL (privacy-enhanced host), or null while the id is a placeholder. */
export function embedUrl(v: Video, start: number): string | null {
  if (!/^[\w-]{11}$/.test(v.youtubeId)) return null;
  return `https://www.youtube-nocookie.com/embed/${v.youtubeId}?start=${Math.floor(start)}&enablejsapi=1&rel=0&playsinline=1&autoplay=1`;
}

/** A plain watch link for the fallback and the screen-reader list, or null while the id is a placeholder. */
export function watchUrl(v: Video, start = 0): string | null {
  if (!/^[\w-]{11}$/.test(v.youtubeId)) return null;
  return `https://www.youtube.com/watch?v=${v.youtubeId}${start ? `&t=${Math.floor(start)}s` : ""}`;
}
