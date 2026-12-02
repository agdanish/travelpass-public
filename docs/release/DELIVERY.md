# Fictional artifact delivery (local prototype)

The S1 vendor advertises the selected fictional SKU and a canonical JSON keccak256 content commitment with its order before payment. After successful settlement and ledger anchoring it sends the sample dataset over A2A, including the SKU, payment request ID and buyer flow ID. The buyer compares those values and recomputes the hash against its previously retained order commitment before marking the delivery complete; its event contains an integrity receipt and `disputeStatus: not-assessed`. Missing or mismatched content fails delivery even if payment already succeeded. Payment success and delivery are separate facts; they are not atomic.

The commitment is vendor-provided, not an independently authenticated specification, and is not part of the institutional payment-signature payload. The receipt is a local buyer-side observation, not a signed receipt or on-chain proof. This sample is fictional and does not establish real vendor service, dispute resolution or production delivery. Existing historical live payments do not demonstrate this new code.

Reproduce locally: `pnpm test:int -t S1`; the S1 test exercises a mock HSP, local chain and actual A2A artifact transfer. `pnpm exec vitest run --project unit services/node/test/delivery.test.ts` checks modified content, substituted request and commitment replacement. Other integration cases are skipped by the name filter, not reported as passed.

## Standalone verification

Save the received delivery object to `artifact.json` and, separately, retain the order commitment captured before payment as `order-commitment.json`. The second file must contain `sku`, `payerFlowId`, `paymentRequestId` and `contentHash`; the flow's stored `data.order.deliveryContentHash` supplies the last value. Do not derive this trusted comparison value from the received artifact. Run:

```sh
pnpm exec tsx scripts/verify-delivery.ts artifact.json order-commitment.json
```

Exit 0 means the content and identifiers match that supplied commitment; exit 1 means verification or parsing failed, and exit 2 means incorrect arguments. This standalone process does not establish that the order commitment came from an authentic vendor, that it existed before payment, or that settlement occurred. Keep the order commitment separately from the artifact to detect replacement of both together; the buyer's local event is not independently signed evidence.


## Dispute state (27 Nov 2026)

If a payment settles but delivery is missing or fails the buyer's integrity check, the flow ends `FAILED` with an explicit `dispute` record. The record is `status: open`, with reason `NOT_DELIVERED` or `DELIVERY_INTEGRITY`, the record ID, the payment tx hash, the expected and received content hashes, and `resolution: none-automatic`. The payment-intent API reports `lifecycle.payment`, `lifecycle.delivery` and `lifecycle.dispute` separately. There is no automatic refund, reversal or escrow; resolution is off-chain between the parties. Test: `scenarios.test.ts`, "a settled payment with a non-conforming delivery opens an explicit dispute". Local only.
