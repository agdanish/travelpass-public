/** Optional operator-selected anchors prevent confusing a prior proof with the requested payment. */
export function assertProofExpectations(
  bundle: { v: number; mode: string; preparation: { tokenTotalRaw: string }; settlement: { txHash: string } },
  expected: { txHash?: string; rawAmount?: string; live?: boolean },
) {
  if (expected.live && (![2, 3, 4, 5].includes(bundle.v) || bundle.mode !== "HSP QA"))
    throw new Error("expected a live HSP QA v2-v5 bundle");
  if (
    expected.txHash !== undefined &&
    (!/^0x[0-9a-f]{64}$/i.test(expected.txHash) ||
      expected.txHash.toLowerCase() !== bundle.settlement.txHash.toLowerCase())
  )
    throw new Error("settlement transaction does not match the operator's expected hash");
  if (
    expected.rawAmount !== undefined &&
    (!/^(0|[1-9][0-9]*)$/.test(expected.rawAmount) || expected.rawAmount !== bundle.preparation.tokenTotalRaw)
  )
    throw new Error("authorized raw debit does not match the operator's expectation");
}
