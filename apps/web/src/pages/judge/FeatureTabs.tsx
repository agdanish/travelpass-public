import { ArrowRight, Check, Eye, EyeOff } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../i18n";
import { href } from "../../router";
import { Hash, Ic, LinkButton } from "../../ui";
import { type EvidenceEntry, entryByKey, txUrl } from "./evidence";
import { ST } from "./story-copy";

/**
 * The reviewer path's walkthrough: four decisions behind one payment, as accessible tabs (arrow keys, Home/End). No
 * auto-advance, so nothing changes while a reviewer reads. Each panel: what happens, what stops a bad payment, the
 * corridor diagram with the parts that decide highlighted, the recorded evidence read from the manifest, and one action.
 */
type TabId = "propose" | "authorize" | "sign" | "prove";

type Node = { id: string; label: string; sub: string };
const NODES: Node[] = [
  { id: "agent", label: "Mirae agent", sub: "KR · payer" },
  { id: "hangang", label: "Hangang", sub: "payer institution" },
  { id: "harbour", label: "Harbourline", sub: "payee institution" },
  { id: "vendor", label: "Kowloon agent", sub: "HK · payee" },
  { id: "signer", label: "Payer signer", sub: "own process" },
  { id: "hsp", label: "HSP", sub: "settles (Sepolia)" },
  { id: "hsk", label: "HSK Chain", sub: "mainnet 177" },
];
const KO_LABEL: Record<string, string> = {
  agent: "미래 에이전트",
  hangang: "한강",
  harbour: "하버라인",
  vendor: "카오룽 에이전트",
  signer: "지급 서명자",
  hsp: "HSP",
  hsk: "HSK Chain",
};
const KO_SUB: Record<string, string> = {
  agent: "한국 · 지급",
  hangang: "송신 기관",
  harbour: "수취 기관",
  vendor: "홍콩 · 수취",
  signer: "독립 프로세스",
  hsp: "정산 (Sepolia)",
  hsk: "메인넷 177",
};
const LIT: Record<TabId, { nodes: string[]; edges: string[] }> = {
  propose: { nodes: ["agent", "vendor"], edges: ["agent-vendor"] },
  authorize: { nodes: ["hangang", "harbour", "hsk"], edges: ["hangang-harbour", "hangang-hsk", "harbour-hsk"] },
  sign: { nodes: ["signer", "hangang", "hsp"], edges: ["hangang-signer", "signer-hsp"] },
  prove: { nodes: ["hsp", "hsk", "harbour"], edges: ["hsp-hsk", "harbour-hsk"] },
};

/** Two compositions of the same corridor: wide (one row of parties) and narrow (a column), never a scaled-down copy. */
const WIDE = {
  vb: "0 0 664 300",
  pos: {
    agent: [80, 70],
    hangang: [248, 70],
    harbour: [416, 70],
    vendor: [584, 70],
    signer: [248, 190],
    hsp: [416, 190],
    hsk: [332, 268],
  },
  w: 150,
  arc: 110,
};
const NARROW = {
  vb: "0 0 324 520",
  pos: {
    agent: [80, 50],
    vendor: [244, 50],
    hangang: [80, 160],
    harbour: [244, 160],
    signer: [80, 280],
    hsp: [244, 280],
    hsk: [162, 420],
  },
  w: 152,
  arc: 0,
};
/** The diagram picks its composition from the width it is given (a container query), not from the window. */
function useNarrow(ref: RefObject<HTMLElement | null>) {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setNarrow((e?.contentRect.width ?? 600) < 470));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return narrow;
}
const EDGES: [string, string][] = [
  ["agent", "hangang"],
  ["hangang", "harbour"],
  ["harbour", "vendor"],
  ["agent", "vendor"],
  ["hangang", "signer"],
  ["signer", "hsp"],
  ["hsp", "hsk"],
  ["hangang", "hsk"],
  ["harbour", "hsk"],
];

function Corridor({
  tab,
  lang,
  narrow,
  proof = false,
}: {
  tab: TabId;
  lang: "en" | "ko";
  narrow: boolean;
  proof?: boolean;
}) {
  const L = narrow ? NARROW : WIDE;
  const lit = LIT[tab];
  const pos = L.pos as unknown as Record<string, [number, number]>;
  const isLit = (a: string, b: string) => lit.edges.includes(`${a}-${b}`) || lit.edges.includes(`${b}-${a}`);
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: the proof layer is decorative (aria-hidden); the visible corridor has its title
    <svg
      viewBox={L.vb}
      className={`tp-corridor mx-auto h-auto w-full max-w-[720px] ${proof ? "tp-corridor-proof" : ""}`}
      data-layout={narrow ? "narrow" : "wide"}
      {...(proof ? { "aria-hidden": true } : { role: "img", "aria-labelledby": "jg-corridor-t" })}
    >
      {proof ? null : <title id="jg-corridor-t">{ST[lang].story.tabs.find((t) => t.id === tab)?.heading}</title>}
      {EDGES.map(([a, b]) => {
        const [x1, y1] = pos[a] as [number, number];
        const [x2, y2] = pos[b] as [number, number];
        const on = isLit(a, b);
        const curved = a === "agent" && b === "vendor";
        const d = curved
          ? narrow
            ? `M${x1 + 30},${y1 - 18} C${x1 + 60},${y1 - 46} ${x2 - 60},${y2 - 46} ${x2 - 30},${y2 - 18}`
            : `M${x1},${y1 - 24} C${x1 + L.arc},${y1 - 70} ${x2 - L.arc},${y2 - 70} ${x2},${y2 - 24}`
          : `M${x1},${y1} L${x2},${y2}`;
        return (
          <path
            key={`${a}-${b}`}
            d={d}
            className={`tp-edge ${on ? "tp-edge-on" : ""}`}
            fill="none"
            strokeWidth={on ? 2.5 : 1.25}
            strokeDasharray={on ? "6 6" : "3 5"}
          />
        );
      })}
      {NODES.map((n) => {
        const [x, y] = pos[n.id] as [number, number];
        const on = lit.nodes.includes(n.id);
        return (
          <g
            key={n.id}
            className={`tp-node ${on ? "tp-node-on" : ""}`}
            transform={`translate(${x - L.w / 2},${y - 24})`}
          >
            <rect width={L.w} height={48} rx={10} />
            <text x={L.w / 2} y={21} textAnchor="middle" className="tp-node-label">
              {lang === "ko" ? KO_LABEL[n.id] : n.label}
            </text>
            <text x={L.w / 2} y={37} textAnchor="middle" className="tp-node-sub">
              {proof ? PROOF_SUB[lang][n.id] : lang === "ko" ? KO_SUB[n.id] : n.sub}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** The recorded evidence of each decision: entries of the manifest, never typed in here. */
const EVIDENCE: Record<TabId, string[]> = {
  propose: ["e09-mainnet-run", "e01-live-payment-model"],
  authorize: ["e09-mainnet-run", "e04-mainnet-s2-refusal"],
  sign: ["e09-mainnet-run", "e02-live-s3-cancellation"],
  prove: ["e09-mainnet-run"],
};
const TX_KINDS: Record<TabId, string[]> = {
  propose: ["clearance"],
  authorize: ["clearance", "other"],
  sign: ["settlement"],
  prove: ["settlement", "countersigned-settlement"],
};
const ACTION: Record<TabId, string> = {
  propose: href("/app#console"),
  authorize: href("/app#console"),
  sign: href("/app#console"),
  prove: href("/judge#tamper"),
};

/**
 * The proof layer under the Proof Lens: what each part signs or records, from the implementation (EIP-712 institution
 * consents, the payer signer's EIP-3009 authorization, HSP's settlement transaction on Sepolia, the clearance records on
 * HSK Chain). Illustrative labels only: the recorded transactions are the evidence list beside it.
 */
const PROOF_SUB: Record<"en" | "ko", Record<string, string>> = {
  en: {
    agent: "proposes only",
    hangang: "EIP-712 consent",
    harbour: "EIP-712 consent",
    vendor: "signed order",
    signer: "EIP-3009 sig",
    hsp: "Sepolia tx",
    hsk: "clearance record",
  },
  ko: {
    agent: "제안만",
    hangang: "EIP-712 동의",
    harbour: "EIP-712 동의",
    vendor: "서명된 주문",
    signer: "EIP-3009 서명",
    hsp: "Sepolia 거래",
    hsk: "승인 기록",
  },
};

function EvidenceList({ tab, c }: { tab: TabId; c: (typeof ST)["en"]["story"] }) {
  const entries = EVIDENCE[tab].map(entryByKey).filter((e): e is EvidenceEntry => Boolean(e && e.status !== "pending"));
  const txs = entries.flatMap((e) =>
    e.transactions.filter((t) => TX_KINDS[tab].includes(t.kind)).map((t) => ({ t, e })),
  );
  const seen = new Set<string>();
  const rows = txs.filter(({ t }) => !seen.has(t.hash) && seen.add(t.hash));
  const e09 = entryByKey("e09-mainnet-run");
  return (
    <div className="rounded-lg border border-line bg-surface p-4" data-testid="story-evidence">
      <p className="text-overline font-semibold uppercase text-fg-subtle">{c.evidence}</p>
      <ul className="mt-2 space-y-2">
        {rows.map(({ t }, i) => (
          <li key={t.hash} className="tp-stagger-item text-body-sm text-fg" style={{ "--i": i } as CSSProperties}>
            <span className="block text-caption text-fg-muted">{t.label}</span>
            <Hash value={t.hash} url={txUrl(t.chainId, t.hash)} n={8} />
          </li>
        ))}
        {tab === "sign" && e09?.spendingAudit ? (
          <li className="text-body-sm text-fg">
            <span className="block text-caption text-fg-muted">{c.audit}</span>
            {c.auditValue(e09.spendingAudit.matched, e09.spendingAudit.unexplained)}
          </li>
        ) : null}
        {tab === "prove" && e09?.proof ? (
          <li className="text-body-sm text-fg">
            <span className="block text-caption text-fg-muted">{c.proof}</span>
            {e09.proof.checksPassed}/{e09.proof.checksTotal} · {e09.proof.assurance}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/**
 * Proof Lens: a soft spotlight that shows the proof layer of the corridor under the pointer. One rAF-coalesced pointer
 * handler writes the spot as percentages (correct inside any scaled container); the radius is a registered custom
 * property, so it eases in and out in CSS. The button pins the whole layer (keyboard and touch); nothing is hover-only.
 */
function ProofLens({ base, proof, c }: { base: ReactNode; proof: ReactNode; c: (typeof ST)["en"]["story"] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    let x = 50;
    let y = 50;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      x = ((e.clientX - r.left) / r.width) * 100;
      y = ((e.clientY - r.top) / r.height) * 100;
      el.dataset.lens = "on";
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          el.style.setProperty("--lx", `${x.toFixed(2)}%`);
          el.style.setProperty("--ly", `${y.toFixed(2)}%`);
        });
    };
    const leave = () => {
      delete el.dataset.lens;
    };
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerleave", leave, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, []);
  return (
    <div className="space-y-2">
      <div ref={ref} className="jg-lens" data-pinned={pinned || undefined} data-testid="proof-lens">
        {base}
        <div className="jg-lens-layer" aria-hidden="true">
          <span className="jg-lens-tag">{c.lensTag}</span>
          {proof}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          aria-pressed={pinned}
          onClick={() => setPinned((p) => !p)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-primary-line px-2.5 text-caption font-semibold text-primary-text transition-colors hover:bg-primary-subtle"
        >
          <Ic icon={pinned ? EyeOff : Eye} size={14} />
          {pinned ? c.lensOff : c.lensOn}
        </button>
        <p className="min-w-0 flex-1 text-caption text-fg-subtle">{c.lensNote}</p>
      </div>
    </div>
  );
}

export function FeatureTabs() {
  const { lang } = useI18n();
  const c = ST[lang].story;
  const [active, setActive] = useState<TabId>("authorize");
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const diagram = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(diagram);
  const ids = c.tabs.map((t) => t.id as TabId);
  // The selected-tab plate slides to the chosen tab (2×2 grid on phones, one row from md), re-measured on resize.
  const list = useRef<HTMLDivElement>(null);
  const [plate, setPlate] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const at = ids.indexOf(active);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tabs' widths change with the language, re-measure then
  useLayoutEffect(() => {
    const measure = () => {
      const b = refs.current[at];
      if (b) setPlate({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (list.current) ro.observe(list.current);
    return () => ro.disconnect();
  }, [at, lang]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = ids.indexOf(active);
    const to =
      e.key === "ArrowRight"
        ? (i + 1) % ids.length
        : e.key === "ArrowLeft"
          ? (i - 1 + ids.length) % ids.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? ids.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    setActive(ids[to] as TabId);
    refs.current[to]?.focus();
  };
  const tab = c.tabs.find((t) => t.id === active) ?? c.tabs[0];
  if (!tab) return null;
  return (
    <section id="decisions" aria-labelledby="jg-story-h" className="tp-story scroll-mt-24">
      <p className="tp-eyebrow">{c.eyebrow}</p>
      <h2 id="jg-story-h" className="mt-1 font-display text-h2 text-fg">
        {c.title}
      </h2>
      <p className="mt-2 max-w-3xl text-body text-fg-muted">{c.lead}</p>
      <div
        role="tablist"
        aria-label={c.tabsLabel}
        onKeyDown={onKey}
        ref={list}
        className="tp-tabs relative mt-5 grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-raised p-1 md:grid-cols-4"
      >
        {plate ? (
          <span
            aria-hidden="true"
            className="tp-tab-plate absolute left-0 top-0 rounded-lg bg-primary shadow-sm"
            style={{ width: plate.w, height: plate.h, transform: `translate(${plate.x}px, ${plate.y}px)` }}
          />
        ) : null}
        {c.tabs.map((t, i) => {
          const on = t.id === active;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${t.id}`}
              aria-selected={on}
              aria-controls={`${base}-panel`}
              tabIndex={on ? 0 : -1}
              onClick={() => setActive(t.id as TabId)}
              data-tab={t.id}
              className={`tp-tab relative min-h-12 rounded-lg px-3 py-2 text-left transition-colors duration-200 ${on ? "bg-primary text-on-primary shadow-sm" : "text-fg hover:bg-hover"}`}
            >
              <span className={`block text-overline uppercase ${on ? "text-on-primary" : "text-fg-subtle"}`}>
                {i + 1} · {t.step}
              </span>
              <span className="block text-body-sm font-semibold">{t.tab}</span>
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-tab-${active}`}
        className="mt-4 grid gap-5 rounded-xl border border-line bg-surface-raised p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] xl:p-6"
        data-active={active}
      >
        <div key={`${active}-${lang}`} className="tp-panel-in min-w-0 space-y-4">
          <h3 className="font-display text-h3 text-fg">{tab.heading}</h3>
          <p className="text-body text-fg-muted">{tab.body}</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {tab.points.map((p) => (
              <li key={p} className="flex gap-2 text-body-sm text-fg">
                <Ic icon={Check} size={16} className="mt-0.5 shrink-0 text-success" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
          <LinkButton variant="tonal" href={ACTION[active]} icon={ArrowRight}>
            {tab.action}
          </LinkButton>
        </div>
        <div className="min-w-0 space-y-4">
          <div ref={diagram} className="rounded-lg border border-line bg-surface p-2 sm:p-3">
            <ProofLens
              c={c}
              base={<Corridor tab={active} lang={lang} narrow={narrow} />}
              proof={<Corridor tab={active} lang={lang} narrow={narrow} proof />}
            />
          </div>
          <EvidenceList key={`${active}-${lang}`} tab={active} c={c} />
        </div>
      </div>
    </section>
  );
}
