import { Check, Copy } from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { scrollToId, useAfterTransition, useMotion, useSceneActive } from "../../scene/motion";
import { Scene } from "../../scene/Scene";
import { CopyButton, Ic } from "../../ui";
import { MD } from "./copy";
import { FIELD_KEYS, type FieldKey, fieldValue, type Mandate, type Payment, paymentJson } from "./data";
import { lambdaAt, WAVES, wavelengthRgb } from "./optics";
import { createPrism, type PrismHandle, type PrismMode } from "./prism";
import "./prism.css";

type Tab = "mandate" | "payment" | "api";

/** The colour of each of the six fields: the middle of its band of the spectrum, in spectral order. */
const BAND_COLOURS = FIELD_KEYS.map((_, i) => {
  const c = wavelengthRgb(lambdaAt(Math.round(((i + 0.5) * WAVES) / 6)));
  return `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;
});

/**
 * Mandates scene, template "Halo Prism": a glass prism that splits one white beam into a rainbow, steered by the pointer, with
 * the page's wordmark, a headline, three tabs and a copy line beside it. Here the beam is the signed mandate and the six bands
 * are its fields; a legend ties each band to its field and its live value, and lights the band while it is hovered or focused.
 * Without WebGL2 the light is shown over a thin outline; with reduced motion (or `?motion=off`) the scene is one still frame
 * that the pointer can still steer.
 */
export function PrismScene({
  mandate,
  latest,
  signature,
  recorded,
}: {
  mandate: Mandate | null;
  latest: Payment | null;
  /** The start of the latest payment's authorization signature, when the node's log has it. */
  signature: string | null;
  recorded: boolean;
}) {
  const { lang } = useI18n();
  const c = MD[lang];
  const { allowed } = useMotion();
  const host = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<PrismHandle | null>(null);
  const [mode, setMode] = useState<PrismMode | "pending">("pending");
  const [tab, setTab] = useState<Tab>("mandate");
  const [swap, setSwap] = useState(false);
  const active = useSceneActive(host);
  // The GPU start-up (context, shaders, render targets) waits until the page transition has finished.
  const booted = useAfterTransition();

  // The engine: one for the life of the scene (and again if the motion setting changes).
  useEffect(() => {
    const gl = glRef.current;
    const fx = fxRef.current;
    const el = host.current;
    if (!booted || !gl || !fx || !el) return;
    const e = createPrism({ gl, fx, still: !allowed, onMode: setMode });
    e.attach(el);
    setEngine(e);
    return () => {
      e.dispose();
      setEngine(null);
    };
  }, [allowed, booted]);

  useEffect(() => {
    engine?.setActive(active);
  }, [engine, active]);

  // The layout: the prism sits at the right on a wide screen and under the copy on a narrow one.
  const measure = useCallback(() => {
    const st = stage.current;
    const hostEl = host.current;
    if (!st || !engine || !hostEl) return;
    const r = st.getBoundingClientRect();
    const W = r.width;
    const H = r.height;
    if (W < 2 || H < 2) return;
    const mobile = W < 820;
    let S: number;
    let cx: number;
    let cy: number;
    if (!mobile) {
      S = Math.min(W * 0.36, H * 0.62);
      cx = W * 0.66;
      cy = H * 0.53;
    } else {
      S = Math.min(W * 0.72, H * 0.4, 400);
      const bottom = copyRef.current ? copyRef.current.getBoundingClientRect().bottom - r.top : H * 0.5;
      cx = W / 2;
      cy = Math.max(bottom + 30 + S * 0.62, (bottom + 30 + H) / 2);
    }
    hostEl.style.setProperty("--pr-s", `${S.toFixed(0)}px`);
    engine.resize({ W, H, cx, cy, S, mobile });
  }, [engine]);

  useLayoutEffect(() => {
    if (!engine) return;
    measure();
    let t = 0;
    const again = () => {
      window.clearTimeout(t);
      t = window.setTimeout(measure, 60);
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    if (stage.current) ro?.observe(stage.current);
    if (copyRef.current) ro?.observe(copyRef.current);
    void document.fonts?.ready.then(again);
    window.addEventListener("resize", again);
    return () => {
      window.clearTimeout(t);
      ro?.disconnect();
      window.removeEventListener("resize", again);
    };
  }, [engine, measure]);

  // What the copy line shows and copies for each tab.
  const copyText = useMemo(
    () => ({
      mandate: mandate ? JSON.stringify(mandate, null, 2) : null,
      payment: latest ? paymentJson(latest, mandate, signature) : null,
      api: c.apiCmd,
    }),
    [mandate, latest, signature, c.apiCmd],
  );
  const preview = (t: Tab) =>
    t === "api"
      ? c.apiCmd
      : t === "mandate"
        ? mandate
          ? JSON.stringify(mandate)
          : null
        : latest
          ? JSON.stringify(JSON.parse(paymentJson(latest, mandate, signature)))
          : null;
  const cmdLabel = tab === "mandate" ? c.cmdMandate : tab === "payment" ? c.cmdPayment : c.apiCmd;
  const shown = preview(tab);
  const pick = (t: Tab) => {
    if (t === tab) return;
    setSwap(true);
    window.setTimeout(() => {
      setTab(t);
      setSwap(false);
    }, 160);
  };

  const fields = FIELD_KEYS.map((key, i) => ({
    key,
    i,
    name: c.fields[key].name,
    value: fieldValue(key, mandate, latest, (s) => c.statusLabel[s]),
  }));
  const goField = (e: MouseEvent, key: FieldKey) => {
    e.preventDefault();
    scrollToId(`field-${key}`);
  };

  return (
    <Scene
      innerRef={host}
      id="intro"
      label={c.sceneLabel}
      className={`pr ${allowed ? "" : "is-still"}`}
      data-mode={mode}
    >
      <div ref={stage} className="pr-stage" aria-hidden="true">
        <canvas ref={glRef} className="pr-gl" />
        <canvas ref={fxRef} className="pr-fx" />
      </div>
      <div className="pr-copy">
        <div ref={copyRef} className="pr-in">
          <h1 className="pr-word pr-rise">{c.word}</h1>
          <p className="pr-lede pr-rise">
            <span>{c.lede[0]}</span>
            <span>{c.lede[1]}</span>
          </p>
          <div className="pr-tabs pr-rise" role="tablist" aria-label={c.tabsLabel}>
            {(["mandate", "payment", "api"] as const).map((t, i) => (
              <span key={t} className="pr-tabwrap">
                {i > 0 ? (
                  <span className="pr-dot" aria-hidden="true">
                    ·
                  </span>
                ) : null}
                <button
                  type="button"
                  role="tab"
                  id={`pr-tab-${t}`}
                  aria-selected={tab === t}
                  aria-controls="pr-cmd"
                  className="pr-tab"
                  onClick={() => pick(t)}
                >
                  {c.tabs[t]}
                </button>
              </span>
            ))}
          </div>
          <div id="pr-cmd" role="tabpanel" aria-labelledby={`pr-tab-${tab}`} className="pr-cmd pr-rise">
            <span className={`pr-cmd-text ${swap ? "swap" : ""}`} aria-hidden="true">
              {shown ?? c.unavailable}
            </span>
            <span className="sr-only">{`${cmdLabel}${shown ? "" : `: ${c.unavailable}`}`}</span>
            {copyText[tab] ? (
              <CopyButton text={copyText[tab] ?? ""} label={cmdLabel} className="pr-copybtn">
                {(done) => <Ic icon={done ? Check : Copy} size={16} />}
              </CopyButton>
            ) : null}
          </div>
          <ul className="pr-fields pr-rise" aria-label={c.fieldsLabel}>
            {fields.map((f) => (
              <li key={f.key}>
                <a
                  className="pr-field"
                  href={`#field-${f.key}`}
                  onClick={(e) => goField(e, f.key)}
                  onMouseEnter={() => engine?.setBand(f.i)}
                  onMouseLeave={() => engine?.setBand(-1)}
                  onFocus={() => engine?.setBand(f.i)}
                  onBlur={() => engine?.setBand(-1)}
                >
                  <i className="pr-swatch" style={{ background: BAND_COLOURS[f.i] }} aria-hidden="true" />
                  <span className="pr-fname">{f.name}</span>
                  <span className="pr-fval">
                    {f.value ?? (
                      <>
                        <span aria-hidden="true">-</span>
                        <span className="sr-only">{c.unavailable}</span>
                      </>
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {recorded ? <p className="pr-note pr-rise">{c.recordedNote}</p> : null}
        </div>
      </div>
    </Scene>
  );
}
