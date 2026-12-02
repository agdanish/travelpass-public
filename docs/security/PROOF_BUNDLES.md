# Portable proof, with explicit trust boundaries

The Verify page (`#/verify`) checks a selected JSON bundle locally in the browser. It verifies the principal signature, both clearance signatures, institutional consent to the same exact transaction, identity/transaction references and canonical integrity. No file is uploaded. A successful offline check means **cryptographic consistency**, not verified institutional identity, legal compliance or independently observed settlement.

Download the [simulated example](../../apps/web/public/proof-bundles/sandbox.json). Its accompanying [verification result](../../apps/web/public/proof-bundles/sandbox.json.verification.json) was generated against the actual ephemeral anvil chain before shutdown. Those addresses and transactions are real within that local simulated execution; they are not HSP QA or public-chain deployment evidence. The ephemeral chain is no longer available. Reproduce it:

```sh
pnpm demo:isolated --once --proof-out /absolute/path/sandbox.json
pnpm proof:verify --file /absolute/path/sandbox.json --accept-partial   # offline: consistency only (partial)
```

For a newly completed v2 payment, the node exposes `/api/proof/bundles/<flowId>`. It refuses incomplete, uncertain or legacy flows instead of manufacturing consent evidence. The export omits identity plaintext, encrypted identity envelopes, regulator/private keys, opaque HSP payloads/JWTs and reusable wallet payment signatures. Opaque objects are committed by their exact JSON hashes; the original objects still pass to HSP unchanged. Do not interpret those hashes as an independent reconstruction of opaque HSP contents.

The RPC verifier takes independently selected deployment addresses from `deployments/<chain>.json`, a principal signer from the institution's approved customer directory, and explicit RPCs. It never follows URLs supplied by an uploaded bundle. For HSK testnet with Ethereum Sepolia settlement:

```sh
pnpm proof:verify --file payment.json --network hsk-testnet --ledger-rpc-url <trusted-HSK-testnet-RPC> --settlement-rpc-url <trusted-Sepolia-RPC> --principal-signer <approved-public-address>
```

It checks the actual RPC chain IDs, historical registered signers/agent status/principal reference, observed authorization window, the ledger's attestation digest and settlement link, token authorization use and exact Transfer/AuthorizationUsed receipt logs. A mismatching trust anchor, signer, amount, recipient or settlement transaction fails. An unavailable RPC fails verification; it does not silently degrade to a green result. Historical state requires an RPC that can serve the observation block.

Limitations: the recorded observation block is not proof of exact off-chain execution time. Principal signer enrollment is institutional configuration, not a customer directory enforced by the existing registry contract. Offline checks cannot establish that the supplied institutions are genuine. The regulator separately verifies the private envelope/screening commitments; a sanitized public bundle cannot validate withheld plaintext. Gateway `payment-safe` is accepted workflow completion under the guide, not blockchain finality. No atomic bridge enforces the HSK decision on the separate settlement chain.

## Assurance levels and owner approval (F5)

Every result carries `assurance`:
- `failed` means a check failed.
- `partial` means every listed check passed, but some trust input was not independently anchored. Offline checks, including the Verify page, are always partial at best.
- `full` means every listed check passed against the verifier's own anchors. The listed limitations still apply.

`pnpm proof:verify` exits with 0 for full, 2 for partial and 1 for failed. Add `--accept-partial` to exit 0 on a consistency-only check, as in `pnpm proof:verify --file apps/web/public/proof-bundles/sandbox.json --accept-partial`.

The owner's pre-sign approval requirement is part of the signed mandate. In the isolated topology the principal signs the mandate with `ownerApprover`. Both institutions' clearance and consent signatures and the ledger attestation commit to that field through `authorityHash`. The check `owner-approval-commitment` then requires an approval signed by exactly that address, whatever the bundle version. Deleting the approval and recomputing the integrity hash fails this check. So do substituting the approver, relabelling the bundle as an older version, or removing the commitment, which also breaks the principal signature.

The result's `ownerApproval` field says where the requirement comes from:
- With a commitment, the approver is anchored through the principal, which the verifier matches against `--principal-signer`. Online verification can then be full without further flags. A conflicting `--owner-approver` or `--no-owner-approval` fails.
- Without a commitment, which covers historical bundles and the single-process sandbox or live runs, nothing signed says whether an approval was required. The result stays partial, with limitation `owner-approval-requirement`, until the verifier supplies its own anchor. That anchor is `--owner-approver <published-address>`, which requires an approval signed by that address, or `--no-owner-approval`, which fails if an approval is present. An address carried in the bundle never establishes trust in an approver.

No new bundle version was introduced. v2-v5 bundles keep their original checks and limitations.

## Uncertain submission recovery

`GET /api/flows/<flowId>/reconcile?fromBlock=<known-start-block>` requires the approver credential outside the sandbox. It checks the persisted payer, token, recipient, raw amount and nonce against settlement-chain evidence. It never signs, resubmits, creates an order, changes the ledger or releases reserved capacity. An observed payment tells the owner to reconcile ledger/delivery rather than pay again. An unresolved result retains the conservative reservation. Without a transaction hash or explicit start block the search covers the latest 2,000 blocks. This is recovery visibility, not automatic restoration of a failed flow to DONE.

Tests: [proof-bundle integration](../../test/integration/proof-bundle.test.ts), [browser verifier](../../e2e/proof-bundle.spec.ts), [uncertain-response regression](../../test/integration/security.test.ts).
