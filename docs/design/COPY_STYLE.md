# Copy style: capitalization

Decided 2026-11-26 after research, at the owner's request. **Hybrid:** Title Case for headings and interface chrome, sentence case for sentences. English only: Hangul has no case, and Latin tokens inside Korean text keep the form they have in English.

## Why hybrid, not "Title Case everywhere"

What the research found (sources at the end; "verified" means the page was read, not recalled):

- **Sentence case is the norm for UI text** in Material 3, Microsoft (title style "occasionally"), IBM Carbon, Atlassian, GOV.UK and Shopify, and on the public pages of Stripe, Coinbase, Circle, Wise, Brex, Ramp, Revolut, Chainalysis, Notabene and Sumsub (headlines and calls to action). Title Case shows up in product names, multi-word navigation, `<title>` tags and footers.
- **Formal-tone guides use Title Case for chrome:** Apple's HIG (buttons, menu items, column headings; sentence style for alert text), the Salesforce style guide (headings, column headers), Mailchimp (main navigation, page titles; sentence case for buttons and fields).
- **No study shows a readability or conversion difference** between the two. NN/g only says to pick one style and keep it, and its documented legibility risk is all capitals, not Title Case.
- **HashKey's own voice** (cookbook section 9, read from screenshots, so inferred) is sentence-case headings with Title Case for product nouns. Title Case is therefore a deliberate house choice, not the ecosystem's default.
- **Risks of Title Case everywhere:** mixed styles inside one screen (seen live on Notabene: "Download Now" next to "Download now"), long headings that read slower, mangled identifiers (`hsp:smoke`, `checkAuthority`, `IVMS101`), and Korean strings that sit beside English ones in a different style.

So the formal, institutional tone gets Title Case where a reader scans (headings, buttons, navigation, table headers) and sentences stay sentences. One commit holds the pass; if the owner prefers sentence case, `git revert` of "P22.1" restores it and the guard in `e2e/copy-style.spec.ts` then needs `titleCase` swapped for a sentence-case check.

## The rule

| Title Case | Sentence case | Kept as written |
|---|---|---|
| headings (h1 to h4, scene and continuation), card titles | paragraphs, lead text, descriptions | status words and node data (`SETTLED`, `payment-safe`) |
| buttons, button-like links, navigation and footer links | help text, errors, tooltips, empty states | machine tokens (`request`, `confirm`, `Payee-unavailable`) |
| tabs, table headers, key-value terms (`dt`), KPI captions | form field labels and placeholders | `(fictional)` honesty labels |
| disclosure titles (`summary`), eyebrow labels, chips | questions, anything ending in punctuation | code and identifiers, brand names |
| | links inside a sentence | accessible names pinned by tests ("Know your agent before it pays") |
| | the full honesty sentences ("Sandbox - simulated payment rail") | text that CSS sets in capitals (the source case is not visible) |

A string counts as a **label** (Title Case applies) when it is 2 to 70 characters, at most 9 words, does not end in `. ? ! : ; ,`, contains lower-case letters, and is not code, a path, an address or a hyphenated machine state. Everything else is left as written. `isLabel` in `e2e/support/titlecase.ts` is that test.

## How Title Case is written (Apple title style)

- Capitalize the first and the last word, and the first word after a colon, a spaced dash, a spaced middle dot or an opening bracket.
- Lower case: a, an, the; and, but, or, nor, for, so, yet; prepositions of four letters or fewer (as, at, by, in, of, on, to, up, off, out, per, via, vs, from, with, into, over, onto, upon). Capitalize everything else, including `Is`, `Through`, `Between`.
- Hyphenated compounds: each part capitalized, a short word after the first part stays lower case (On-Chain, Know-Your-Agent, Co-Signed, Side-by-Side, Step-up).
- Never touch a word that has its own capitalization or a digit, underscore, dot or inner colon (HSP, A2A, IVMS101, EIP-712, TravelPass, `hsp:smoke`). Write ID, URL, API and JSON in capitals.
- CSS `text-transform: capitalize` is not Title Case and is not used.

## Where it is enforced

| What | Where |
|---|---|
| The rule (`titleCase`) and the label test (`isLabel`) | `e2e/support/titlecase.ts` |
| Unit tests of both | `scripts/test/titlecase.test.ts` |
| Crawl of all 20 routes in English: every heading, button, link, tab, `th`, `summary`, `dt` and KPI caption that is a label must equal `titleCase(label)`; prints `text => expected` | `e2e/copy-style.spec.ts` |

The spec runs on every project of `playwright.ui.config.ts`: the static build shows the recorded-data states, the live build (fixture or node) shows the states that only exist with a node connected (queues, rosters, a receipt). New copy that fails it is either a label to re-case or a sentence the heuristic took for a label: lengthen or punctuate it. Never weaken the spec.

## Adding copy

1. Write the English next to the Korean in the page's `copy.ts` (or `i18n.tsx` for the shell), labels in Title Case, sentences in sentence case.
2. Staircase headlines are arrays of lines: case the whole phrase, then split it.
3. Korean needs no case. New Korean strings go to `ko-review.md` as before.
4. Run `pnpm exec playwright test -c playwright.ui.config.ts --project=static e2e/copy-style.spec.ts`.

Page notes in `docs/design/pages/` quote the copy as it was built; the source is authoritative.

## Sources

Apple HIG (writing, buttons, menus, alerts, lists and tables) and Apple Style Guide; Material 3 UX writing; Microsoft style guide, capitalization; IBM Carbon content; Atlassian language and grammar; GOV.UK A to Z; Shopify grammar and mechanics; Salesforce style guide (capitalization) and SLDS localization; Mailchimp content style guide, web elements; NN/g (tabs, glanceable fonts); Arditi and Cho 2007 (upper case at small sizes); APA title case; MDN `text-transform`; Microsoft Korean style guide. Not read: IBM Style itself (401), Chicago and AP (paywalled), logged-in dashboards.
