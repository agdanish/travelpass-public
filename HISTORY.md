# Development history

TravelPass was built in a private repository. That repository also holds planning notes, operator runbooks and machine-control branches, so it was not published. This repository is a reviewed snapshot of its final state, made by `pnpm release:export`.

This file lists every commit of the private development branch, oldest first. Each row gives the real commit hash, time (UTC) and author. The subject is withheld only where it names a private planning document; those rows say *[private planning note]*. Machine host names in subjects are replaced by `<server>`. Nothing is invented and nothing is reordered.

- **373 commits** from 23 Nov 2026 20:36 UTC to 02 Dec 2026 08:19 UTC.
- **By day:** 23 Nov 21, 24 Nov 19, 25 Nov 56, 26 Nov 44, 27 Nov 85, 28 Nov 49, 29 Nov 29, 30 Nov 13, 01 Dec 29, 02 Dec 28
- **By author:** Human (Danish) 183, AI agent (Claude) 181, Live server (automated proof commits) 9. AI coding agents worked under the repository's agent rules (`AGENTS.md`, kept private). Commits the AI agent authored, and many the human authored, carry its co-author trailer.
- **Subjects withheld:** 39.
- **On-chain timeline:** the dated public transactions in [`docs/proof/`](docs/proof/) and [`deployments/`](deployments/) are independent of this log. They include HSP QA payments on 25–28 Nov, the HSK testnet deployment on 28 Nov, and the HSK mainnet deployment and runs on 2 Dec.

The organizers can have read access to the full private repository on request.

| # | Time (UTC) | Commit | Author | Subject |
|---|---|---|---|---|
| 1 | 2026-11-23 20:36 | `2375669` | Human | Initial commit |
| 2 | 2026-11-23 20:55 | `1e7c23d` | AI agent | M1: scaffold monorepo and TravelPass contracts |
| 3 | 2026-11-23 20:59 | `1a630b3` | AI agent | T2.1: core library — canonical JSON, envelope, IVMS101, mandate, attestation, screening, VBS, reducer |
| 4 | 2026-11-23 20:59 | `49a05d3` | AI agent | T1.5: ledger invariant tests |
| 5 | 2026-11-23 20:59 | `b590c29` | AI agent | T1.4: ABI export and Blockscout standard-JSON artifacts |
| 6 | 2026-11-23 20:59 | `fff64b4` | AI agent | T0.2: config package — pinned networks/tokens, env schema, keys, deployments |
| 7 | 2026-11-23 21:12 | `ff95874` | AI agent | T3.4: A2A v1.0 package — Agent Cards with TravelPass + x402 extensions, JSON-RPC mount and client |
| 8 | 2026-11-23 21:12 | `03d5349` | AI agent | T2.2: HSP adapter + guide-faithful mock (official guide saved in docs/vendor) |
| 9 | 2026-11-23 21:12 | `1b74436` | AI agent | T3.6: chain package — viem clients, registry/ledger/token clients, enumeration reader, deploy |
| 10 | 2026-11-23 21:12 | `a295f82` | AI agent | T0.3: keys:generate — fills .env.local (mode 600), never overwrites, prints addresses only |
| 11 | 2026-11-23 21:32 | `7de4e03` | AI agent | T2.3/T3.7: node service — compliance nodes, vendor agents, flow runner; all scenarios green on anvil |
| 12 | 2026-11-23 21:36 | `182a513` | AI agent | T1.4/T4.2: scripts — deploy, seed, verify on Blockscout, fund (human), hsp:discover, hsp:smoke, scenario, demo, proof:export |
| 13 | 2026-11-23 21:43 | `ff5eaa5` | AI agent | T5.1–T5.6: web app (Control Room, Compliance + Regulator, Proof, About) + Playwright e2e; server setup script |
| 14 | 2026-11-23 21:44 | `62705a5` | AI agent | T5.6: isolate e2e on a fresh node + database (port 4100); explain STRUCTURING on repeated S1 |
| 15 | 2026-11-23 21:47 | `b10f16b` | AI agent | T3.4/T7.1: README, A2A extension spec, CI workflow, MIT license; proof reports carry the TravelPass record line |
| 16 | 2026-11-23 21:47 | `a75f1c8` | AI agent | T0.4: CI lets Foundry fetch solc; MEMORY status |
| 17 | 2026-11-23 21:48 | `12aef30` | AI agent | T5.5/T7.2/T7.4: Pages workflow (About + Proof), Marp deck, pitch script, Q&A, social posts |
| 18 | 2026-11-23 21:53 | `65a2808` | AI agent | CI: actions on Node 24 majors; Pages skipped while repo is private; setup fits 1 GB VM; deck claims match measured counts |
| 19 | 2026-11-23 21:55 | `9dbc714` | AI agent | Pages workflow: quote the name (a colon made the YAML invalid) |
| 20 | 2026-11-23 22:00 | `9ca8139` | AI agent | T4.2: proof:push (publishes only proof paths, refuses on any .env.local secret) + server:update; MEMORY status |
| 21 | 2026-11-23 22:39 | `f36bad2` | AI agent | T7.3: sandbox demo video automation (Playwright, EN+KO captions, 1080p); timeline race fix; poll title shows real interval |
| 22 | 2026-11-24 04:03 | `1fd9f6f` | AI agent | T7.5/D0: brand + logo, design-study kit, research, Copilot instructions |
| 23 | 2026-11-24 04:28 | `2a36c87` | AI agent | Record procurement agent address and server status |
| 24 | 2026-11-24 04:32 | `332fd43` | AI agent | Add HANDOFF.md: full context for Copilot continuation |
| 25 | 2026-11-24 05:11 | `93db030` | Human | D1: design study + cookbook |
| 26 | 2026-11-24 06:50 | `21bb6bd` | Human | D2: wire design tokens, self-hosted fonts and the dark/light theme into apps/web |
| 27 | 2026-11-24 06:55 | `986cb52` | Human | D3: component library on tokens (buttons, status pills, chips, hash, cards, tables) + lucide-react |
| 28 | 2026-11-24 07:00 | `74aa61b` | Human | D4: shell — sticky 56 px header, announcement-strip mode banner, theme toggle, skip link, footer |
| 29 | 2026-11-24 07:04 | `4427770` | Human | D5: Control Room — corridor, live timeline, approval drawer on the design tokens |
| 30 | 2026-11-24 07:08 | `03828ad` | Human | D6: Compliance and Proof on the design tokens |
| 31 | 2026-11-24 07:12 | `c838ca5` | Human | D7: About — hero wash, display headline, trust strip, tables and cards on tokens |
| 32 | 2026-11-24 07:12 | `bb49d65` | Human | D8: logo recolour — violet tile via brand/palette.json + pnpm brand:build (shapes unchanged) |
| 33 | 2026-11-24 07:16 | `98bf724` | Human | D9: design-preview fixture server + pinned-name smoke; fixes it found |
| 34 | 2026-11-24 07:27 | `26c5421` | Human | D10: design phase B evidence and docs — before/after, measured after, gap analysis, KO drafts, MEMORY |
| 35 | 2026-11-24 07:42 | `c1a27c5` | AI agent | Brand: add owner logo kit (violet ticket mark) and BUIDL/transparent derivatives |
| 36 | 2026-11-24 07:46 | `a7d7eda` | Human | D11: adopt owner logo kit |
| 37 | 2026-11-24 07:56 | `57d1958` | Human | Remove all em-dashes from the repo's text |
| 38 | 2026-11-24 09:15 | `013674b` | Human | D12: TravelPass landing and FAQ pages |
| 39 | 2026-11-24 10:23 | `9151b89` | AI agent | Docs: organiser notes (mainnet deploy deferred; allowlisting still pending) |
| 40 | 2026-11-24 18:23 | `5cf168b` | AI agent | Docs: motion-pages brief (18 Motionsites templates mapped to TravelPass pages) |
| 41 | 2026-11-25 04:37 | `c080872` | AI agent | Docs: motion brief v2 (all 18 templates in full + continuation), organiser notes (faucet guide) |
| 42 | 2026-11-25 04:45 | `bef7638` | AI agent | Docs: motion brief v2.1 (template videos approved, self-hosted) + Motionsites licence note |
| 43 | 2026-11-25 06:33 | `85d2f2e` | Human | P0: shared shell, hash router, motion policy and scene fonts |
| 44 | 2026-11-25 06:53 | `4812701` | Human | P7: Control Room - Cyber Layer scene with the working console below |
| 45 | 2026-11-25 07:19 | `0db1ca6` | Human | P11: Proof - Facet glass-shard scene with judge mode below |
| 46 | 2026-11-25 07:44 | `5bd0df8` | Human | P3: Payment Receipt - Kindred dot-matrix hands scene + ticket-style receipt (skin dots) |
| 47 | 2026-11-25 08:17 | `edd3bda` | Human | P14: Verify Payment - ASCII robot-eye scene, wordmark over three cards, real lookup below |
| 48 | 2026-11-25 08:31 | `8287c2b` | Human | P6: How It Works - Design World glass cube over "Know Your Agent", the flow and six questions below |
| 49 | 2026-11-25 08:34 | `ca67b88` | Human | Wrap Tier 1: credit line (footer + README), readable Proof counter labels, MEMORY status |
| 50 | 2026-11-25 09:07 | `3e91ec1` | Human | P16: Compliance Console - "Mainframe" scene, watchlist and console |
| 51 | 2026-11-25 09:46 | `bc2a67a` | Human | P15: Approval Inbox - "Contact Cybernetic" scene, a working queue and history |
| 52 | 2026-11-25 10:21 | `b3695c5` | Human | P17: Agent Registry - "IntelligentX" scene, searchable roster and agent records |
| 53 | 2026-11-25 10:23 | `c4c402e` | Human | T4.3: get_order falls back to requested flow_id; fix discover dummy cart |
| 54 | 2026-11-25 10:23 | `8423807` | Human | T4.3: get_order falls back to requested flow_id; fix discover dummy cart |
| 55 | 2026-11-25 10:26 | `2a37a00` | Human | T4.3: normalizeOrder reads live get_order shape (pay_to in method_data, gas config by network) |
| 56 | 2026-11-25 10:26 | `aa5ca0c` | Human | T4.3: normalizeOrder reads live get_order shape (pay_to in method_data, gas config by network) |
| 57 | 2026-11-25 10:46 | `46f4254` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T10:46:54.792Z |
| 58 | 2026-11-25 10:52 | `183eda2` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T10:52:03.081Z |
| 59 | 2026-11-25 10:53 | `2cf05b3` | Human | Docs: MEMORY - HSP allowlisted, discover done, first live payment (payment-safe) |
| 60 | 2026-11-25 11:07 | `ca86b4d` | Human | P4: Trust and Limits - "Axon" scene, particle cloud and the honest limits |
| 61 | 2026-11-25 11:09 | `d9090db` | AI agent | Docs: record server wallet addresses and X25519 public keys (deployer = HSK faucet target) |
| 62 | 2026-11-25 11:21 | `727c226` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T11:21:14.427Z |
| 63 | 2026-11-25 11:26 | `0109721` | AI agent | Docs: record testnet 133 deployment (addresses from deployments/133.json), H2 done, Ledger verify 413 |
| 64 | 2026-11-25 11:32 | `ab55230` | Human | P2: FAQ - "Halftone" scene, a live dot field and the thirteen questions |
| 65 | 2026-11-25 11:47 | `8a47b24` | AI agent | Scripts: pnpm hsp:batch --count N (live payments in a row, stops at the first non-safe one) |
| 66 | 2026-11-25 11:55 | `b9baa16` | Human | P18: Not found - "Nexto" scene, the address that did not match and three ways on |
| 67 | 2026-11-25 12:03 | `4e15730` | Human | Tier 2 wrap: named KPI labels on the recorded Control Room, status notes |
| 68 | 2026-11-25 12:05 | `27f104d` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T12:05:14.369Z |
| 69 | 2026-11-25 12:26 | `858a97b` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T12:26:30.085Z |
| 70 | 2026-11-25 12:37 | `61cccf2` | Human | P5: Statuses and Use Cases - "Vaultra" scene, the legend and four stories |
| 71 | 2026-11-25 12:43 | `f99ab89` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T12:43:33.484Z |
| 72 | 2026-11-25 13:04 | `1e23390` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T13:04:35.384Z |
| 73 | 2026-11-25 13:08 | `c32440d` | AI agent | Docs: 20 live HSP payments verified (receipts, explorer cross-check, balance chain) |
| 74 | 2026-11-25 13:24 | `dba00da` | AI agent | feat(live): live:run — scenarios S1-S6 on HSK testnet with real HSP, terminal approvals |
| 75 | 2026-11-25 13:26 | `337630a` | Human | P10: Developers - template "Vocari" scene and a real developer guide |
| 76 | 2026-11-25 13:59 | `6a4cae8` | AI agent | Docs: S1 live on testnet 133 recorded; next live scenarios |
| 77 | 2026-11-25 14:02 | `c3e657f` | Human | P8: Regulation Map - template "Data Signal" scene and a sourced map of two rules |
| 78 | 2026-11-25 14:41 | `4a30f5c` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T14:41:12.548Z |
| 79 | 2026-11-25 14:41 | `0e4a961` | Human | P12: Audit Log - a belt of real audit events scanned into their exact JSON, with a filterable, exportable event log |
| 80 | 2026-11-25 14:45 | `9d8d45f` | AI agent | feat: ledger:check read-only ledger reader; record live S1-S6 results and the S5b gap |
| 81 | 2026-11-25 14:55 | `76b571b` | Live server | proof: live artifacts from &lt;server&gt; at 2026-11-25T14:55:44.780Z |
| 82 | 2026-11-25 14:56 | `1aef707` | AI agent | Docs: live S1-S6 evidence complete (15 ledger records on chain 133) |
| 83 | 2026-11-25 15:35 | `2f1ef8b` | Human | P9: Institutions - template "Cast and Render" scene and a searchable directory of the three |
| 84 | 2026-11-25 16:20 | `7da86ce` | Human | P13: Mandates - template "Halo Prism" scene (a 3D glass prism splitting a mandate into six fields) and a mandate console |
| 85 | 2026-11-25 16:47 | `3eb3c44` | AI agent | Docs: motion brief v2.2 - About (Targo) is page 19 |
| 86 | 2026-11-25 17:06 | `fdf74b8` | Human | P1: Disclaimer and Privacy - template "Signal ID" scene and a plain notice with the credits |
| 87 | 2026-11-25 17:09 | `310eac6` | Human | Tier 3 wrap: MEMORY status for all eighteen motion pages |
| 88 | 2026-11-25 18:31 | `d2db969` | Human | P19: About - template "Targo Hero + About" in full on a light scene, the old About page as its Continuation |
| 89 | 2026-11-25 18:33 | `4759df6` | AI agent | Docs: Tier 3 done locally (19 pages), integration pass next |
| 90 | 2026-11-25 18:40 | `3b4b81c` | AI agent | Merge design/hashkey-native into main: 19 motion pages, shared shell, brief v2.2 |
| 91 | 2026-11-25 18:40 | `17fe4f3` | AI agent | Docs: HANDOFF start-here block for the next session |
| 92 | 2026-11-25 21:13 | `f728d7a` | Human | P20.1: Freeze on navigation - error boundaries with Retry, and the leaks behind the slow degradation |
| 93 | 2026-11-25 21:33 | `2591d63` | Human | P20.2: Top bar - priority-plus nav, grouped More menu, full-screen phone menu, fixed-width EN \| KO |
| 94 | 2026-11-25 21:43 | `9e69f5b` | Human | P20.3: Sandbox banner -> a small mode chip in the header |
| 95 | 2026-11-25 21:54 | `076899c` | Human | P20.4: Light theme - audited on every route, one writer for the theme, feedback on fixed scenes |
| 96 | 2026-11-25 23:33 | `0f70fbf` | Human | P20.5: page transition, boot gate, own-route context, final engines |
| 97 | 2026-11-26 00:08 | `052e84f` | Human | P20.5b: Page transition on the live page, so input is never blocked |
| 98 | 2026-11-26 00:44 | `3783b8e` | Human | P20.6: Theme switch animation - a circle from the toggle, a colour fade without the API |
| 99 | 2026-11-26 01:29 | `50fc630` | Human | P20.7: Links, citations, verification - what the site says matches the proof |
| 100 | 2026-11-26 03:21 | `cd2536b` | Human | P20.8: Accessibility - axe sweep, structure, 44 px targets, reflow, keyboard walk |
| 101 | 2026-11-26 03:23 | `e6dc2cb` | Human | P20.9: Checks, polish screenshots and status |
| 102 | 2026-11-26 03:56 | `1412616` | Human | P21.1: About follows the theme |
| 103 | 2026-11-26 04:16 | `16200a6` | Human | P20.9b: e2e and demo run on the real node; Windows and fresh-node fixes |
| 104 | 2026-11-26 04:27 | `e5141f0` | Human | P21.2: Landing page as a page of the shell |
| 105 | 2026-11-26 04:36 | `3fe9ec4` | Human | P21.3: Active indicator under More, refreshed screenshots |
| 106 | 2026-11-26 04:43 | `1364a96` | Human | P21.4: A theme switch shows nothing |
| 107 | 2026-11-26 06:06 | `be5ac1e` | Human | P22.0: Honesty pass, testnet and tool counts match the evidence |
| 108 | 2026-11-26 06:23 | `5feebbf` | Human | P22.2: Keep the owner's master logo in the repo |
| 109 | 2026-11-26 06:23 | `6076a90` | Human | P22.1: Title Case for headings and chrome, sentence case for sentences |
| 110 | 2026-11-26 06:59 | `773463f` | Human | P22.3: CI gates on the functional e2e, the timing specs run as an informational step |
| 111 | 2026-11-26 07:25 | `c23eb8d` | Human | P22.3b: Correct the CI note, the timing specs pass on their own |
| 112 | 2026-11-26 09:07 | `b007221` | Human | T22.4: Fix renderer stalls and require all browser checks |
| 113 | 2026-11-26 12:16 | `baf07c8` | Human | T23.1: Revalidate payment authority and deny unsafe disclosure |
| 114 | 2026-11-26 12:46 | `02a1a2b` | Human | T23.2: Separate institution signers and bind bilateral payment consent |
| 115 | 2026-11-26 13:49 | `efd8656` | Human | T23.3: Verify payment evidence and close authorization bypasses |
| 116 | 2026-11-26 13:53 | `248ea5a` | Human | T23.4: Publish accurate judge materials and reproducible evidence |
| 117 | 2026-11-26 13:54 | `95aedc0` | Human | T23.5: Record exact release validation and remaining owner gates |
| 118 | 2026-11-26 14:13 | `2dc9969` | Human | T23.6: Reserve exact quoted debit including payment fees |
| 119 | 2026-11-26 14:14 | `4da06ae` | Human | T23.7: Record fee-inclusive release regression evidence |
| 120 | 2026-11-26 14:18 | `5d62733` | Human | T23.8: Unify judge answers and prepare an accurate submission draft |
| 121 | 2026-11-26 14:18 | `e23f056` | Human | T23.8: Record final submission-material handoff |
| 122 | 2026-11-26 14:22 | `a77dc88` | Human | T23.8: Align bilingual freeze claims with signer guarantees |
| 123 | 2026-11-26 15:26 | `974f714` | Human | T23.9: Synchronize palette sampling without relaxing checks |
| 124 | 2026-11-26 15:28 | `23a086f` | Human | T24.1: Correct HSP fee schema and validate exact quoted settlement |
| 125 | 2026-11-26 20:14 | `6dcbf2a` | Human | T-release: harden reviewed proof publication |
| 126 | 2026-11-26 20:15 | `fb1f930` | Human | *[private planning note]* |
| 127 | 2026-11-26 20:15 | `96145f7` | Human | T25: Validate fictional artifact delivery integrity |
| 128 | 2026-11-26 20:16 | `e965494` | Human | T24.2: Record bounded mainnet funding evidence |
| 129 | 2026-11-26 20:17 | `8747143` | Human | T24.5: trace complete owner directive by source line |
| 130 | 2026-11-26 20:17 | `6c48d18` | Human | T24.6: normalize directive appendix line separators |
| 131 | 2026-11-26 20:18 | `139c0c4` | Human | T25: Record parallel validation checkpoint |
| 132 | 2026-11-26 20:19 | `6749db0` | Human | T25: Encode fictional decimal measurement canonically |
| 133 | 2026-11-26 20:22 | `5d728a4` | Human | T25: Add standalone delivery integrity verifier |
| 134 | 2026-11-26 20:30 | `17d79bc` | Human | T25: Validate external sandbox integration client |
| 135 | 2026-11-26 20:30 | `55489d3` | Human | T25: Preserve independently checked Sepolia receipt |
| 136 | 2026-11-26 20:32 | `74c6806` | Human | T25: diagnose post-payment anchor recovery safely |
| 137 | 2026-11-26 20:34 | `16e385a` | Human | T25: reconcile isolated institution profiles |
| 138 | 2026-11-26 20:35 | `3edf816` | Human | T24.7: Include HSK oracle fees in deployment preflight |
| 139 | 2026-11-26 20:35 | `54dc79f` | Human | T25: Match recovered proof to owner payment identifiers |
| 140 | 2026-11-26 20:35 | `200235c` | Human | T25: compare isolated receiving policy on mock HSP |
| 141 | 2026-11-27 01:59 | `b43e179` | Human | T25: Record combined continuation validation |
| 142 | 2026-11-27 02:01 | `09c3197` | Human | T25: Reject unsupported payment intent fields |
| 143 | 2026-11-27 02:03 | `aaa8ee6` | Human | T25: constrain isolated transport and bind worker policy |
| 144 | 2026-11-27 02:03 | `e8b2ce1` | Human | T25: exercise paired payment mutation and replay cases |
| 145 | 2026-11-27 02:04 | `2abb754` | Human | T25: Reject upstream fee error envelopes before signing |
| 146 | 2026-11-27 02:05 | `316e835` | Human | T25: Checkpoint fee and institution hardening |
| 147 | 2026-11-27 02:06 | `23b881e` | Human | T25: Record combined adversarial regression results |
| 148 | 2026-11-27 02:07 | `743e137` | Human | T25: compare expiry signer and anchor failure |
| 149 | 2026-11-27 02:08 | `eeed221` | Human | T25: Expose portable authority verification limits |
| 150 | 2026-11-27 02:09 | `9cd176a` | Human | T25: Label proof verification as partial |
| 151 | 2026-11-27 02:10 | `ca4de1c` | Human | T25: Correct owner evidence publication instructions |
| 152 | 2026-11-27 02:11 | `352aa29` | Human | T25: Independently corroborate HSK settlement anchor |
| 153 | 2026-11-27 02:12 | `907916b` | Human | *[private planning note]* |
| 154 | 2026-11-27 02:14 | `b3bcffc` | Human | T25: Verify historical clearance signatures independently |
| 155 | 2026-11-27 02:17 | `7f29c17` | Human | T25: Bind proof publication to reviewed Git blobs |
| 156 | 2026-11-27 02:18 | `d086733` | Human | T25: Bind institutional consent to authority scope |
| 157 | 2026-11-27 07:27 | `41df47f` | Human | T24.8: Estimate representative HSK L1 and operator fees |
| 158 | 2026-11-27 07:30 | `679ece0` | Human | T25: Guard proof exports before public writes |
| 159 | 2026-11-27 07:31 | `b8eb8aa` | Human | T25: Checkpoint V3 tests and bound verifier process time |
| 160 | 2026-11-27 07:32 | `c5a9d7f` | Human | T25: Add dated regulatory reference profiles |
| 161 | 2026-11-27 07:32 | `9b498b9` | Human | T25: independently verify institution settlement anchors |
| 162 | 2026-11-27 07:34 | `604c4ec` | Human | T25: Map scoped evidence to directive source lines |
| 163 | 2026-11-27 07:35 | `08b240b` | Human | T25: Record combined worker security validation |
| 164 | 2026-11-27 07:39 | `4c055aa` | Human | T25: Clarify requirement completion evidence |
| 165 | 2026-11-27 07:40 | `4c48329` | Human | T25: Reproduce coordinator payer key bypass |
| 166 | 2026-11-27 07:41 | `ec7de08` | Human | T24.8: Refresh read-only mainnet deployment fee quotes |
| 167 | 2026-11-27 07:41 | `382e30c` | Human | T25: Verify individual fee-inclusive proof limit |
| 168 | 2026-11-27 07:43 | `9356e33` | Human | T25: Classify scoped directive acceptance units |
| 169 | 2026-11-27 07:44 | `2a89b14` | Human | T25: Exercise sandbox isolated signer boundary |
| 170 | 2026-11-27 07:44 | `064926e` | Human | T24.8: Record owner-reported funding route |
| 171 | 2026-11-27 07:50 | `85c5530` | Human | T25: Fail closed on invalid authority timing and budget |
| 172 | 2026-11-27 07:51 | `5286af9` | Human | T25: Bind exported proof bundle to requested flow |
| 173 | 2026-11-27 07:57 | `85dea69` | Human | T25: Correct failed proof export message |
| 174 | 2026-11-27 08:04 | `d1da245` | Human | T25: Refuse ambiguous same-payer receipt events |
| 175 | 2026-11-27 08:11 | `a8a3a72` | Human | *[private planning note]* |
| 176 | 2026-11-27 09:08 | `5e8b725` | Human | T27: Record mainnet funding and plan the functional demonstration |
| 177 | 2026-11-27 09:08 | `e1b182c` | Human | T26: Isolate payer key in a separately provisioned signer with chain-audited budget |
| 178 | 2026-11-27 09:21 | `3be6419` | Human | T28: Run the isolated demo through the payer signer and prepare the testnet rehearsal |
| 179 | 2026-11-27 09:22 | `c1aa9a9` | Human | T29: Prove signer reservations are atomic under concurrency and failure |
| 180 | 2026-11-27 09:27 | `47019b4` | Human | T30: Accept structured institution payment intents through a versioned API |
| 181 | 2026-11-27 09:27 | `544e7f6` | Human | T31: Exercise payment intents from a separate client process; update threat evidence |
| 182 | 2026-11-27 09:29 | `d88b4fc` | Human | T32: Prove signer budget, history and audit window survive a process restart |
| 183 | 2026-11-27 09:33 | `0513290` | Human | T33: Remove the principal key from the isolated coordinator |
| 184 | 2026-11-27 09:34 | `8a80286` | Human | *[private planning note]* |
| 185 | 2026-11-27 09:35 | `a9cb0ac` | Human | T35: Bind discovered offers to the vendor endpoint that was queried |
| 186 | 2026-11-27 09:41 | `de184e0` | Human | *[private planning note]* |
| 187 | 2026-11-27 09:42 | `86ddca9` | Human | T36: Mark A10 decision attribution verified (local) |
| 188 | 2026-11-27 09:43 | `0c5a172` | Human | T37: Record an explicit dispute when a settled payment is not matched by a conforming delivery |
| 189 | 2026-11-27 09:50 | `cd396f7` | Human | T38: Exercise enforced approver auth on the intent API; record inventory, metrics and owner rehearsal step |
| 190 | 2026-11-27 09:50 | `ca232c1` | Human | T39: Align README with the isolated live topology, signer boundary and intent API; drop unmeasured coverage claim |
| 191 | 2026-11-27 09:51 | `d5af74c` | Human | T39: Persist continuation checkpoint and metrics |
| 192 | 2026-11-27 09:51 | `e0dcc5b` | Human | T39: Correct weighted metrics after A31 |
| 193 | 2026-11-27 13:10 | `6820f9e` | Human | T41: Refuse cross-origin state changes on the open sandbox; label simulated QA reports |
| 194 | 2026-11-27 13:10 | `405628c` | Human | T40: Remove misleading UI labels and silent failures found by the functional inventory (M1-M14) |
| 195 | 2026-11-27 13:17 | `572edff` | Human | T42: Prevent institution admins from lifting a regulator freeze |
| 196 | 2026-11-27 13:17 | `c0232cd` | Human | *[private planning note]* |
| 197 | 2026-11-27 13:17 | `0b09983` | Human | T42: Regenerate registry ABI/bytecode for the regulator hold |
| 198 | 2026-11-27 13:17 | `b410240` | Human | T43: Final continuation checkpoint with gates on HEAD |
| 199 | 2026-11-27 13:26 | `3b71e74` | Human | T44: Separate the integrator credential from the human approver |
| 200 | 2026-11-27 13:33 | `5d54341` | Human | T45: Carry the owner's exact-digest approval in the portable proof bundle |
| 201 | 2026-11-27 13:35 | `8ab88cc` | Human | T46: Independently re-verify all 27 recorded live settlements; re-quote mainnet for the new registry |
| 202 | 2026-11-27 13:37 | `d868ccb` | Human | T47: P0 traceability map, external validation kit, one-line README positioning |
| 203 | 2026-11-27 13:38 | `77ba6d1` | Human | T48: Prove signer rotation keeps historical proof verifiable and retires the old key |
| 204 | 2026-11-27 13:39 | `ef7f662` | Human | T48: Record ten-perspective review dispositions |
| 205 | 2026-11-27 13:39 | `9f101c9` | Human | T49: Document all directive integration boundaries, implemented vs institution-supplied |
| 206 | 2026-11-27 13:46 | `f05ec11` | Human | T50: Publication manifest and fail-closed sanitized export |
| 207 | 2026-11-27 13:59 | `829d116` | Human | T51: Run the static browser project and the publication export in CI; add flagship demo runbook |
| 208 | 2026-11-27 14:15 | `008d83b` | Human | T52: Final gate record, latency measurement and register update |
| 209 | 2026-11-27 14:46 | `ecce541` | Human | T53: Require the receiving institution's countersignature for on-chain settlement |
| 210 | 2026-11-27 14:47 | `d89e530` | Human | T53: Remove unused import |
| 211 | 2026-11-27 19:40 | `74c09e5` | Human | T54: Keep the public export self-consistent |
| 212 | 2026-11-27 19:40 | `5d171ae` | Human | *[private planning note]* |
| 213 | 2026-11-27 19:55 | `3990264` | AI agent | T56: Mutually authenticated, replay-resistant payer-signer transport |
| 214 | 2026-11-27 20:02 | `64592cc` | AI agent | T57: Bind the settlement countersignature into v4 proof bundles |
| 215 | 2026-11-27 20:13 | `0e43036` | AI agent | T58: Fail-closed ledger capability gate, rehearsal preflight, mainnet re-measure |
| 216 | 2026-11-27 20:14 | `737aec1` | AI agent | T58: Keep rehearsal wallet balances out of the public runbook |
| 217 | 2026-11-27 20:17 | `48edb94` | AI agent | T59: Deterministic release tree digest for independent reproduction |
| 218 | 2026-11-27 20:34 | `11ebc2c` | AI agent | *[private planning note]* |
| 219 | 2026-11-27 21:05 | `2953da4` | AI agent | *[private planning note]* |
| 220 | 2026-11-27 22:54 | `e8c4158` | AI agent | T60: Owner-gated settlement-anchor recovery, dry run by default |
| 221 | 2026-11-27 23:06 | `580c26b` | AI agent | T61: Sandbox payer signer in its own process; refuse in-process signing outside the sandbox |
| 222 | 2026-11-27 23:27 | `a0d4ad8` | AI agent | T62: Cross-chain failure-recovery matrix; gateway failure no longer voids an on-chain payment |
| 223 | 2026-11-27 23:30 | `cf0f1a8` | AI agent | T63: Paired baseline experiment for all ten directive scenarios |
| 224 | 2026-11-27 23:31 | `a0a2cb9` | AI agent | T64: Signed remote reads; exercise the HTTPS signer transport over a non-loopback interface |
| 225 | 2026-11-27 23:32 | `c905f1c` | AI agent | T64: Align README and functional inventory with recovery, signer and comparison changes |
| 226 | 2026-11-28 00:01 | `ddfbf46` | AI agent | *[private planning note]* |
| 227 | 2026-11-28 00:16 | `ba1deb7` | AI agent | T65: Fix order-dependent integration hang (shared anvil nonce cache) |
| 228 | 2026-11-28 00:17 | `e9ae500` | AI agent | T65: Checkpoint update |
| 229 | 2026-11-28 00:54 | `fbc555b` | AI agent | T65: Record remote CI run 56 success |
| 230 | 2026-11-28 01:09 | `7cfd672` | AI agent | T66: Bound registry-administrator abuse on-chain |
| 231 | 2026-11-28 01:14 | `22d677e` | AI agent | T67: Versioned, effective-dated institution policy profiles; precise IVMS101 field map |
| 232 | 2026-11-28 01:18 | `bac1ad8` | AI agent | *[private planning note]* |
| 233 | 2026-11-28 01:28 | `137cf9b` | AI agent | T69: Fix security-review findings in recovery, signer reads and sandbox exposure |
| 234 | 2026-11-28 01:34 | `04133bd` | AI agent | *[private planning note]* |
| 235 | 2026-11-28 01:35 | `2363760` | AI agent | T71: pnpm release:reproduce for automated clean-environment reproduction |
| 236 | 2026-11-28 01:38 | `e25cab6` | AI agent | *[private planning note]* |
| 237 | 2026-11-28 01:38 | `520be47` | AI agent | *[private planning note]* |
| 238 | 2026-11-28 01:59 | `0280f8d` | AI agent | T73: Fix flagship demo proof export found by clean-environment reproduction |
| 239 | 2026-11-28 02:14 | `7ea86e9` | AI agent | T73: Record final closure gate, reproduction and register |
| 240 | 2026-11-28 02:34 | `b370492` | AI agent | T73: Record remote CI run 58 success |
| 241 | 2026-11-28 06:11 | `8ce41d8` | AI agent | T74: Robust settlement-receipt evidence across same-chain RPCs (historical S1 P0) |
| 242 | 2026-11-28 06:17 | `bc8826b` | AI agent | T75: Receipt evidence in every proof path, profiles and an end-to-end pruned-primary test |
| 243 | 2026-11-28 09:12 | `b43e272` | AI agent | T76: Mainnet budget measures deployment gas of the current bytecode |
| 244 | 2026-11-28 09:17 | `9b0649d` | AI agent | T77: Measured rehearsal gas table and a consolidated read-only OCI preflight |
| 245 | 2026-11-28 09:23 | `3290de4` | AI agent | T78: Mainnet-safe role funding, network-scoped RPC selection, profile check in OCI preflight |
| 246 | 2026-11-28 09:29 | `cc7d44e` | AI agent | T79: Authoritative OCI runbook A–F for ~/travelpass-release with low-memory commands |
| 247 | 2026-11-28 09:37 | `cde8a97` | AI agent | T79: Portable-verifier regression, bounded sandbox anvil probe, register and gate records |
| 248 | 2026-11-28 09:39 | `b9d6ff6` | AI agent | T79: Resume order A–F and corrected historical funding instruction |
| 249 | 2026-11-28 10:16 | `afa5d7f` | AI agent | T79: Record remote CI run 61 (web-server start fixed; one static timing sample over budget) |
| 250 | 2026-11-28 10:27 | `942b947` | AI agent | T79: Record CI re-run attempt and final remote status |
| 251 | 2026-11-28 11:51 | `ffc4350` | AI agent | Owner runbook A: sync without an origin remote in the release checkout (observed on OCI) |
| 252 | 2026-11-28 11:54 | `b4b930b` | AI agent | oci:preflight finds Foundry in ~/.foundry/bin and does not fail steps that do not need it |
| 253 | 2026-11-28 12:03 | `8dfe412` | AI agent | Record owner step B on OCI: historical S1 bundle 21/21 with the current verifier; A36 verified |
| 254 | 2026-11-28 12:03 | `dabad39` | AI agent | Record remote CI runs 62-63: no runner assigned (GitHub-side) |
| 255 | 2026-11-28 12:06 | `28f357a` | AI agent | Record owner step C on OCI; step D syncs first and pushes the public deployment record fast-forward only |
| 256 | 2026-11-28 12:14 | `4aa38f4` | Human | Testnet redeploy of current contracts (chain 133) |
| 257 | 2026-11-28 12:16 | `ee2cc49` | AI agent | Record owner step D (testnet redeploy, read-only confirmed) and add E0 testnet source profile |
| 258 | 2026-11-28 12:41 | `b4c0071` | AI agent | coordinator:approve: owner terminal approvals when the Control Room cannot be reached |
| 259 | 2026-11-28 15:20 | `e123a99` | AI agent | Record the owner's live isolated rehearsal: HSP QA payment, countersigned anchor, v4 bundle 30/30 |
| 260 | 2026-11-28 16:23 | `1beb0ec` | AI agent | Judge-facing text reflects the verified live run; clearer 30-second opening |
| 261 | 2026-11-28 16:24 | `b4b8534` | AI agent | *[private planning note]* |
| 262 | 2026-11-28 20:20 | `d3f5001` | AI agent | coordinator:approve runs live adverse scenarios S2/S3 (refused before any signature; no payment) |
| 263 | 2026-11-28 20:21 | `73adba3` | AI agent | Official criteria traceability matrix and 32-point gap analysis |
| 264 | 2026-11-28 20:22 | `841a86c` | AI agent | Ignore agent worktrees under .claude/worktrees |
| 265 | 2026-11-28 20:23 | `76ae5c5` | AI agent | Official criteria re-read live 28 Nov: demo-slot rewording, Q29-Q31, submission requirements |
| 266 | 2026-11-28 20:23 | `11d4edd` | AI agent | Security guarantee matrix: prevent/detect/trust-assumption per threat with fixable findings F1-F6 |
| 267 | 2026-11-28 20:27 | `7405fdb` | AI agent | *[private planning note]* |
| 268 | 2026-11-28 20:28 | `1f7302a` | AI agent | *[private planning note]* |
| 269 | 2026-11-28 20:32 | `e2af505` | AI agent | Record local benchmark results and operational cost model |
| 270 | 2026-11-28 20:32 | `4b204d6` | AI agent | Add local performance and economics benchmark (pnpm bench) |
| 271 | 2026-11-28 20:36 | `7df3d67` | AI agent | T80: Rigorous baseline comparison: five new rows, measured overhead, computed capability classification |
| 272 | 2026-11-28 20:36 | `1362a15` | AI agent | Structuring control holds under concurrency: serialize clearance per payer-payee pair |
| 273 | 2026-11-28 20:39 | `e5c0ca6` | AI agent | Benchmarks: record the concurrency structuring fix |
| 274 | 2026-11-28 20:39 | `a095df3` | AI agent | Controlled comparison: cite the private funding file without an export-breaking link |
| 275 | 2026-11-29 04:28 | `de49266` | AI agent | Separated-operator deployment: per-role containers, PSK loopback links, ops tooling |
| 276 | 2026-11-29 04:30 | `e48209f` | AI agent | Record the autonomy matrix from local execution (10/10 cases as expected) |
| 277 | 2026-11-29 04:30 | `c386417` | AI agent | Autonomous procurement: registry discovery, deterministic supplier scoring and bounded negotiation behind an opt-in PROCURE flow; autonomy matrix |
| 278 | 2026-11-29 04:36 | `2938258` | AI agent | Record 29 Nov criterion-driven gate: unit 375, integration 114, export PASS |
| 279 | 2026-11-29 04:37 | `d442a7c` | AI agent | *[private planning note]* |
| 280 | 2026-11-29 06:22 | `650d8fe` | AI agent | *[private planning note]* |
| 281 | 2026-11-29 06:24 | `b683e4a` | AI agent | Bounded model-driven objective interpretation with deterministic fallback (no model run; simulated endpoint in tests) |
| 282 | 2026-11-29 06:32 | `189091f` | AI agent | F4: require cross-source corroboration for settlement receipts |
| 283 | 2026-11-29 06:39 | `88ea110` | AI agent | Separate institution administration from coordinator orchestration (F3) |
| 284 | 2026-11-29 09:22 | `661eb54` | AI agent | Owner runbook: 29 Nov changes (contracts unchanged; fresh rehearsal required; F3 profile migration; F4 two-operator receipts) |
| 285 | 2026-11-29 09:28 | `d762b07` | AI agent | Close F2: principal-signed EIP-712 step-up verified by institutions, payer signer and proof v5 |
| 286 | 2026-11-29 09:37 | `a1e658c` | AI agent | Export: allowlist benchmark, autonomy and deployment docs; private links as text; documentation IP in test |
| 287 | 2026-11-29 09:41 | `f697aba` | AI agent | *[private planning note]* |
| 288 | 2026-11-29 12:44 | `34e1320` | AI agent | F6: signer daily cap counts outstanding earlier-day authorizations |
| 289 | 2026-11-29 14:25 | `3c22408` | AI agent | F5: principal-signed owner-approval commitment; full/partial/failed assurance |
| 290 | 2026-11-29 14:26 | `da6848d` | AI agent | Runbook: F5 assurance levels and exit codes (historical S1 partial/2 expected; new bundles full/0) |
| 291 | 2026-11-29 14:30 | `a7f8055` | AI agent | Close F8: authenticated institutional decision provenance |
| 292 | 2026-11-29 14:37 | `28786bf` | AI agent | F7: vendor container in compose, live-profile migration, docs |
| 293 | 2026-11-29 14:37 | `e235908` | AI agent | F7: separate vendor signing boundary; coordinator holds no vendor agent key |
| 294 | 2026-11-29 14:45 | `b41bf4f` | AI agent | F7: F8 provenance on vendor-signed v2 orders, operator-only S3 compromise toggle, guarantee matrix |
| 295 | 2026-11-29 14:55 | `ba7b152` | AI agent | Release freeze: F1-F8 closed; gate unit 416, integration 134, contracts 45, compose 72/72, export PASS; owner migration steps |
| 296 | 2026-11-29 19:28 | `fb551b9` | AI agent | *[private planning note]* |
| 297 | 2026-11-29 19:30 | `0179e62` | AI agent | *[private planning note]* |
| 298 | 2026-11-29 19:35 | `c010729` | AI agent | F7 residuals: durable vendor-order replay tracking at institutions; vendor process decides price |
| 299 | 2026-11-29 19:35 | `002b908` | AI agent | *[private planning note]* |
| 300 | 2026-11-29 19:50 | `4f9d713` | AI agent | Reviewer path #/judge: value, live evidence, JSON-rendered comparison, tamper demo |
| 301 | 2026-11-29 19:50 | `ae5ab9b` | AI agent | *[private planning note]* |
| 302 | 2026-11-29 20:02 | `f240316` | AI agent | Evidence e2e: accept /proof contracts that match a README-cited archived deployment; format |
| 303 | 2026-11-29 20:56 | `33988f1` | AI agent | *[private planning note]* |
| 304 | 2026-11-30 00:25 | `e467149` | AI agent | Deployment command centre A-O; ops:measure capacity check; ai:objective model-run evidence; judge page labels 28 Nov evidence as pre-hardening |
| 305 | 2026-11-30 00:31 | `fba8695` | AI agent | ops:measure records per-role peak RSS (VmHWM); command centre: proof-verify peak, restart drill, low-memory rules |
| 306 | 2026-11-30 00:36 | `49a9b52` | AI agent | *[private planning note]* |
| 307 | 2026-11-30 00:48 | `3e322ce` | AI agent | AI scenarios: model-influenced supplier selection A/B/C with deterministic authorization; openai-compatible and gemini providers |
| 308 | 2026-11-30 00:49 | `009ccf2` | AI agent | AI scenarios evidence: genuine local open-weights model run (Qwen2.5-3B-Instruct Q4_K_M, CPU), deterministic run, AI_EXECUTION.md |
| 309 | 2026-11-30 00:52 | `4afeff0` | AI agent | Genuine Gemini AI scenario runs (gemini-3.5-flash-lite, free tier): 2/2 runs used the model in A/B/C; C refused by deterministic mandate policy |
| 310 | 2026-11-30 00:59 | `51f0627` | AI agent | Evidence manifest: one validated source for the #/judge evidence (E01-E18) |
| 311 | 2026-11-30 01:09 | `ab30f2c` | AI agent | *[private planning note]* |
| 312 | 2026-11-30 01:18 | `51a0b39` | AI agent | Checkpoint: prize-readiness closure gate at ab30f2c (unit 456, integration 139, compose 72/72, flagship --once DONE, evidence:check OK, export PASS); CI root cause (no runner allocated) |
| 313 | 2026-11-30 01:46 | `5278d99` | AI agent | *[private planning note]* |
| 314 | 2026-11-30 02:23 | `c07406f` | AI agent | ops:deploy - resumable, approval-gated OCI deployment controller (runbook A-Q) |
| 315 | 2026-11-30 02:27 | `89cced5` | AI agent | *[private planning note]* |
| 316 | 2026-11-30 17:13 | `3b8741d` | AI agent | AI-driven procurement payment path: objective -> model -> PROCURE, with every deterministic control unchanged |
| 317 | 2026-12-01 05:36 | `68c218c` | AI agent | Controller: upgrade path to the AI-driven payment for a VM whose profiles already exist |
| 318 | 2026-12-01 05:39 | `a9f5a72` | AI agent | *[private planning note]* |
| 319 | 2026-12-01 05:46 | `70fae85` | AI agent | *[private planning note]* |
| 320 | 2026-12-01 05:55 | `b93eabf` | AI agent | Fix: stopping services during an upgrade killed the controller's own tmux server |
| 321 | 2026-12-01 06:02 | `9a6e209` | AI agent | bootstrap: install when node_modules is missing; keep existing state and sync setting on re-run (recovery is one paste) |
| 322 | 2026-12-01 06:02 | `8843075` | AI agent | Non-interactive installs (confirmModulesPurge=false) in bootstrap, wrapper and controller stages |
| 323 | 2026-12-01 06:03 | `967c6ec` | AI agent | *[private planning note]* |
| 324 | 2026-12-01 12:11 | `a92d79d` | AI agent | Fix: hidden Gemini key prompt invisible and echoing under Node 22 (llm-testnet stuck on the VM) |
| 325 | 2026-12-01 12:26 | `af71c25` | AI agent | Fix: Gemini AQ.-prefixed keys rejected by the format check; header fallback; capacity check waits out startup paging |
| 326 | 2026-12-01 12:34 | `007e349` | AI agent | Fix: header fallback applies only to AQ.-prefixed Gemini keys (proxy-injected placeholder stays Bearer) |
| 327 | 2026-12-01 15:15 | `50e5915` | AI agent | Fix: key input robust to bracketed-paste markers split across chunks; re-ask instead of failing; apply key to running idle services |
| 328 | 2026-12-01 15:16 | `43b4340` | AI agent | *[private planning note]* |
| 329 | 2026-12-01 17:30 | `a772f39` | AI agent | Fix: Gemini 400 - send every Gemini key as Authorization: Bearer (compat endpoint ignores x-goog-api-key); record Google's sanitized error; probe diagnoses automatically |
| 330 | 2026-12-01 18:33 | `9caa672` | AI agent | Controller: owner-signature wait that outlived the quote - proven-unpaid replacement flow with its own approval; expired signing requests no longer block |
| 331 | 2026-12-01 18:53 | `dedbe6e` | AI agent | Bootstrap: read-only signer/coordinator/chain reconciliation before replacing a running controller; tests |
| 332 | 2026-12-01 18:55 | `93e7992` | AI agent | *[private planning note]* |
| 333 | 2026-12-01 19:04 | `78c6c14` | AI agent | Reconciliation: chain-time expiry, recorded-history scope, consent-expiry evidence; controller treats CONSENT_INVALID as expiry only with evidence |
| 334 | 2026-12-01 19:06 | `ee3ec64` | AI agent | *[private planning note]* |
| 335 | 2026-12-01 20:10 | `999e1b5` | AI agent | Fix approval-to-settlement lifecycle: signer client retries transient UNAVAILABLE, controller waits for signer consumption |
| 336 | 2026-12-01 20:22 | `99ef51a` | AI agent | Reconcile an issued signature from chain proof; diagnose a silent coordinator; restart dead roles |
| 337 | 2026-12-01 20:58 | `266b3d6` | AI agent | Coordinator: failure handling can no longer crash the process; interrupted flows are recovered from chain evidence |
| 338 | 2026-12-01 20:59 | `378bb5e` | AI agent | Lint and type fixes in the new recovery tests |
| 339 | 2026-12-01 21:35 | `7969219` | AI agent | Replacement approval states the truth: a signature existed and is proven expired unused |
| 340 | 2026-12-01 21:57 | `af2e9c3` | AI agent | Owner approval prompt ends at the quote's expiry; replacement cap 4 |
| 341 | 2026-12-01 22:06 | `444ba99` | AI agent | CI: the tmux scan test no longer assumes bash is the machine's default shell |
| 342 | 2026-12-01 22:10 | `50e4dc0` | AI agent | CI: release validation, restricted OCI offer after a green suite; export-safe fixtures |
| 343 | 2026-12-01 22:11 | `cd817b6` | AI agent | CI: every suite reports in one run; tmux scan test waits for the pane shell |
| 344 | 2026-12-01 22:36 | `1781c95` | AI agent | Review fixes (stale recovery write-back, reconcile verdict, bootstrap order, sanitizer), wording closure, release plans |
| 345 | 2026-12-01 23:36 | `5d7882c` | AI agent | CI: e2e specs follow the current UI copy; job timeout fits the whole suite |
| 346 | 2026-12-02 03:07 | `11f567b` | AI agent | Controller: exact tmux target for the services session; stages self-heal dead services behind a done stage |
| 347 | 2026-12-02 03:36 | `f50e57a` | AI agent | *[private planning note]* |
| 348 | 2026-12-02 03:59 | `ab4596c` | Human | T56: Hash AI evidence as Git stores it so evidence:check passes on CRLF checkouts |
| 349 | 2026-12-02 04:01 | `db69ca0` | Human | T56: Make the sanitized public export stand alone; scanner mirrors the sync sanitizer |
| 350 | 2026-12-02 04:03 | `5693fb0` | Human | T56: Final submission package and claim corrections |
| 351 | 2026-12-02 04:03 | `618a190` | Human | *[private planning note]* |
| 352 | 2026-12-02 04:07 | `3de1fea` | Human | T56: Mainnet readiness record (live chain checks, funding, approval sequence, recovery) |
| 353 | 2026-12-02 04:17 | `e37013d` | Human | T56: Let the recorded-clearance check find flows on archived ledgers |
| 354 | 2026-12-02 04:20 | `5c0606a` | Human | T56: Add pending live S2 and S3 manifest slots; never default the HSP status |
| 355 | 2026-12-02 04:22 | `3b7fc29` | Human | T56: Failure-to-recovery tree and pre-sign timing rule on the generation-4 card |
| 356 | 2026-12-02 04:30 | `bbe385a` | Human | T56: Wait for a dead flow's signed authorization instead of offering its box |
| 357 | 2026-12-02 04:30 | `ee89c9d` | Human | T56: verify:blockscout succeeds only when Blockscout reports is_verified (B2) |
| 358 | 2026-12-02 04:30 | `171e125` | Human | T56: Count a partly failed mainnet funding at its measured spend (B1) |
| 359 | 2026-12-02 04:30 | `07e313d` | Human | T56: Describe S2/S3 approval boxes by what the flow does (D-H1) |
| 360 | 2026-12-02 04:30 | `21610e0` | Human | T56: Answer 503 while the node starts instead of hanging the first probe |
| 361 | 2026-12-02 04:36 | `b4a6614` | Human | T56: Record the standalone export verification and prepared publication steps |
| 362 | 2026-12-02 04:48 | `f098a6f` | Human | T56: Judge-facing evidence catalogue, anonymous verification guide and 2 Dec RPC recheck |
| 363 | 2026-12-02 04:52 | `7ac2934` | Human | T56: Record the repository recheck (27/27, cross-source) and a negative settlement check |
| 364 | 2026-12-02 04:53 | `138d998` | Human | *[private planning note]* |
| 365 | 2026-12-02 05:45 | `60781d1` | Human | T56: Merge standalone public export fix |
| 366 | 2026-12-02 05:45 | `b02322b` | Human | T56: Merge evidence catalogue and CRLF-safe evidence hashing |
| 367 | 2026-12-02 06:44 | `0eab0c9` | AI agent | *[private planning note]* |
| 368 | 2026-12-02 06:49 | `86d1a86` | AI agent | T57: Record the 06:45Z cross-operator chain refresh and the gen-3 HSK transactions |
| 369 | 2026-12-02 07:01 | `c32d793` | AI agent | T57: Record the Linux clean-room validation of the standalone export |
| 370 | 2026-12-02 07:26 | `be3ecaf` | AI agent | T57: Publication plan §12 for agdanish/travelpass-public (decisions applied, nothing published) |
| 371 | 2026-12-02 07:40 | `9afad3c` | AI agent | T57: Generation-4 reliability gate: tested read-only VM diagnostic, failure/fix/installed matrix, budget reconciliation |
| 372 | 2026-12-02 08:03 | `f651288` | AI agent | T57: Reopen an expired HSP MCP session once; keep the vendor's failure reason |
| 373 | 2026-12-02 08:19 | `fd5c5ed` | AI agent | T57: S1 testnet completed and chain-verified (flow 01a235cf); gen-4 root cause and recovery recorded |
