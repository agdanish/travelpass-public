# Functional inventory: every route, action, endpoint and advertised capability

Date: 2026-11-27. Source: the code at the checkpoint (`apps/web/src`, `services/node/src/app.ts`, `institution-server.ts`, `signer-server.ts`, `packages/a2a`), read through for pages, shell, actions and endpoints (scene rendering code such as WebGL, canvas and CSS was searched for data use only); nothing is classified from a README. Directive items A13 (audit) and A02 (remove misleading behavior).

## Status vocabulary (as used in this file)

| Status | Meaning here |
|---|---|
| LIVE VERIFIED | Genuine HSP QA / HSK testnet evidence exists for this exact surface and was checked: the historic v1 snapshot `apps/web/public/proof.json` (20 `hsp:smoke` plus 6 scenario settlements on Ethereum Sepolia, ledger on HSK testnet 133), [S1 receipt check](S1_RECEIPT_CHECK.md), `deployments/133.json`. It certifies that history, not newer source changes. |
| LIVE IMPLEMENTED BUT NOT YET VERIFIED | Code path exists for HSP QA / testnet, but the current (v2) code has not been re-run live. |
| LOCAL VERIFIED | Passes in an automated test on local anvil + mock HSP, or in a browser spec on the static, fixture or sandbox build. Not evidence of a live payment. |
| SYNTHETIC TEST FIXTURE | Invented data (fictional institutions, people, LEIs, offers, watch-lists, sample bundle). Labelled fictional or simulated where it appears. |
| DEMONSTRATION ONLY | Explains or illustrates; performs no operational action (copy, animation, static-site shells, simulated screening, indicative KRW). |
| PARTIAL | Does part of what it says, or its claim is not mechanically tied to evidence. The limit is named. |
| UNSUPPORTED | Not implemented. Disclosed as such, or not offered as an action. |
| OWNER BLOCKED | Needs an owner action or credential (BUIDL page, repository visibility, Pages deployment, HSK mainnet). |

Where one item has a local path and an unrun live path, the status is the highest one evidenced for the current code and the Evidence cell names the unrun live path.

## Summary

Every one of the 21 route patterns in `router.ts` (including `/agents/:id`, `/flows/:id`, `/verify/:q`) and the 404 appears in at least one row. Total rows: 116 (routes and actions: 93; endpoints, services and hosting: 21).

| Status | Rows |
|---|---:|
| LIVE VERIFIED | 9 |
| LIVE IMPLEMENTED BUT NOT YET VERIFIED | 1 |
| LOCAL VERIFIED | 71 |
| SYNTHETIC TEST FIXTURE | 4 |
| DEMONSTRATION ONLY | 22 |
| PARTIAL | 4 |
| UNSUPPORTED | 2 |
| OWNER BLOCKED | 3 |


## Inventory

Rows are grouped by surface. File:line is at this checkpoint (after the fixes below). `M#` in the last column points to "Misleading items found and fixed". Test files are under `e2e/` (browser) and `test/integration/`, `packages/*/test/`, `scripts/test/` (vitest).

| Surface | Item | Location | Actual behavior | Status | Evidence / test | Fix applied |
|---|---|---|---|---|---|---|
| Shell | S01 Hash router, 20 routes + 404 | `router.ts:137-252` | Resolves `#/path`. Default route `/app` (node) or `/about` (static). `liveOnly` is declared (`router.ts:51`) but set on no route, so every route also exists in the static build in its recorded/offline state. | LOCAL VERIFIED | `nav.spec.ts`, `nav-stress.spec.ts`, `links.spec.ts` | none |
| Shell | S02 Top nav, More menu, phone menu | `shell/TopNav.tsx:17`, `MobileMenu.tsx:15`, `nav.ts:14` | Navigation links to 17 pages. No action. | LOCAL VERIFIED | `nav.spec.ts`, `nav-stress.spec.ts` | none |
| Shell | S03 EN/KO switch | `shell/LangSwitch.tsx:13`, `i18n.tsx` | Stores choice in localStorage. Korean strings are drafts (`docs/design/ko-review.md`). | LOCAL VERIFIED | `nav.spec.ts` (language control), `chip.spec.ts` (Korean) | none |
| Shell | S04 Theme toggle | `Shell.tsx:74` | Switches light/dark, persists. | LOCAL VERIFIED | `theme.spec.ts`, `theme-switch.spec.ts` | none |
| Shell | S05 Mode chip | `shell/ModeChip.tsx:14`, `Shell.tsx:87` | Says "Live Testnet Evidence" only when `/health` or the evidence snapshot says `live...`; default is Sandbox. Never hardcoded. Popover text for the static build rewritten. | LOCAL VERIFIED | `chip.spec.ts` (7 cases; ran on static project, 7/7) | M1 |
| Shell | S06 Footer statements | `Shell.tsx:260`, `i18n.tsx:43-46` | Static fiction/sandbox/independence statements. | LOCAL VERIFIED | `chip.spec.ts` (footer sentence once) | none |
| Shell | S07 BUIDL and GitHub links | `Shell.tsx:21-22`, `About.tsx:116-119` | Open external pages. BUIDL 51746 returned 404 and the repository is private at the last audit, so a judge may land on an error. | OWNER BLOCKED | `GATES.md:12-14`, `links.spec.ts` (HEAD liveness, recorded) | none (owner action) |
| Shell | S08 Error boundary, Retry, Reload | `shell/Boundary.tsx:14,31` | Shows the error and retries the chunk; says nothing was signed. | LOCAL VERIFIED | `nav-stress.spec.ts` (chunk failure, retry) | none |
| Shell | S09 Skip link, route announcer | `Shell.tsx:167`, `Shell.tsx:28` | Focus/announce helpers. | LOCAL VERIFIED | `a11y.spec.ts` | none |
| Control Room `/app` | C01 Scene button "Run the Sandbox Trip" | `control-room/CyberScene.tsx:98`, `ControlRoom.tsx:32` | `POST /api/flows {scenario:"S1"}`, then scrolls to the console. Label now follows the node mode. A refusal is shown, not swallowed. | LOCAL VERIFIED | `ui.spec.ts:5` (S1 end to end, anvil + mock HSP) | M3, M5 |
| Control Room `/app` | C02 Stats Institutions, Agents | `CyberScene.tsx:57-61` | Counts from `/api/world`; "unavailable" until loaded. | LOCAL VERIFIED | `scenarios.test.ts:184` (world) | none |
| Control Room `/app` | C03 Stat "Human Approvals per Payment" = 2 | `CyberScene.tsx:57-61` | A constant, not a measurement: a payment waits before signing and before submitting (three with a step-up, none when refused). Was labelled "Human Approvals" in the same row as measured counts. | DEMONSTRATION ONLY | `scenarios.test.ts:57,147` (approval kinds) | M2 |
| Control Room `/app` | C04 Buttons Run S1, S2, S3, S5, S5b | `control-room/Console.tsx:34-56,326` | `POST /api/flows`; the node accepts exactly these five (`app.ts:177`). Error text shown inline. | LOCAL VERIFIED | `scenarios.test.ts` (S1-S5b), `ui.spec.ts:5` (S1, S2) | M5 |
| Control Room `/app` | C05 Note "S4 ... S6 ..." | `Console.tsx:333` | Text only: S4 = freeze in Compliance then run S1; S6 = regulator opens a record. Not startable from the API. | LOCAL VERIFIED | `scenarios.test.ts:134,172` | none |
| Control Room `/app` | C06 Corridor card (institutions, agents, chain pills) | `Console.tsx:144-195` | Registry status and deny-list from `/api/world`. Chain pills now name the real chain ("Ledger · Local anvil", "Simulated HSP") instead of "HSK Chain" / "HashKey HSP". | LOCAL VERIFIED | `scenarios.test.ts:184` | M4 |
| Control Room `/app` | C07 Recent flows list | `Console.tsx:340-355` | `GET /api/flows` every 4 s; click selects a flow. | LOCAL VERIFIED | `ui.spec.ts:5` | none |
| Control Room `/app` | C08 Live timeline | `Console.tsx:240-295,381` | Merges SSE (`/api/events`) and snapshots; shows only the selected flow's events. | LOCAL VERIFIED | `ui.spec.ts:5` | none |
| Control Room `/app` | C09 Approval drawer Approve / Decline | `Console.tsx:59-141`, `approvals/parts.tsx:86` | `POST /api/approvals/:id/approve` or `/decline`. Approve disabled while any check is red. Token field used in live mode. | LOCAL VERIFIED | `ui.spec.ts:5` (both approvals); live token path not run | none |
| Control Room `/app` | C10 Open Receipt link | `Console.tsx:370` | Link to `/flows/:id`. | LOCAL VERIFIED | `links.spec.ts` | none |
| Control Room `/app` | C11 Run scenarios with `HSP_MODE=mcp` (HSP QA, test tokens) | same buttons, `world.mode === "live"` | Would create a genuine HSP QA payment that needs two human approvals and the payer signer. v1 code was run live; current v2 code was not. | LIVE IMPLEMENTED BUT NOT YET VERIFIED | historic: `proof.json`; gate: `TRACEABILITY.md` ("fresh live gate pending") | M3 |
| Control Room `/app` | C12 Static build: counters + payments from the recording | `ControlRoom.tsx:67-127` | Reads `proof.json` (mode "live (HSP QA)", generated 2026-11-25) and shows the snapshot's own mode badge. Cannot run anything. | LIVE VERIFIED | `evidence.spec.ts:77` (counters = snapshot, 18/18 static run); [S1 receipt check](S1_RECEIPT_CHECK.md) | M1 |
| Compliance | K01 Scene pills, copy ledger address | `compliance/RetroScene.tsx:49-60,100-149` | Anchors, tab selection, clipboard copy of the ledger address read from `/api/world`. | LOCAL VERIFIED | `a11y.spec.ts`, `links.spec.ts` (render and anchors only) | none |
| Compliance | K02 Watchlist: deny list, frozen, alerts | `compliance/Watchlist.tsx:45` | Derived from registry and ledger (`/api/world`, `/api/records`); no list kept in the page. | LOCAL VERIFIED | `scenarios.test.ts:184,134` | M7 (copy) |
| Compliance | K03 Freeze / Unfreeze buttons | `compliance/Console.tsx:162-186,205-228` | `POST /api/institutions/:id/agents/:address/status` writes a registry transaction. Message named "HSK" even on local anvil. Live path (admin token, chain 133) not re-run on current code. | LOCAL VERIFIED | `ui.spec.ts:33`, `scenarios.test.ts:134` | M6 |
| Compliance | K04 "Screening" button and report card | `Console.tsx:178-195,248-262` | Reads the flow's stored screening reports. A failed read is now shown. | LOCAL VERIFIED | `screening-policy-flow.test.ts`, `scenarios.test.ts` | M7 |
| Compliance | K05 Screening itself (11 deterministic checks) | `packages/core/src/screening.ts:7-19`, shown at `Console.tsx:58` | Rules over a fictional deny list and watch-list kept by this prototype. Not an AML, sanctions or KYC provider. Now stated on the card and on the Human Gate panel. | DEMONSTRATION ONLY | `screening-policy-flow.test.ts` | M7 |
| Compliance | K06 Regulator tab "Open" | `Console.tsx:276-300` | `POST /api/regulator/open`: integrity checks, decrypts one record, logs the access. Shared regulator key; the page says it is not per-record cryptographic authorization. | LOCAL VERIFIED | `ui.spec.ts:33`, `privacy.test.ts` (7), `scenarios.test.ts:172` | none |
| Compliance | K07 Regulator access log | `Console.tsx:281` | `GET /api/regulator/log` every 5 s (token in live mode). | LOCAL VERIFIED | `privacy.test.ts:28` | none |
| Compliance | K08 Per-record cryptographic regulator authorization | `Console.tsx:297-301` | Absent: one shared regulator key; selection is an API rule. Disclosed in the UI. | UNSUPPORTED | `TRACEABILITY.md` ("unsupported") | none (already disclosed) |
| Compliance | K09 Human Gate panel (4 cards) | `Compliance.tsx:46-67` | Static explanation. | DEMONSTRATION ONLY | `a11y.spec.ts` | M7 |
| Compliance | K10 Static build: counters + contracts | `Compliance.tsx:113-164` | Recording from `proof.json`; freeze and record access switched off. | LIVE VERIFIED | `evidence.spec.ts:77` | M1 |
| Approvals | A01 Queue cards Approve / Decline | `approvals/Queue.tsx:23-108`, `Approvals.tsx:35` | Same `decideApproval` call as the drawer (`parts.tsx:86`); polls `/api/approvals?status=pending` every second. | LOCAL VERIFIED | `ui.spec.ts:5` (shared path); page crawled by `a11y.spec.ts` | none |
| Approvals | A02 Kind filter pills | `approvals/InboxScene.tsx:77,131-156` | Client-side filter of the queue. | LOCAL VERIFIED | `a11y.spec.ts` (render) | none |
| Approvals | A03 History list | `Queue.tsx:173` | Decided approvals with `decidedBy` as the node recorded it. | LOCAL VERIFIED | `scenarios.test.ts:93` (approval kinds) | none |
| Approvals | A04 Auto-approver notice | `Approvals.tsx:75` | Warning shown when `/health` says `approvalMode: auto`; the node refuses auto unless HSP is the mock (`runtime.ts:203`). | LOCAL VERIFIED | integration harness (auto approvals) | none |
| Approvals | A05 Indicative KRW line | `parts.tsx:51`, `Receipt.tsx:174` | Node text "(indicative)" computed with the fixed env rate `FX_USD_KRW_FALLBACK`; absent if unset. No live FX. | DEMONSTRATION ONLY | `screening-policy-flow.test.ts:45` | none (node labels it) |
| Approvals | A06 Quote countdown | `parts.tsx:7` | Counts down to the quote expiry. | LOCAL VERIFIED | `ui.spec.ts:5` | none |
| Approvals | A07 Static build shell | `Approvals.tsx:118-141` | Explanation only; no queue exists on the static site and it says so. | DEMONSTRATION ONLY | `a11y.spec.ts` | M1 |
| Agents | G01 Roster counts, role filter, search | `Agents.tsx:37`, `agents/Roster.tsx:52` | Registry status from `/api/world`; filtering is client-side. | LOCAL VERIFIED | `scenarios.test.ts:184` | none |
| Agents | G02 Agent detail | `agents/Detail.tsx:138` | Identity, status, mandate or offers, ledger records. | LOCAL VERIFIED | `links.spec.ts` | none |
| Agents | G03 Agent Card viewer + raw JSON | `agents/Detail.tsx:36` | Fetches the A2A card; every string shown as plain text. | LOCAL VERIFIED | `packages/a2a/test/a2a.test.ts` | none |
| Agents | G04 Vendor offers (SKU, USD) | `Detail.tsx:226`, `world.ts` | Fictional offers from the demo world. | SYNTHETIC TEST FIXTURE | `scenarios.test.ts:116` | none |
| Agents | G05 Static build shell | `Agents.tsx:70-101` | Says the roster lives in the node; no agents listed. | DEMONSTRATION ONLY | `a11y.spec.ts` | M1 |
| Institutions | I01 Directory search + three cards | `Institutions.tsx:55`, `institutions/data.ts:95` | `/api/world` and `/api/regulator/log`; static build shows the demo names and "unavailable" for the rest. | LOCAL VERIFIED | `a11y.spec.ts`, `links.spec.ts` | M8 |
| Institutions | I02 Institution names, LEI, risk tier, customers | `world.ts` (`INSTITUTIONS`, `PRINCIPALS`) | Fictional, every one labelled "(fictional)"; LEIs are `DEMO00...` placeholders, not real LEIs. | SYNTHETIC TEST FIXTURE | `scenarios.test.ts:184` | none |
| Institutions | I03 Regulator "openings logged" | `data.ts:88` | Count of the access log; "unavailable" when the token is missing in live mode. | LOCAL VERIFIED | `privacy.test.ts:28` | none |
| Institutions | I04 Scroll-scrubbed scene | `institutions/CastScene.tsx` | Decorative video and panels. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| Mandates | D01 Mandate fields, JSON, validity status | `Mandates.tsx:114-222`, `mandates/data.ts:46,121` | The node's current signed mandate; status computed against the clock. | LOCAL VERIFIED | `authority-attestation.test.ts`, `scenarios.test.ts:57` | M8 |
| Mandates | D02 Payments checked against the mandate | `Mandates.tsx:224-350`, `data.ts:53` | Fields read from each flow's stored data; "unavailable" if missing. | LOCAL VERIFIED | `scenarios.test.ts` | none |
| Mandates | D03 Prism scene tabs (mandate, payment, API) | `mandates/PrismScene.tsx` | Shows and copies the real JSON/command. | LOCAL VERIFIED | `a11y.spec.ts` | none |
| Mandates | D04 Static build | `Mandates.tsx:131` | "Unavailable" with a note; no mandate on the static site. | DEMONSTRATION ONLY | `a11y.spec.ts` | M1 |
| Proof | P01 Counters (records, cleared, settled, refused, voided, HSP safe) | `Proof.tsx:71-82` | `/api/proof` or the snapshot (2026-11-25: 15 records, 6 settled, 5 refused, 4 voided, 6 HSP safe). | LIVE VERIFIED | `evidence.spec.ts:77`; `S1_HSK_LEDGER_OBSERVATION.json` | none |
| Proof | P02 HSP payments (6) | `Proof.tsx:84-147` | Flow id, status, tx on Sepolia (11155111), HSP ids, official report text. Pill follows the snapshot's own mode. | LIVE VERIFIED | `evidence.spec.ts`; all 6 tx hashes independently re-checked on a public Sepolia RPC (receipt success, exact raw amount, recorded payer/payee, AuthorizationUsed): [live-evidence recheck](../research/live-evidence-recheck-2026-11-27.json), 27/27 including the 20 smoke payments and the v2 S1. These are v1-era payments, not runs of the current code. | none |
| Proof | P03 `hsp:smoke` receipts (20) | `Proof.tsx:176-214` | Rows from `proof.json.smoke`, each marked verified on-chain by TravelPass. | LIVE VERIFIED | `docs/PROOF.md` (checked by `evidence.spec.ts:202`) | none |
| Proof | P04 Contracts card (chain 133) | `Proof.tsx:149-174` | Registry and ledger addresses with explorer links from `deployments/133.json`. Ledger source verification on testnet is unresolved (HTTP 413). | LIVE VERIFIED | `links.spec.ts:178,192`; `S1_HSK_LEDGER_OBSERVATION.json` | none |
| Proof | P05 "What is real and what is simulated" table | `Proof.tsx:218-246`, `proof/copy.ts:81-107` | Static claims, including "7 of 8 HSP tools used live". Not generated from the snapshot. A sandbox node shows local-chain contracts above it. | PARTIAL | `evidence.spec.ts:226` (README vs Proof) | M14 |
| Proof | P06 Terms panel (5 definitions) | `proof/FacetScene.tsx:262-270` | Static definitions of payment-safe etc. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| Proof | P07 Copy buttons, Open Receipt links | `ui.tsx:473`, `Proof.tsx:134` | Copy exact values; link to `/flows/:id`. | LOCAL VERIFIED | `evidence.spec.ts:118` | none |
| Receipt `/flows/:id` | R01 Live receipt | `Receipt.tsx:60-315` | Reads `/api/flows/:id` every 5 s; missing values say unavailable. Mandate card is the node's current mandate and says so. | LOCAL VERIFIED | `ui.spec.ts:5` (verify link), `links.spec.ts` | none |
| Receipt `/flows/:id` | R02 "Verified on-chain by TravelPass" row | `Receipt.tsx:195` | `flow.data.verification.ok`, written by the node after its own transfer check. | LOCAL VERIFIED | `scenarios.test.ts:57` | none |
| Receipt `/flows/:id` | R03 Recorded receipt (static) | `Receipt.tsx:317-386` | Payment, attribution, tx and report text from `proof.json` with the snapshot's mode badge. Dated by the "generated" field of the snapshot elsewhere; no timeline. | LIVE VERIFIED | `evidence.spec.ts:42` | M1 |
| Receipt `/flows/:id` | R04 Unknown flow | `Receipt.tsx:85-89` | "Not found" card. | LOCAL VERIFIED | `nav-stress.spec.ts` | none |
| Verify | V01 Lookup against a node | `verify/logic.ts:92-191` | Reads records, flows, proof, world. "Verified" needs record + co-signed attestation + settlement + exact raw amount + TravelPass on-chain check. | LOCAL VERIFIED | `ui.spec.ts:5` (Verified after S1) | none |
| Verify | V02 Lookup on the static site | `logic.ts:194-221` | Looks the id or tx up in `proof.json` and checks status is safe/finalized with a tx hash. Does not query any chain. Sub-text now says so. | PARTIAL | `evidence.spec.ts:42-74` | M9 |
| Verify | V03 "Recent payments" buttons | `Verify.tsx:303-345` | Pre-fill the lookup from `/api/flows` or the snapshot; hint text on static fixed. | LOCAL VERIFIED | `evidence.spec.ts:57` | M9 |
| Verify | V04 "Download Proof Bundle" | `Verify.tsx:265-270` | `GET /api/proof/bundles/:flowId` (409 when the consent-bound bundle cannot be built). Shown only for node flows. | LOCAL VERIFIED | `proof-bundle.test.ts:32` | none |
| Verify | V05 Verify Proof Bundle (file input) | `verify/BundleVerifier.tsx:6-90` | Offline signature and consistency check via `verifyProofBundle`; states that chain evidence stays unverified and which authority facts are not proven. | LOCAL VERIFIED | `proof-bundle.spec.ts:5`, `proof-bundle.test.ts` | none |
| Verify | V06 "Download Simulated Example" | `BundleVerifier.tsx:38-49`, `public/proof-bundles/sandbox.json` | Bundle produced by a local sandbox run; labelled "not live HSP evidence". | SYNTHETIC TEST FIXTURE | `proof-bundle.spec.ts:5` | none |
| Verify | V07 Lookup form | `verify/EyeScene.tsx:265-290` | Submit runs V01 or V02. | LOCAL VERIFIED | `evidence.spec.ts:57` | none |
| Audit | U01 Event log, search, scenario filter | `Audit.tsx:97-270`, `audit/data.ts:41` | Node: events of the latest 30 flows. Static: one line per payment of the snapshot, no timestamps (it has none). | LOCAL VERIFIED | `evidence.spec.ts:149` | M1, M8 |
| Audit | U02 Export JSON / CSV | `Audit.tsx:107-115`, `data.ts:237-248` | Builds the file in the browser from the filtered rows; JSON records `source` as live or recorded. | LOCAL VERIFIED | `evidence.spec.ts:149` | none |
| Audit | U03 Ledger records table + export | `Audit.tsx:277-` | `/api/records`; the static build says the snapshot holds counters only. | LOCAL VERIFIED | `scenarios.test.ts:184` | none |
| Audit | U04 Belt scene | `audit/ScannerScene.tsx:24`, `data.ts:127` | Latest six events as cards with their JSON; fewer than four are repeated to fill the belt (visual loop, not new events). | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| About | B01 Counters strip | `About.tsx:18-66` | Read from `/api/proof` or `proof.json`, with the snapshot's mode badge and generated time. | LIVE VERIFIED | `evidence.spec.ts:77,107` | M1 |
| About | B02 Six Know-Your-Agent questions table | `about/copy.ts:71-100` | Static answers; STRUCTURING "three payments within 120 s" matches `screening.ts:125,147`. Heading said "live answer". | DEMONSTRATION ONLY | `scenarios.test.ts:158` | M12 |
| About | B03 Roadmap 30/60/90 days | `about/copy.ts` (`roadmap`) | Planned work (pilot, signed Agent Cards, NexaID, audit, mainnet settlement). Nothing implemented. | UNSUPPORTED | `TRACEABILITY.md` ("planned") | none (labelled Roadmap) |
| About | B04 Hero button | `about/StairScene.tsx:125` | Linked to `/app` as "Run the Sandbox"; on the static site that page cannot run anything. | DEMONSTRATION ONLY | `a11y.spec.ts` | M10 |
| Landing | L01 Scroll scene, capability strip, six-question carousel | `Landing.tsx:21-300` | Marketing walkthrough. Said "Two licensed institutions"; "Try it" link led to a page that cannot run on the static site. | DEMONSTRATION ONLY | `nav-stress.spec.ts`, `a11y.spec.ts` | M10, M11 |
| Landing | L02 3-D robot | `landing/robot.ts` | WebGL decoration. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| How It Works | H01 Cube carousel, prev/next, dots, CTA | `how/CubeScene.tsx:92-126`, `HowItWorks.tsx:16` | Explanatory eight-step walkthrough; "Run It in the Control Room" now says it opens the snapshot on static. | DEMONSTRATION ONLY | `a11y.spec.ts` | M10 |
| FAQ | F01 Accordion | `faq/Accordion.tsx:11`, `Faq.tsx:15` | Static Q&A; each answer states prototype scope. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| Trust and Limits | T01 Threat table, limits | `Trust.tsx:15-148`, `trust/Thumb.tsx` | Static; card thumbnails are canvas animations. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| Statuses and Use Cases | UC01 Seven-status legend, four stories | `UseCases.tsx:20-137` | Fictional stories; "Run It in the Control Room" links now say "See the Recorded Snapshot" on static. | DEMONSTRATION ONLY | `a11y.spec.ts` | M10 |
| Regulation Map | RG01 Rule cards, numbered sources | `Regulation.tsx:58-206` | Static facts checked 2026-11-25 with source links; Korea zero threshold marked "approved, not yet enforced". Not legal advice. | DEMONSTRATION ONLY | `evidence.spec.ts:184` | M10 |
| Legal | LG01 Disclaimer, privacy, credits | `Legal.tsx:17` | Static. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| 404 | NF01 Not-found page | `NotFound.tsx:13`, `notfound/NotFoundScene.tsx:38` | Links to existing pages. | LOCAL VERIFIED | `nav-stress.spec.ts`, `links.spec.ts` | M10 |
| Developers | DV01 Copy "pnpm demo" | `developers/VoiceScene.tsx:167`, `ui.tsx:473` | Copies the command. | LOCAL VERIFIED | `a11y.spec.ts` (render) | none |
| Developers | DV02 A2A four-message stepper | `VoiceScene.tsx:197` | Switches an explanatory sentence. | DEMONSTRATION ONLY | `a11y.spec.ts` | none |
| Developers | DV03 Equaliser canvas and pulse | `VoiceScene.tsx:27-77,178` | Decoration; no audio, nothing is measured (code comment). | DEMONSTRATION ONLY | none | none |
| Developers | DV04 Node API table | `developers/copy.ts:209-248` | Hand-written. Documented `POST /api/flows` fields the node rejects and omitted six endpoints. Corrected against `app.ts`. No test ties it to the routes. | PARTIAL | read against `app.ts:59-357` | M13 |
| Developers | DV05 Sample Agent Card and mandate JSON | `developers/code.ts:22-86` | Fictional values, `<placeholders>` for deployment-specific ones. | SYNTHETIC TEST FIXTURE | none | none |
| Developers | DV06 `pnpm demo` quickstart | `code.ts:9-11` | Starts anvil + deploy + seed + node + web on 4000. | LOCAL VERIFIED | Playwright `webServer` (`playwright.config.ts`) | none |
| Developers | DV07 `pnpm hsp:smoke` | `code.ts:17-21` | 0.01 USD payment against HSP QA, a human types "yes" twice. | LIVE VERIFIED | `proof.json.smoke` (20 receipts), `evidence.spec.ts:202` | none |
| Node API | E01 `GET /health` | `app.ts:91` | Mode, HSP mode, approval mode, chain ids, HSP health. | LOCAL VERIFIED | Playwright `webServer` URL; `chip.spec.ts` (mode) | none |
| Node API | E02 `GET /api/world` | `app.ts:104` | Institutions, agents with on-chain status, mandate, settlement chain. | LOCAL VERIFIED | `scenarios.test.ts:184` | none |
| Node API | E03 `POST /api/flows` | `app.ts:167` | approver auth; only `scenario` (S1, S2, S3, S5, S5b) and `goal` (200 chars); other fields 400; optional `Idempotency-Key`. | LOCAL VERIFIED | `scenarios.test.ts:184`, `security.test.ts`, `comparison.test.ts`, `ui.spec.ts:5` | M13 |
| Node API | E03a `POST /api/v1/payment-intents` | `app.ts` | approver auth; exactly {vendor, sku, purpose, maxUsd, reference} for a registered catalogue SKU; mandatory `Idempotency-Key`; payee/amount fields 400; vendor quote above `maxUsd` refused (`AMOUNT_MISMATCH`). | LOCAL VERIFIED | `payment-intent.test.ts` 3/3, `external-client.test.ts` (separate process) | added after inventory |
| Node API | E03b `GET /api/v1/payment-intents/:id` | `app.ts` | Normalised decision, reason, institution decision record, payment/delivery/dispute lifecycle, proof and reconcile links. | LOCAL VERIFIED | `payment-intent.test.ts`, `scenarios.test.ts` (dispute) | added after inventory |
| Node API | E04 `GET /api/flows`, `GET /api/flows/:id` | `app.ts:189-200` | Lists and details; raw HSP finalize/submit arguments are never exposed. | LOCAL VERIFIED | `scenarios.test.ts:184` | none |
| Node API | E05 `GET /api/flows/:id/events`, `GET /api/events` (SSE) | `app.ts:202-215` | Event streams; 15 s keep-alive. | LOCAL VERIFIED | `ui.spec.ts:5` (timeline); no HTTP-level test | none |
| Node API | E06 `GET /api/flows/:id/reconcile` | `app.ts:157` | Read-only reconciliation, approver auth, 409 when evidence is unavailable; never submits a replacement. | LOCAL VERIFIED | `security.test.ts:94-162`, `comparison.test.ts:119` | M13 |
| Node API | E06b `POST /api/flows/:id/recover-anchor` (T60) | `anchor-recovery.ts` | Owner-gated anchor recovery. Dry run by default; execution needs `confirmRecordId`, the receiving institution's countersignature and a single-writer claim. Never pays or resubmits. | LOCAL VERIFIED | `anchor-recovery.test.ts` (7), `recovery-matrix.test.ts` (7) | none |
| Node API | E07 `GET /api/approvals` | `app.ts:218` | Lists approvals, optional status filter. | LOCAL VERIFIED | `ui.spec.ts:5` | none |
| Node API | E08 `POST /api/approvals/:id/approve` and `/decline` | `app.ts:221-232` | Human decision; approver token required in live mode. | LOCAL VERIFIED | `ui.spec.ts:5`; integration decides through `rt.approvals` | none |
| Node API | E09 `POST /api/institutions/:id/agents/:address/status` | `app.ts:235-257` | Freeze/Unfreeze through the owning institution; admin auth; 403 for an agent of another institution. | LOCAL VERIFIED | `ui.spec.ts:33` | M6 |
| Node API | E10 `GET /api/records`, `GET /api/records/:recordId` | `app.ts:260-280` | Ledger records read from the chain. | LOCAL VERIFIED | `scenarios.test.ts:184` (list); `:recordId` has no direct test | none |
| Node API | E11 `POST /api/regulator/open`, `GET /api/regulator/log` | `app.ts:281-291` | Regulator auth; unauthenticated attempts are logged. | LOCAL VERIFIED | `privacy.test.ts:58`, `ui.spec.ts:33` | M13 |
| Node API | E12 `GET /api/proof/bundles/:flowId` | `app.ts:294-307` | Sanitized portable bundle; 409 if the consent-bound bundle is unavailable. | LOCAL VERIFIED | `proof-bundle.test.ts:32` | M13 |
| Node API | E13 `GET /api/proof` | `app.ts:308-357` | Counters and payments; mode text "sandbox (simulated payment rail)" or "live (HSP QA)". The result report header reads "HSP Agentic Payment - QA Result" even for the mock. | LOCAL VERIFIED | `scenarios.test.ts:184` | none (see Remaining) |
| Node API | E14 `POST /api/authorities/current/withdraw` | `app.ts:59-64` | Approver auth; withdraws the current mandate (does not cancel signatures already issued). No UI control. | PARTIAL | effect: `security.test.ts:230-241` via `store.revokeAuthority`; the HTTP route has no test | M13 (documented) |
| Node API | E15 A2A servers: `/a2a/agents/:id`, `/a2a/institutions/:id`, procurement card | `app.ts:66-88`, `packages/a2a/src/index.ts:219-220` | Agent Card plus JSON-RPC. `userBuilder: noAuthentication` by design; the procurement agent rejects orders. | LOCAL VERIFIED | `a2a.test.ts`, `scenarios.test.ts:184`, `isolated.test.ts` | none |
| Node API | E16 Auth + CORS middleware | `app.ts:27-55` | `Access-Control-Allow-Origin: *`; token `sandbox` disables auth only when HSP is the mock. | LOCAL VERIFIED | `privacy.test.ts:58` | none |
| Node API | E17 Static SPA fallback | `app.ts:359-364` | Serves `apps/web/dist` and `index.html` for non-API paths. | LOCAL VERIFIED | default Playwright project | none |
| Isolated services | E18 Institution server: `GET /health`, A2A, `POST /commands` | `institution-server.ts:24,34,35` | Bearer coordinator credential; whitelisted commands; loopback only. | LOCAL VERIFIED | `isolated.test.ts` (5), `institution-auth.test.ts` (3) | none |
| Isolated services | E19 Payer signer: `/health`, `/pending`, `/issued`, `/audit`, `POST /approvals`, `POST /sign` | `signer-server.ts:23-62` | Separate process with mutually authenticated, replay-resistant transport (T56); re-verifies each request; owner EIP-712 approvals; chain-audited budget. Used by `pnpm demo`/`pnpm start` on anvil (T61, simulated owner device) and by `pnpm demo:isolated`; HTTPS for a remote host. | LOCAL VERIFIED | `signer-boundary.test.ts` (7), `signer-transport.test.ts` (18), `sandbox-signer.test.ts` (1), `spending-audit.test.ts` (3) | none |
| Chain | E20 Mainnet (chain 177) deployment and payments | no UI surface | Nothing deployed. The UI shows no 177 evidence and the About scope says "planned and not done yet". | OWNER BLOCKED | `MAINNET_DEMONSTRATION_PLAN.md`, `GATES.md` | none |
| Hosting | E21 Public static site (GitHub Pages) | `.github/workflows/pages.yml` | Workflow skipped while the repository is private; no verified public judge deployment. | OWNER BLOCKED | `GATES.md:13` | none |

## Misleading items found and fixed (all in `apps/web/src`, plus one assertion in `e2e/ui.spec.ts`)

| # | Finding | Where (after the fix) | Fix |
|---|---|---|---|
| M1 | Static pages labelled the recorded `proof.json` as "Recorded Sandbox Data" / "the sandbox run recorded in proof.json" although its mode is "live (HSP QA)" (6 payments on Sepolia). Live evidence was shown as sandbox, and the chip popover repeated it. | `i18n.tsx:27`, `control-room/copy.ts`, `compliance/copy.ts`, `proof/copy.ts`, `audit/copy.ts`, `receipt/copy.ts`, `verify/copy.ts`, `institutions/copy.ts`, `mandates/copy.ts`, `agents/copy.ts`, `approvals/copy.ts`, `Audit.tsx:122-128`, `audit/data.ts:28` | Neutral "Recorded Snapshot"; every page that shows recorded numbers shows the snapshot's own mode badge (added to Audit). Popover keeps "simulated payment rail" and says the badge states the run's rail. |
| M2 | Control Room hero stat "2 Human Approvals" sat beside measured counts. It is a protocol rule, not a measurement. | `control-room/CyberScene.tsx:57-61`, `control-room/copy.ts` | Label "Human Approvals per Payment"; comment states it is the rule. |
| M3 | "Run the Sandbox Trip" and "five scenarios run on the sandbox rail" were shown even when the node runs HSP QA. | `CyberScene.tsx:99`, `ControlRoom.tsx:44,50`, `control-room/copy.ts` | Label "Run the HSP QA Trip" and a lead that says approvals authorize real test-network payments when `world.mode === "live"`. |
| M4 | Corridor card printed "HSK Chain · Local anvil" and "HashKey HSP · Local anvil" on the sandbox: a local chain and a mock HSP under real product names. | `control-room/Console.tsx:186-190` | "Ledger · <chain label>" and "Simulated HSP" or "HashKey HSP QA" by mode. |
| M5 | Run buttons could fail without any sign (a node refusal threw into `void run()` or `.catch(() => undefined)`). | `Console.tsx:248,279-295,319`, `ControlRoom.tsx:32` | The refusal is kept in state and shown as an alert ("The node refused to start the scenario (...)"). |
| M6 | Freeze/Unfreeze confirmed "Frozen on HSK - tx ..." even when the transaction went to local anvil. | `compliance/Console.tsx:172-173`, `e2e/ui.spec.ts:38,42` | Names the chain the node used ("Frozen on Local anvil - tx"; stays "HSK" on HSK chains). The two sandbox assertions were updated to the new truthful text. |
| M7 | Compliance never said the screening is a simulation; the Screening button could fail silently. | `compliance/Console.tsx:178-195,248-262`, `compliance/copy.ts` (`screeningNote`, gate card 2, `watchLead`) | Disclosure on the report card and the Human Gate panel (deterministic rules over fictional lists, not an AML, sanctions or KYC provider); failed reads are shown. |
| M8 | "Live from the node" was drawn in the green "real" tone (Institutions, Mandates, Audit) next to fictional sandbox data. | `Institutions.tsx:90`, `Mandates.tsx:127`, `Audit.tsx:122-128` | Neutral tone; Audit adds the snapshot's mode badge. |
| M9 | The static `/verify` showed "Verified - Every check on this payment passed" for a plain `proof.json` lookup, and the Recent list said it came from "this node's own flow log". | `Verify.tsx:195,320`, `verify/copy.ts` (`recordedVerifiedSub`, `recentHintRecorded`) | Sub-text says the snapshot was searched, no chain was queried, and to check the transaction in the explorer. The headline "Verified" is unchanged (pinned by `evidence.spec.ts`). |
| M10 | "Run the Sandbox", "Try the Sandbox", "Run It in the Control Room", "Run a Payment", "Try It in the App" promised a run on the static site, which cannot run one. | `about/StairScene.tsx:125`, `developers/VoiceScene.tsx:135`, `HowItWorks.tsx:49`, `UseCases.tsx:108`, `Regulation.tsx:192`, `Landing.tsx:217`, `notfound/NotFoundScene.tsx:38`, `i18n.tsx` (`runRecorded`) | On the static build the label is "See the Recorded Snapshot". |
| M11 | Landing text: "Two licensed institutions exchange the Travel Rule data". The two institutions are fictional. | `landing/copy.ts:55,128` | "Two institutions (fictional in this demo; licensed ones in a real deployment)". |
| M12 | About heading "... and the live answer to each" over a static table. | `about/copy.ts:72` | "... and where to see each answer". |
| M13 | Developers API table documented `POST /api/flows { scenario, goal?, maxUsd?, fallback? }` (the node answers 400 to any field but `scenario` and `goal`; only S1, S2, S3, S5, S5b start), said all reads are open (reconcile and the regulator log need a token), and omitted six routes. | `developers/copy.ts:209-248` (EN) and `:447-486` (KO) | Body, scenario list, `Idempotency-Key`, return shape corrected; added `/api/events`, `/reconcile`, `/api/regulator/log`, `/api/proof/bundles/:flowId`, `/api/authorities/current/withdraw`. |
| M14 | Proof's "What is real" table asserts the HSK testnet split while a sandbox node shows local-chain contracts above it. | `proof/copy.ts` (`realHint`) | The hint says the table describes the live testnet evidence and that the header chip is the page's own mode. |

Also changed while there: the Landing carousel label "Try it: S1" no longer shows its verb on the static site (`Landing.tsx:208`).

## Remaining unsupported, partial or open (not fixed in `apps/web/src`)

1. Static `/verify` is a snapshot lookup (V02). It cannot query a chain; it says so, but the word "Verified" remains the headline (pinned by `evidence.spec.ts`).
2. KRW amounts (A05) use one fixed env rate (`FX_USD_KRW_FALLBACK`); no live FX exists (planned only).
3. Regulator access is one shared key with API-level record selection (K08). Disclosed in the UI; no cryptographic per-record authorization.
4. `POST /api/authorities/current/withdraw` has no UI control and no HTTP test (E14). The effect is tested at store level only.
5. `GET /api/records/:recordId` and the SSE routes have no HTTP-level test (E05, E10).
6. Live-mode behavior of every console action (C11, token paths of C09, K03 on chain 133) is unrun on the current v2 code. Historic v1 live evidence does not certify it.
7. `GET /api/proof` renders each payment's report under the official header "HSP Agentic Payment - QA Result" even for the mock (`packages/hsp`, outside this task's ownership). The Proof page puts a "simulated" pill and the mode badge beside it.
8. The `liveOnly` route flag is unused, so the static site exposes live-only routes in their recorded states. Each states that nothing runs there.
9. `apps/web/pages/faq.html`, `landing.html` and their `public/` copies are standalone documents outside `apps/web/src`; they were only searched for "licensed" wording, not audited.
10. The new Korean strings are drafts and are not yet listed in `docs/design/ko-review.md` (outside this task's files).
11. `docs/design/preview/pinned.mjs:84,87` still pins "Frozen on HSK - tx" (design fixture script; not run by `package.json` or CI). Against the fixture world (label "anvil (preview fixture)") it needs the same update as `e2e/ui.spec.ts`.
12. `Access-Control-Allow-Origin: *` with the open sandbox token (`app.ts:27-55`): on a locally running sandbox any web page can call the write routes. Live mode requires tokens. Backend; reported, not changed.
13. Owner-blocked: BUIDL 51746 and repository visibility (S07), Pages deployment (E21), HSK mainnet deployment (E20).
14. Roadmap items on About (B03) and "signed Agent Cards, NexaID, refund, netting, escrow" are not implemented and not offered as actions.
15. On this Windows host `pnpm demo` stops with `spawn pnpm ENOENT` (`scripts/demo.ts:14,19` spawn `pnpm` without a shell), so the `webServer` of `playwright.config.ts` cannot start the sandbox. `e2e/ui.spec.ts` was run against a sandbox node started by hand (anvil, then `tsx services/node/src/main.ts` with `HSP_MODE=mock LEDGER_NETWORK=anvil PORT=4100`).

## How this was checked

- Routes and actions: `router.ts`, every `pages/*.tsx` and `pages/*/*.tsx`, `shell/*`, `ui.tsx` (grep for `onClick`, `<button`, `<form`, `href=`, `useJson`, `post(`, `get(`).
- Endpoints: `services/node/src/app.ts`, `institution-server.ts`, `signer-server.ts`, `institution-remote.ts`, `packages/a2a/src/index.ts`.
- Evidence: every test file named above exists in the repository. Browser specs run for this change: `chip`, `evidence`, `copy-style` on the static project (18/18); `a11y`, `chip`, `copy-style` on the live-build (fixture) project (20 passed, 7 skipped by the spec itself); `ui.spec.ts` against a hand-started sandbox node (3/3, including the changed "Frozen on Local anvil - tx" text).
- `pnpm typecheck`, `pnpm lint` and `pnpm web:build` pass with these changes.
