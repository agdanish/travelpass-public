/**
 * The house capitalization rule for short UI text (docs/design/COPY_STYLE.md). English only: Hangul has no case.
 *
 * Title Case is for CHROME and HEADINGS: page and section headings, card titles, buttons and button-like links, navigation and
 * footer links, tabs, table headers, key-value terms and disclosure titles. Sentence case stays for SENTENCES: paragraphs,
 * descriptions, form fields and help text, errors, tooltips, questions, and anything that ends in punctuation or runs longer
 * than a short phrase.
 *
 * The rule is Apple's title-style capitalization (Microsoft's is near-identical):
 *  - the first and the last word, and the first word after a colon, a spaced dash, a spaced middle dot or an opening bracket,
 *    are always capitalized;
 *  - articles (a, an, the), coordinating conjunctions (and, but, or, nor, for, so, yet) and prepositions of four letters or
 *    fewer (as, at, by, in, of, on, to, up, off, out, per, via, vs, from, with, into, over, onto, upon) are lowercase anywhere
 *    else; every other word is capitalized, including longer prepositions (Through, Between, Beyond) and verbs such as Is;
 *  - hyphenated compounds are capitalized part by part, and a short word after the first part stays lowercase (On-Chain,
 *    Know-Your-Agent, Side-by-Side, Built-in, Step-up);
 *  - a word that already carries its own capitalization is never touched: acronyms and identifiers (HSP, IVMS101, A2A, USDC,
 *    EIP-712), brand names (TravelPass, HashKey), anything with a digit, an underscore, a dot or an inner colon (hsp:smoke);
 *  - a few acronyms are written out in capitals wherever they appear in lower case (id becomes ID, url becomes URL).
 */
const LOWER = new Set([
  "a",
  "an",
  "the",
  "and",
  "but",
  "or",
  "nor",
  "for",
  "so",
  "yet",
  "as",
  "at",
  "by",
  "in",
  "of",
  "on",
  "to",
  "up",
  "off",
  "out",
  "per",
  "via",
  "vs",
  "from",
  "with",
  "into",
  "over",
  "onto",
  "upon",
]);
const KEEP_LOWER = new Set(["pnpm", "npm", "npx", "tx", "en", "ko"]);
const ACRONYM: Record<string, string> = { id: "ID", url: "URL", api: "API", json: "JSON" };
/** Separators after which a new phrase starts, so the next word is capitalized like a first word. */
const BREAK_AFTER = /^[:;\u2013\u2014|\u00b7\u2022(\u2192]$|^[-\u2013\u2014]$/;

const isProtected = (w: string) =>
  /[0-9_.@/\\]/.test(w) || /\w:\w/.test(w) || /[A-Z].*[A-Z]/.test(w) || /^[A-Z]{2,}$/.test(w) || /[a-z][A-Z]/.test(w);
const cap = (w: string) =>
  w.replace(
    /^([^A-Za-z\u00c0-\u024f]*)([A-Za-z\u00c0-\u024f])/,
    (_m, lead: string, c: string) => lead + c.toUpperCase(),
  );
const lowerFirst = (w: string) =>
  w.replace(/^([^A-Za-z]*)([A-Za-z])/, (_m, lead: string, c: string) => lead + c.toLowerCase());

/** A single word (no spaces), split at hyphens; `edge` = first or last word of the phrase. */
function word(raw: string, edge: boolean): string {
  const m = raw.match(/^([("'\u201c\u2018[]*)(.*?)([)"'\u201d\u2019\],.;!?\u2026]*)$/);
  if (!m) return raw;
  const [, lead = "", core = "", tail = ""] = m;
  if (!core || isProtected(core)) return raw;
  const parts = core.split("-");
  const out = parts.map((p, i) => {
    if (!p || isProtected(p)) return p;
    const lower = p.toLowerCase();
    if (ACRONYM[lower]) return ACRONYM[lower];
    if (KEEP_LOWER.has(lower)) return p;
    const end = parts.length > 1 ? i === 0 : edge;
    return !end && LOWER.has(lower) ? lowerFirst(p) : cap(p);
  });
  return lead + out.join("-") + tail;
}

export function titleCase(text: string): string {
  const tokens = text.split(/(\s+)/);
  const words = tokens.map((t, i) => (t.trim() ? i : -1)).filter((i) => i >= 0);
  let startPhrase = true;
  return tokens
    .map((t, i) => {
      if (!t.trim()) return t;
      const edge = startPhrase || i === words[words.length - 1];
      startPhrase = BREAK_AFTER.test(t) || /[:;]$/.test(t) || t.startsWith("(");
      // a break mark on its own is left alone and makes the next word a phrase start
      return BREAK_AFTER.test(t) ? t : word(t, edge);
    })
    .join("");
}

/**
 * Is this text a LABEL (Title Case applies) rather than a sentence, a question, code or data?
 * Conservative on purpose: when in doubt it says no, and the text is left as written.
 */
export function isLabel(text: string): boolean {
  const t = text.trim();
  if (t.length < 2 || t.length > 70) return false;
  const words = t.split(/\s+/);
  if (words.length > 9) return false;
  if (/[.?!:;,]$/.test(t)) return false; // a sentence, a question or a lead-in
  if (!/[A-Za-z]/.test(t)) return false;
  if (!/[a-z]/.test(t)) return false; // already all capitals or a code: nothing to re-case
  if (/[_{}<>=\\]|:\/\/|^[#.$@/]|0x[0-9a-fA-F]{6}/.test(t)) return false; // code, a path, an address
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(t)) return false; // a machine state such as payment-safe
  if (words.length === 1 && /\d/.test(t)) return false;
  return true;
}
