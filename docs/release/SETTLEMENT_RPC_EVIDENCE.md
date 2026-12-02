# Settlement receipt evidence across RPCs (T74)

## Observed failure

The genuine historical HSP QA payment (Sepolia tx `0x946fd228…7f5c`, block 12,217,391) passed the original verifier. With the current verifier on the owner's VM, it failed only the `settlement-receipt` check, reported as "transaction lacks expected logs". The direct diagnostic showed `authorizationUsed: true` but no receipt.

## Root cause (measured 28 Nov 2026 against public endpoints, read-only)

| Probe of `https://ethereum-sepolia-rpc.publicnode.com` | Result |
|---|---|
| 40 identical `eth_getTransactionReceipt` requests for the S1 tx | **35 returned `null`, 5 returned the receipt.** All went through the same region and datacenter headers, so the endpoint load-balances across backends. |
| `eth_getTransactionByHash`, 15 requests | 15/15 found. The transaction index is intact everywhere. |
| `eth_getBlockReceipts` / `eth_getLogs` for block `0xba6c2f`, 15 requests | 13/15 missing. `eth_getLogs` failed with **error 4444, "pruned history unavailable"**. |
| `eth_getLogs` at increasing block age | Served at ≤ 8,250 blocks old; pruned at ≥ 8,500 blocks. |
| Receipts of blocks 20 to 8,000 old | Never `null` |

Most backends keep about 8,192 blocks (≈ 27 hours) of receipts and logs. For older blocks they return a `null` receipt, which looks the same as "not mined". The S1 block crossed that boundary shortly before the owner's run. That is why the original verifier passed earlier, and why a Foundry request that happened to reach an archive backend succeeded. `verifySettlement` swallowed the `null` (`.catch(() => null)`) and reported it as bad logs.

## Correction

[receipt-evidence.ts](../../packages/chain/src/receipt-evidence.ts) and [verify.ts](../../packages/hsp/src/verify.ts):

- **Sources.** The operator configures the RPCs: a primary, then same-chain fallbacks. They come from flags, the environment or pinned defaults, never from a proof bundle. Every source's chain ID is checked on each retrieval, and a wrong-chain source is never used.
- **Bounded retries.** Each round tries every source; up to 4 rounds, with backoff of 0.5, 1 and 2 seconds. A local anvil gets one attempt.
- **Binding.** A receipt is bound to a block header when both of these hold:
  1. its block hash equals the header served by a source of **another operator** (see the independence rule below);
  2. the block's receipts trie, recomputed from served block receipts (from any configured source), equals that header's `receiptsRoot`.

  The recomputation is checked against real Sepolia blocks with transaction types 0–4, including the S1 block (111 receipts).
  - If no source serves block receipts, the receipt is accepted only when a source of another operator returns an identical receipt (`cross-source-agreement`).
  - Anything conflicting fails closed as `inconsistent`: a forged log, a forged receipt set, a foreign block hash, a receipt for another transaction, or two operators disagreeing.
- **Explicit outcomes.** `verified`, `authorization-unused`, `transaction-not-found`, `receipt-unavailable` (the transaction is known but no RPC served its receipt), `transaction-unknown`, `rpc-unavailable`, `inconsistent`, `insufficient-corroboration`, `unverifiable` (`any` policy only), `transaction-failed`, `logs-invalid`, `ambiguous-payer-events`.

## Corroboration policy (security finding F4, 29 Nov)

Before this change a fallback-only receipt that was self-consistent with the same fallback's header was accepted (`single-source-receipts-root` / `single-source`), and a primary-served receipt was trusted alone. A malicious fallback plus a failed or rate-limited primary could therefore get a fabricated settlement countersigned. `retrieveReceiptEvidence` and `verifySettlement` now take a `corroboration` policy:

| Policy | Default on | Accepted bindings | When assurance is not reached |
|---|---|---|---|
| `cross-source` | every chain except 31337 (Sepolia, HSK, …) | `cross-source-receipts-root`, `cross-source-agreement`, `trusted-own-node` (only if the operator declared it) | `insufficient-corroboration` |
| `any` | local anvil (31337) only: the local node is the trust anchor | additionally `primary`, `single-source-receipts-root`, `single-source` | `unverifiable` |

- **Applies to every security-critical path** without per-caller opt-in, because the default is derived from the settlement chain: the beneficiary's verification before countersigning (`institution.ts`), coordinator settle and anchor (`flow.ts`), reconciliation and anchor recovery (`reconciliation.ts`), the portable proof verifier and `pnpm proof:verify` (`proof-verifier.ts`). A primary-served receipt is corroborated too: on public Sepolia the S1 receipt served by the primary is bound to another operator's header and receipts root.
- **Fail closed early.** If the configured, chain-verified sources span fewer than two operator groups (and no own node is declared), the result is `insufficient-corroboration` before any receipt is trusted, with a detail naming the fix.
- **Bounded.** Corroboration probes (header, block receipts, receipt) of each independent operator use the same bounded rounds and backoff as retrieval (up to 4 rounds, 0.5/1/2 s). A source that is on the wrong chain, or whose chain identity could not be read, never corroborates.
- **Operator override, clearly labelled.** `SETTLEMENT_RPC_TRUSTED_OWN_NODE=yes` (or `--trusted-own-node` on `pnpm proof:verify` / `pnpm settlement:check`) declares the **primary** to be a node the operator runs. Its receipts are then accepted alone with binding `trusted-own-node`, a warning is printed at start-up, and fallbacks still need corroboration from another operator. Never set it for a public provider.
- `pnpm settlement:check --corroboration any` is a diagnostic downgrade only; no service path sets `any` off anvil.

### Provider independence rule

Implemented by `rpcOperatorGroup(url)` in [chains.ts](../../packages/config/src/chains.ts); every source from `settlementClientSet` carries its group.

1. The group comes from the URL's **hostname** only. Path, port, query string and API key never make two URLs independent.
2. Loopback, private-network (10/8, 172.16/12, 192.168/16, fc00::/7) and `localhost` hosts are one group, `local`.
3. A public IP literal is its own group (`ip:<address>`).
4. Otherwise the registrable domain: the last two labels, or the last three under a two-letter ccTLD second level such as `co.uk`. `a.example.com` and `b.example.com` are one operator.
5. Known same-company domains are merged (`RPC_OPERATOR_ALIASES`), for example `publicnode.com` = `allnodes.com`, `infura.io` = `metamask.io`, `alchemy.com` = `alchemyapi.io`, `quiknode.pro` = `quicknode.com`.
6. Two sources corroborate each other only if their groups differ. A source with no group is in the single group `unknown`.

The Sepolia defaults are three distinct operators: `ethereum-sepolia-rpc.publicnode.com` (allnodes), `sepolia.gateway.tenderly.co` (tenderly) and `ethereum-sepolia.gateway.tatum.io` (tatum). A custom domain that fronts a provider cannot be recognised and counts as its own operator, so the operator must not configure two front-ends of one provider.
- **Unchanged.** The exact payer, payee, token, raw amount, authorization nonce and transaction-hash checks, and the rejection of ambiguous same-payer events, all stay as they were.
- **State and log reads.** These go through a viem fallback transport across the same RPCs, so error 4444 or a rate limit moves to the next RPC. This covers the spending audit, the nonce search and `authorizationState`.

**Defaults.** Sepolia adds `https://sepolia.gateway.tenderly.co` and `https://ethereum-sepolia.gateway.tatum.io` as fallbacks: 6/6 consistent receipts and block receipts on 28 Nov. Override them with `SETTLEMENT_RPC_FALLBACK_URLS` (comma-separated) or disable them with `none`.

**Paths that now use the evidence retriever:**

- coordinator settlement verification
- the receiving institution's verification before countersigning
- payer-signer spending audit (log reads)
- reconciliation and anchor recovery
- the portable proof verifier and `pnpm proof:verify`
- the live re-check script and `hsp:smoke`

**Diagnostic.** `pnpm settlement:check --tx … --token … --payer … --pay-to … --value … --nonce …` is read-only. It prints the policy, each RPC's operator group, the evidence class, the RPC that served the receipt, and the binding.

## Evidence

The T74 evidence below (28 Nov) predates the F4 corroboration policy; `single-source` acceptance is now limited to the `any` policy (local anvil or an explicit diagnostic). The F4 evidence follows it.

- [receipt-evidence.test.ts](../../packages/chain/test/receipt-evidence.test.ts), 9 tests on a recorded public block fixture. They cover:
  - the receipts root recomputation and tamper detection;
  - a null then a receipt, with backoff;
  - a primary timeout with a fallback bound across sources;
  - single-source acceptance;
  - all-null outcomes, known and unknown;
  - timeouts and rate limits giving `rpc-unavailable` after bounded attempts;
  - a wrong-chain fallback never used;
  - forged logs, a forged receipt set, a foreign header and another transaction, all `inconsistent`;
  - agreement versus `unverifiable` without block receipts.
- [settlement-evidence.test.ts](../../packages/hsp/test/settlement-evidence.test.ts), 8 tests on the real S1 receipt. They cover:
  - verified, and verified through a pruned primary plus an archive fallback;
  - `receipt-unavailable`;
  - reverted, and wrong payer, payee, amount, nonce or token;
  - a missing Transfer or AuthorizationUsed log;
  - duplicate same-payer events;
  - unrelated lookalike logs ignored;
  - authorization-unused precedence.
- **Live, read-only, on public Sepolia:**
  - `settlement:check` on the S1 parameters gives `verified`.
  - With fallbacks disabled, one run of three classified the pruned primary as `receipt-unavailable` instead of bad logs.
  - With an unreachable primary, the receipt verified from `fallback-1` with binding `cross-source-receipts-root`.
  - Wrong amount, wrong payee and wrong nonce gave `logs-invalid` / `authorization-unused`, and an unknown tx gave `transaction-unknown`.

### F4 corroboration evidence (29 Nov)

- [receipt-evidence.test.ts](../../packages/chain/test/receipt-evidence.test.ts), 16 tests. Added: a failed primary plus a lone fallback gives `insufficient-corroboration` (bounded); a wrong-chain or chain-unidentified provider never corroborates; same-operator URLs, and unlabelled sources, do not count; corroborator transport failures retried, then a genuine header recovers; a forged primary receipt is `inconsistent`; two operators disagreeing is `inconsistent`; trusted own node accepted alone and labelled; anvil default single-source; the `any` labels preserved; operator grouping of URLs, and the three distinct Sepolia default operators.
- [settlement-evidence.test.ts](../../packages/hsp/test/settlement-evidence.test.ts), 11 tests on the real S1 receipt. The S1 receipt verifies under the default policy with `cross-source-receipts-root`; a lone fallback, a single public RPC and same-operator URLs are `insufficient-corroboration`; a forged primary receipt is `inconsistent`; an own node is `trusted-own-node`.
- [anchor-recovery.test.ts](../../test/integration/anchor-recovery.test.ts) and [proof-bundle.test.ts](../../test/integration/proof-bundle.test.ts) on local anvil with the `cross-source` policy forced: two RPCs of one operator are `insufficient-corroboration`; with an independent operator, recovery and proof verification pass with `cross-source-receipts-root`, and no second payment is made.
- **Live, read-only, on public Sepolia, default policy (`cross-source`):**
  - S1 v4 (`0xbfa1…d563`) and historical S1 v2 (`0x946f…7f5c`): `verified`, receipt from `primary`, binding `cross-source-receipts-root`.
  - Unreachable primary: S1 v4 `verified` from `fallback-1` with `cross-source-receipts-root`.
  - Fallbacks disabled (`none`), or the only fallback another `publicnode.com` URL: `insufficient-corroboration`.

**Limits.** Public RPC providers are trust assumptions chosen by the operator. Under `cross-source`, accepting a fabricated settlement requires two independent operators to collude or be compromised together: one serving the receipt or receipt set, the other the matching header. Operator grouping is by hostname, so it cannot detect two operators sharing one backend. A verifier who needs stronger assurance should run their own node and declare it with `SETTLEMENT_RPC_TRUSTED_OWN_NODE=yes`.
