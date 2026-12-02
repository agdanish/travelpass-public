import { useI18n } from "../i18n";

const LANGS = [
  { id: "en", short: "EN", full: "English" },
  { id: "ko", short: "KO", full: "한국어" },
] as const;

/**
 * EN | KO as one fixed-width segmented control: two buttons of the same width that never wrap, so the header does not move
 * when the language changes (the old pill changed width and wrapped at 320 px). Each button is named by its language in that
 * language ("English", "한국어"), and the visible letters are part of the name.
 */
export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <fieldset className="tp-seg">
      <legend className="sr-only">{t("language")}</legend>
      {LANGS.map((l) => (
        <button
          key={l.id}
          type="button"
          lang={l.id}
          aria-pressed={lang === l.id}
          className="tp-seg-btn"
          onClick={() => setLang(l.id)}
        >
          {l.short}
          <span className="sr-only"> - {l.full}</span>
        </button>
      ))}
    </fieldset>
  );
}
