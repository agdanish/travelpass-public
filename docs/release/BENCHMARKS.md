# TravelPass performance and economics benchmarks

Machine-readable source: [BENCHMARKS.json](./BENCHMARKS.json), produced by `pnpm bench` ([scripts/bench.ts](../../scripts/bench.ts), [scripts/lib/bench.ts](../../scripts/lib/bench.ts)). Every number below comes from that single run (2026-11-28T20:30:20Z, 46 s, commit `16cdab8`, clean tree). Nothing is copied from earlier runs. The only exceptions are the gas price and L1 fee used in the cost model, and both are cited.

> **Scope.** Section A covers local simulation: anvil (chain 31337) plus the mock HSP, with accelerated settlement (`payment-safe` after 250 ms), 100 ms polling and auto approvals. It measures prototype overhead only, not live-network latency. Section B covers the only live run, and only its public on-chain facts. No throughput is derived from B.

## Environment

| Item | Value |
|---|---|
| CPU | Intel Xeon @ 2.10 GHz, 4 logical cores |
| RAM / swap | 16,087 MiB / 0 |
| OS / Node / anvil | Linux 6.18 / v22.23.5 / anvil 1.5.1 |
| Load average at start | 5.09 / 2.94 / 1.30. Other agents shared the machine, so absolute latencies are indicative. |

## Method

- **Topologies.**
  - *In-process*: the coordinator, both institutions and the sandbox payer signer run in one Node process, plus anvil.
  - *Isolated*: the coordinator plus separate `HANGANG-KR`, `HARBOUR-HK` and payer-signer processes, plus anvil. This is the topology the owner ran live. The owner device is simulated by the harness, which approves pending signer requests every 100 ms.
- **Flows.** Real `POST /api/v1/payment-intents` calls. In-process runs alternate the payees `kowloon` (0.50 USD, cross-border) and `busan` (0.30 USD). Isolated runs use `kowloon` only, because the separate signer requires two distinct institutions.
- **Per-stage latency.** Taken from flow-event timestamps. In the isolated topology the remote `clear()` replays its sub-step events when it returns, so only the clearance total is meaningful there.
- **Authorization overhead.** Coordinator-side wrappers time each call to an institution, the signer and HSP. This is measurement only and does not change behaviour. Parallel calls are merged into a union so they are not double-counted.
- **Gas.** `gasUsed` from the receipts of every transaction in this run.
- **Resources.** `/proc/<pid>/status` VmHWM (peak RSS) and utime+stime for each child process. For the coordinator, `process.memoryUsage().rss` sampled every 250 ms and `process.cpuUsage()`. The coordinator shares a process with the benchmark harness, so its figures include harness overhead.
- **Structuring window.** The in-process engine-capacity runs clear the 120-second window between batches using the same test-only reset as `test/integration/{security,anchor-recovery,recovery-matrix}.test.ts`. The isolated runs never reset it.

## A. Local simulated results

### Throughput

| Run | Topology | N | Settled | Wall time | Settled/min | Per-flow p50 / p95 (ms) |
|---|---|---|---|---|---|---|
| Sequential | in-process | 8 | 8 | 10.59 s | 45.3 | 1,289 / 1,487 |
| Concurrent | in-process | 4 | 4 | 2.13 s | 112.8 | 1,993 / 2,128 |
| Concurrent | in-process | 10 | 10 | 3.12 s | 192.3 | 2,948 / 3,119 |
| Sequential, one payee | isolated | 3 | 2, then 1 `REFUSED:STRUCTURING` | 3.8 s | n/a | 1,757 / 1,869 (n=2); the refusal took 140 ms |
| Concurrent, one payee | isolated | 3 | **3** (see finding 1) | 2.31 s | n/a | 2,294 / 2,310 |

- Intent acceptance (HTTP 201) was 2.6 ms p50 and 30 ms p95 (n=8).
- At concurrency 10, latency per flow roughly doubles while throughput rises about 4×. The added time is mostly in the clearance and consent stages (table below).
- **Limits that throttle in practice**, all of them intended compliance controls:
  - **Structuring.** The rule permits 2 sub-limit payments per originator→payee pair in 120 seconds.
    - In the demo world the isolated topology has one valid cross-institution payee, so the compliant sequential rate there is 2 payments per 120 s.
    - The in-process capacity figures above exist only because the window was reset.
  - **Mandate daily budget.** The budget is 25 USD, enforced at the coordinator and again inside the signer (25 USDC raw in the sandbox). That is about 50 payments of 0.50 USD per payer per day.
  - The budget did not throttle this run, which spent about 10 USD.

### Per-stage decision latency (ms, p50 / p95)

| Stage | In-process, sequential (n=8) | In-process, concurrency 10 (n=10) | Isolated (n=2) |
|---|---|---|---|
| Discovery and selection | 5 / 26 | 36 / 105 | 3 / 5 |
| Terms (vendor HSP order + registry checks) | 6 / 13 | 42 / 89 | 8 / 17 |
| **Clearance** (Travel Rule exchange + screening + co-signed attest) | 95 / 165 | 557 / 665 | 129 / 250 |
| … Travel Rule exchange / screening / attest | 33 / 10 / 42 | 176 / 86 / 241 | n/a (replayed events) |
| HSP prepare + verify-before-sign | 6 / 15 | 68 / 110 | 5 / 9 |
| **Fee check + institutional exact-payment consent** | 74 / 103 | 422 / 466 | 67 / 77 |
| Pre-sign approval (auto) | 0 / 1 | 1 / 1 | 0 / 1 |
| **Consent re-check + payer signing** | 383 / 404 | 764 / 855 | 759 / 767 |
| Finalize + pre-submit approval + submit | 384 / 407 | 656 / 727 | 395 / 422 |
| Settlement confirmation (mock + own on-chain check) | 310 / 313 | 316 / 418 | 309 / 310 |
| **Settlement anchoring** (countersign + `settle`) | 22 / 32 | 49 / 218 | 36 / 43 |
| Delivery | 5 / 8 | 5 / 16 | 5 / 6 |
| End-to-end | 1,287 / 1,466 | 2,937 / 3,103 | 1,755 / 1,868 |

How to read the larger stages:

- About 300 ms of the 380 ms "payer signing" step and of the "finalize/submit" step is approval and confirmation pacing (poll intervals), not computation.
- In the isolated topology, signing adds the separate signer's full independent re-verification. It also adds simulated owner-device polling (100 ms) and the coordinator's retry loop (250 ms).
- Settlement confirmation is set by the mock's 250 ms progression. Live HSP is polled every 15 s, so real confirmation is dominated by HSP and the chain.

### Institutional authorization overhead

These are mean wall times per settled flow, with parallel calls merged into one interval.

| Topology | Flows | End-to-end | Institution decisions/consents (`clear`, 6× `consentPayment`, `countersignSettlement`) | Anchoring (`settle`) | Payer signer | HSP calls |
|---|---|---|---|---|---|---|
| In-process (sequential and concurrent mixed) | 22 | 2,185 ms | 625 ms (28.6%) | 32 ms (1.5%) | 4 ms (0.2%) | 6 ms (0.3%) |
| Isolated | 2 | 1,812 ms | 293 ms (16.2%) | 27 ms (1.5%) | 377 ms (20.8%) | 6 ms (0.3%) |

- In the isolated topology, individual calls (p50) were: `clear` 128 ms, `consentPayment` 25 ms (12 calls), `countersignSettlement` 9.5 ms and `settle` 26 ms.
- The time not covered by these categories is mostly approval and mock-confirmation pacing plus on-chain verification.
- With the in-process sandbox signer, signing takes 4 ms. That near-zero cost is exactly what the isolated signer trades for coordinator-compromise resistance.

### Payer-signer concurrency and safety (isolated)

- **Setup.** The signer's daily budget was 600,000 raw, enough for one payment of about 0.50 USD. Two flows ran concurrently. For each signing request, 4 duplicate authenticated direct `/sign` requests were also fired concurrently, as a retrying or compromised coordinator might.
- **Result.**
  - One flow reached `DONE`; the other reached `VOIDED:MANDATE_EXCEEDED` because the signer refused with `BUDGET_EXCEEDED`.
  - The 11 direct requests got 4 `signed` responses (all the same signature), 3 `approval-required` and 4 `BUDGET_EXCEEDED`.
  - The signer issued **1** signature, totalling 501,650 raw, which is within the 600,000 budget.
- **Per-payment probe.** A request for 2,000,000 raw (above the 1,100,000 ceiling) was refused with 409 `BUDGET_EXCEEDED`.
- **All assertions held:**
  - the issued sum is within the budget;
  - `spentTodayRaw` is within the budget;
  - signing digests and nonces are unique;
  - each digest has one signature;
  - the per-payment ceiling was enforced;
  - at most one payment settled.
- The signer's verify round trip under this load was 237 ms p50 and 387 ms p95 (n=11).

### Proof bundles (v4, 6,685 bytes, n=20)

| Operation | p50 | p95 | max |
|---|---|---|---|
| Export, in-process (includes the session read from the `HANGANG-KR` process) | 8.7 ms | 19.9 ms | 48.5 ms |
| Export over HTTP `GET /api/proof/bundles/:id` | 10.2 ms | 18.7 ms | 20.2 ms |
| Offline verification (`verifyProofBundle`) | 26.4 ms | 38.3 ms | 38.8 ms |
| On-chain verification (`verifyProofOnchain` against anvil, 29 checks) | 55.7 ms | 68.8 ms | 71.9 ms |

All 20 offline and all 20 on-chain verifications passed.

### Anchor recovery (in-process, n=3)

- **Setup.** `settle()` was made to fail once before reaching the ledger, following the pattern in `test/integration/anchor-recovery.test.ts`. This leaves the payment confirmed and the record `Cleared`.
- **Dry run.** 9.0 ms p50, 10.6 ms max.
- **Execute.** Using the dry run's record id and plan hash, execution took 27.7 ms p50 and 33.8 ms max. Execution covers the receiving institution's countersignature plus one `settle()`.
- All 3 recoveries ended `anchored` with the ledger record `Settled`.

### Gas per on-chain operation (anvil receipts of this run)

| Operation | Payer | Samples | Min | Median | Max | t76 budget record |
|---|---|---|---|---|---|---|
| `attest` (co-signed clearance) | originator institution | 32 | 407,502 | 411,526 | 428,650 | 428,638 |
| `settle` (countersigned anchor) | originator institution | 28 | 172,253 | 172,301 | 172,301 | 172,301 |
| `settle` via anchor recovery | originator institution | 3 | 172,277 | 172,289 | 172,301 | n/a |
| `refuse` (STRUCTURING evidence) | originator institution | 1 | 266,213 | 266,213 | 266,213 | 245,965 (recipient-substitution refusal) |
| `void` (after clearance) | originator institution | 1 | 86,017 | 86,017 | 86,017 | 86,065 |
| Settlement transfer (EIP-3009) | HSP gateway, not TravelPass | 31 | 65,487 | 65,523 | 82,623 | n/a |

- The first `attest` on a fresh ledger costs about 17k more gas, from cold storage slots. The cost model uses the maximum.
- `refuse` gas depends on the reason evidence it carries.

### Memory and CPU

| Run | Coordinator peak RSS | Institutions (KR / HK) peak RSS | Payer signer peak RSS | anvil peak RSS | Sum of peaks | CPU |
|---|---|---|---|---|---|---|
| In-process, 25 flows, 20.5 s | 302 MiB | in process | in process | 41 MiB | 358 MiB | coordinator 11.2 s (55% of one core) |
| Isolated, 3 flows + 20 proof cycles, 8.1 s | 317 MiB (includes residue from the earlier phase in the same process) | 171 / 171 MiB | 170 MiB | 30 MiB | 873 MiB | children 2.3–2.5 s each |
| **Low memory**: `NODE_OPTIONS=--max-old-space-size=384` for every Node process, fresh process, 6.6 s | **164 MiB** | **164 / 164 MiB** | **161 MiB** | **29 MiB** | **682 MiB** | children 2.2–2.5 s each |

- **Low-memory run.**
  - The full isolated topology settled 2 payments, refused the 3rd with `STRUCTURING`, and verified the proof on-chain.
  - The V8 heap limit observed in the coordinator was 432 MiB, for a 384 MiB old-space cap.
  - The sum of process peaks, 682 MiB, fits within the owner's 952 MiB VM before swap, consistent with the live isolated run there.
- Each Node process spends about 150 MiB of its baseline on the runtime plus the tsx transpiler. A precompiled build would likely lower that, but this was not measured.

## Operational cost model (HSK mainnet, chain 177)

**Formula.**

```
per-path cost [HSK] = Σ gasUsed(op) × gasPrice + Σ L1fee(op)
```

**Inputs.**

- `gasUsed` is the maximum observed above.
- `gasPrice` is **500,001,000,000 wei (500.001 gwei)**, the live read-only HSK mainnet `eth_gasPrice` recorded in the private funding research (`hsk-mainnet-budget-2026-11-28-t76.json`) (generated 2026-11-28T06:19:34Z).
- `L1fee` is that file's per-operation read-only L1-fee oracle quote for representative unsigned bytes: `attest` 10,963,674,508,337 wei, `settle` 6,089,498,683,317 wei, `refuse` 3,925,445,516,192 wei, `void` 2,752,407,350,835 wei. The operator fee was 0.

**Results.**

| Path, paid by the originating institution's gas wallet | Gas | L2 execution | L1 data fee | **Total per payment** |
|---|---|---|---|---|
| Settled payment (`attest` + `settle`) | 600,951 | 0.300476 HSK | 0.000017 HSK | **0.300493 HSK** |
| Refused before clearance (`refuse`) | 266,213 | 0.133107 HSK | 0.000004 HSK | **0.133111 HSK** |
| Voided after clearance (`attest` + `void`) | 514,667 | 0.257334 HSK | 0.000014 HSK | **0.257348 HSK** |

**Assumptions and exclusions.**

- **Gas price.** The model assumes the recorded gas price holds; refresh it before use. Cost scales linearly with gas price.
- **L1 fees.** These are representative oracle quotes, not signed-transaction fees.
- **Settlement transfer.** The token transfer on the settlement chain is paid by the HSP gateway and excluded.
- **Other costs.**
  - Excluded: deployment and one-time registration (itemized in the t76 file), exchange or withdrawal fees, the HSP's own fees, and off-chain infrastructure.
  - Regulator disclosure and proof verification are read-only and cost no gas.
- **Fiat.** Not computed. `cost_fiat = total_HSK × P`, where P is a fiat price per HSK that the reader supplies and sources. The t76 file contains an owner planning assumption (`hskInrAssumption: "7.43"`). It is labelled an assumption, not a market quote, and is not used here.

## B. The single live testnet rehearsal (28 Nov 2026), public on-chain facts only

The owner ran the isolated topology on OCI with HSP QA (`docs/handover/FINAL_OWNER_EXECUTION.md`).

- The HSK testnet (chain 133) ledger record was **created 2026-11-28T12:45:20Z** (`attest`) and **closed 12:49:16Z** (`settle`). That is 3 min 56 s, and the interval **includes human approval waits**: two terminal approvals at the coordinator and the owner device at the signer. It also includes live HSP polling.
- The Sepolia settlement transaction is `0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563`, for **500,051 raw** (0.500051 USDC).
- This is one human-paced payment. It is not a latency or throughput measurement, and no throughput is derived from it.

## Findings

1. **Structuring control fails under concurrency (TOCTOU).** In the isolated topology, 3 concurrent 0.50 USD intents to the same payee **all settled**. The same 3 sent sequentially give 2 settled and a 3rd refused with `STRUCTURING`. This reproduced in all 3 runs (quick, full and final).
   - **Cause.** `ComplianceNode.clear()` (`services/node/src/institution.ts`) reads `store.velocity(...)` before screening, but calls `addVelocity(...)` only after the beneficiary's co-signature and the `attest` receipt. Many awaits sit between the read and the write, and nothing serializes `clear()` per originator→payee pair, so concurrent clearances all see the same history.
   - **Containment.** The daily budget, enforced at the coordinator and independently in the signer, still caps the total. The finding was not fixed here because that would change protocol semantics.
   - **Possible remedy.** Reserve a velocity entry atomically before screening, then release it on refusal.
2. **In the isolated topology the signer refuses intra-institution payees** (`busan`, which belongs to `HANGANG-KR`). Its "two distinct institutions" check is by design, but it means the in-process demo world has a payee the isolated topology cannot pay.
3. In the isolated topology, the Travel Rule, screening and attest sub-stage timestamps collapse to the time the remote `clear()` returns, so sub-stage latency is only observable in-process.

## Reproduce

```bash
export PATH=$HOME/.local/bin:$PATH   # forge/anvil
pnpm install --frozen-lockfile
pnpm bench                            # full run (~1 min), writes docs/release/BENCHMARKS.json
pnpm bench --quick --out /tmp/b.json  # reduced run (~25 s), no low-memory child
pnpm bench --sequential 20 --concurrency 4,10,20 --no-low-memory
pnpm exec vitest run --project integration test/integration/bench.test.ts   # reduced configuration as a test
```

Only free ports are used. No live HSP or public RPC is contacted, and no real key is involved.


## Follow-up

**Concurrency structuring bug, fixed 28 Nov in `1362a15`.** The benchmark found that concurrent payments bypassed the STRUCTURING rule. Clearance is now serialized per payer–payee pair, and `test/integration/structuring-concurrency.test.ts` covers it. The throughput figures above used the test-only structuring-window reset, so they are unaffected.
