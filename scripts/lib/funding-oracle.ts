export type AdditionalFeeLine = {
  role: string;
  operation: string;
  additionalFees?: { l1FeeWei: string | null; operatorFeeWei: string | null };
};

/** No partial per-role sum may be treated as a complete mainnet fee quote. */
export function summarizeAdditionalFees(lines: AdditionalFeeLine[]) {
  const complete =
    lines.length > 0 &&
    lines.every((line) => {
      const fees = line.additionalFees;
      return (
        fees?.l1FeeWei != null &&
        /^\d+$/.test(fees.l1FeeWei) &&
        fees.operatorFeeWei != null &&
        /^\d+$/.test(fees.operatorFeeWei)
      );
    });
  if (!complete) return null;
  const byRole: Record<string, bigint> = {};
  let pair = 0n;
  for (const line of lines) {
    const fees = line.additionalFees!;
    const cost = BigInt(fees.l1FeeWei!) + BigInt(fees.operatorFeeWei!);
    byRole[line.role] = (byRole[line.role] ?? 0n) + cost;
    if (line.operation === "mainnet-demonstration:attest" || line.operation === "mainnet-demonstration:settle")
      pair += cost;
  }
  return { byRole, pair };
}
