# Verify TravelPass anonymously

Everything here works with no account, no API key, no wallet and no contact with the team. Nothing signs, pays or writes to any chain. Expected outputs are the ones recorded on 2 Dec 2026 ([evidence catalogue](./EVIDENCE_CATALOGUE.md), section 2).

**What these steps can and cannot show.** They show that the recorded payments and ledger records exist on public chains with the stated amounts, parties and signatures, and that the verifier behaves as described on the published sandbox bundle. They cannot show the HSP gateway's `payment-safe` status or the owner-held proof-bundle results of 28 Nov and 26 Nov (30/30 and 21/21). The 2 Dec runs of the current release on HSK mainnet and testnet are recorded, and their proof bundles are published in [`docs/proof/live-2026-12-02/`](../proof/live-2026-12-02/README.md) (step 10).

## Level 0: a browser only (2 minutes)

Open each link and compare with the catalogue:

| What | Link | Expect |
|---|---|---|
| 28 Nov payment (Sepolia) | [0xbfa1…d563](https://sepolia.etherscan.io/tx/0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563) | Success; USDC transfer of 0.500051 from `0xBdBA…5ff5` to `0x0653…BEC7` |
| 28 Nov clearance (HSK testnet) | [0xb08e…925b](https://testnet-explorer.hskchain.net/tx/0xb08e3ceff59bd1fbb3b13b4c3a3319dcf11cd2168260d8153bc9ce0c2257925b) | Success; call to ledger `0xD37f…A069`, 12:45:20 UTC (before the payment) |
| 28 Nov countersigned settlement (HSK testnet) | [0xe03d…6fde](https://testnet-explorer.hskchain.net/tx/0xe03dbe752e53fb2371364f0742372674e38e3248ffd5c016cc4bb495948f6fde) | Success; `SettlementCountersigned` and `Settled` events |
| 26 Nov S1 payment (Sepolia) | [0x946f…7f5c](https://sepolia.etherscan.io/tx/0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c) | Success; USDC transfer of 0.500051 |
| Current contracts | [registry](https://testnet-explorer.hskchain.net/address/0xf74Ba092b608146F26a49d501a9dd9ED2Ce91Df5), [ledger](https://testnet-explorer.hskchain.net/address/0xD37f5c7148B20002E51Dc9b251264073E4AcA069) | Contracts created by the transactions in `deployments/133.json` |
| HSK mainnet contracts | [registry](https://hsk.blockscout.com/address/0xa4fcc817EAaD6A5b3Fad72eE10e92b7e41c138c9), [ledger](https://hsk.blockscout.com/address/0x5442BB241037057Ea47B2D5f1512413857C1e53d) | Contracts created by the transactions in `deployments/177.json`; the registry is source-verified, the ledger is not |
| 2 Dec mainnet S1 payment (Sepolia) | [0xf659…f829](https://sepolia.etherscan.io/tx/0xf659bbb20b199f7a53882f15a9b24d43b0e1fe5ffb3635a79c961ef69517f829) | Success; USDC transfer of 0.500101 from `0xBdBA…5ff5` |
| 2 Dec mainnet clearance and countersigned settlement (HSK mainnet) | [0xc853…9a16](https://hsk.blockscout.com/tx/0xc853d60c1587ed72e0f0dbdd0324b4ff0f4de20b298f343378fe404c9ce99a16), [0x07cc…58ac](https://hsk.blockscout.com/tx/0x07cca599bb3b6d3cb69bc9d147cbd47d2ecc18162ce9b555e55dca55e69658ac) | Success; calls to ledger `0x5442…e53d` |
| 2 Dec mainnet S2 refusal (HSK mainnet) | [0x7aa4…23d7](https://hsk.blockscout.com/tx/0x7aa4ec4c3fc5cbaf375aa477dac697a80680e75fbfd6a7427471048f211d23d7) | Success; refusal `DENYLIST_BENEFICIARY`, no payment |

If the public site is published, its `#/judge` page shows the same links, the evidence register rendered from the manifest, and an in-browser tamper demo on the synthetic bundle. It needs no backend.

## Level 1: read-only checks from a clone (15 minutes)

Requirements: Git, Node 22.12 or newer (24 recommended), pnpm 10.28 (`corepack enable`). No `.env` file is needed.

```sh
git clone <public repository URL> travelpass && cd travelpass
pnpm install --frozen-lockfile
```

1. **The evidence manifest is internally consistent** (offline; contracts against `deployments/`, artifact digests, classes, no secrets):

   ```sh
   pnpm evidence:check
   ```

   Expect `OK`; on 2 Dec, after the live runs were ingested, it reported `18 items, 45 entries (verified 38, partial 6, pending 1)`.

2. **The 28 Nov settlement**, re-read from independent public RPC operators and bound to the exact payer, payee, token, amount and authorization nonce:

   ```sh
   pnpm settlement:check --tx 0xbfa1b4f3f8ce416f26b51dc2b098d84808ec06571868a86288be3b002bd4d563 --token 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 --payer 0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5 --pay-to 0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7 --value 500051 --nonce 0x656ce7757a0c9b8d52b10fd02c148745440bfaa010edbc28b1102c90dbaccd0e
   ```

   Expect `"ok": true`, `"evidence": "verified"`, `"receiptBinding": "cross-source-receipts-root"`. Change `--value` to `500050` and it fails.

3. **The 26 Nov S1 settlement**, the same way:

   ```sh
   pnpm settlement:check --tx 0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c --token 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 --payer 0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5 --pay-to 0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7 --value 500051 --nonce 0xf20560a5ac72723ab99921103166d2b22fdc6ed17970b3794550cfa506027a92
   ```

4. **Both institutions signed each clearance.** The script reads the `attest` calldata on HSK testnet, recovers both signatures and compares them with the institutions registered at that block:

   ```sh
   pnpm exec tsx scripts/verify-recorded-clearance.ts --flow-id 01a22230-1a7e-7dcb-a8ed-cce08170ed71
   pnpm exec tsx scripts/verify-recorded-clearance.ts --flow-id 01a2187d-e578-79eb-9494-c81139efbca9
   ```

   Expect all five `checks` true. The second output matches `docs/release/S1_HSK_CLEARANCE_CHECK.json`. It takes a minute or two (the log search is split into 5,000-block spans).

5. **The HSK ledger records** (current deployment):

   ```sh
   pnpm ledger:check --network hsk-testnet
   ```

   Expect record 1 `Settled 0.500051 USDC` (28 Nov) and records 2–5 `Voided` (the 1–2 Dec attempts that expired before any payment), followed by the later 2 Dec records: two `Settled` (S1 and the AI-driven payment) and one `Refused DENYLIST_BENEFICIARY` (S2).

   For HSK mainnet, run `pnpm ledger:check --network hsk-mainnet`. Expect `Settled 1 · Refused 1` ([recorded output](../proof/live-2026-12-02/ledger-check-mainnet.txt)).

6. **All 27 first-version and S1 Sepolia receipts** (25–26 Nov; amounts, parties, `AuthorizationUsed`):

   ```sh
   pnpm exec tsx scripts/recheck-live-evidence.ts --out recheck.json
   ```

   Expect `{"total":27,"ok":27,"failed":[]}`. Each receipt is bound to another operator's block header and receipts root, so this is slow: about 45 minutes on 2 Dec. Run it last, or skip it and spot-check a few links from `docs/PROOF.md` instead.

## Level 2: the verifier and the sandbox (30 minutes, adds Foundry)

7. **Offline proof verification of the published synthetic bundle.** Offline checks are consistency only, so the result is `partial` and the command exits 2 unless you accept that:

   ```sh
   pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json --accept-partial
   ```

   Expect `"ok": true`, `"assurance": "partial"`, 10 of 10 checks passed. In the browser (`pnpm web:dev`, then `#/verify`), load the same file, change the recipient or the amount, and verification fails.

8. **Run the isolated topology yourself** on a local chain with a simulated payment rail (needs [Foundry](https://book.getfoundry.sh/) for `anvil`):

   ```sh
   pnpm demo:isolated --once --proof-out "$PWD/my-sandbox.json"
   pnpm proof:verify --file "$PWD/my-sandbox.json" --accept-partial
   ```

   The final JSON line shows `"state":"DONE"` and `spendingAudit.ok: true`. Everything here is simulated: fictional institutions, a local chain and a mock HSP rail.

9. **Tests:** `pnpm test` (unit) and `pnpm test:int` (integration, needs `anvil`).

10. **The published 2 Dec live bundles, with full assurance** (reads HSK and Sepolia through public RPCs; trusts only `deployments/<chain>.json`):

    ```sh
    LEDGER_NETWORK=hsk-mainnet pnpm proof:verify \
      --file docs/proof/live-2026-12-02/mainnet-s1-ai-bundle.json \
      --principal-signer 0x4bFf6A10E51d47F90138D3427E9a438e9b550D41 \
      --owner-approver 0xe8EB3d5f48A31eEbC5421e6EebedB1dcb3263521
    ```

    Expect v4, `assurance: full`, 31/31. For the testnet bundles, use `LEDGER_NETWORK=hsk-testnet` ([live evidence README](../proof/live-2026-12-02/README.md#verify-it-yourself)).

## Troubleshooting

- **A pinned fallback RPC is unreachable** (some networks block one provider): `settlement:check` reports it under `unreachableAtStart` and still verifies with the other two operators, but every lookup then waits for the bounded retries, so a failing check (step 2 with a wrong value) can take several minutes. To choose your own Sepolia operators, add `--fallback-rpc-urls https://ethereum-sepolia.gateway.tatum.io,https://1rpc.io/sepolia` (comma-separated, each from a different company). Two URLs of the same provider never corroborate each other.
- **Your own node:** `--rpc <your node> --trusted-own-node` accepts receipts from your node alone and labels the result `trusted-own-node`.
- **TLS errors behind a corporate proxy** (`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`): prefix the command with `NODE_OPTIONS=--use-system-ca` so Node uses the operating system's certificate store.
- **`block range too large` from `https://testnet.hsk.xyz`:** the public HSK RPC limits log queries. The scripts above already split them; for your own queries keep ranges at or below 5,000 blocks.

## What remains unverifiable today

| Item | Why | What would change it |
|---|---|---|
| 30/30 v4 proof (28 Nov) and 21/21 v2 proof (26 Nov) | the bundles are owner-held (the 2 Dec bundles are published; step 10) | owner review, then publication; then `pnpm proof:verify --file <bundle> --network hsk-testnet --principal-signer <address> --owner-approver <address>` |
| HSP `payment-safe` status | reported by the HSP QA gateway, not on chain | nothing on chain; the explorer shows the transfer, not the gateway status |
| A live receiving-institution veto | not executed live; shown by tests only (live S2 is the paying side's deny-list refusal) | a live run of that scenario |
| ComplianceLedger source on HSK mainnet | Blockscout returned HTTP 413 for the 191 KB upload | a successful source verification |
