/** Guard only known failure/empty envelopes. Successful schema details remain unverified until live artifacts are reviewed. */
export function feeEvidenceAvailable(value: unknown): boolean {
  let current = value;
  for (let depth = 0; depth < 4; depth++) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return false;
    const row = current as Record<string, unknown>;
    if (
      Object.keys(row).length === 0 ||
      row.isError === true ||
      row.success === false ||
      (row.error !== undefined && row.error !== null && row.error !== false && row.error !== "")
    )
      return false;
    if (Object.keys(row).length === 1 && typeof row.text === "string") return false;
    if ((row.data !== undefined || row.result !== undefined) && Object.keys(row).length <= 3) {
      current = row.data ?? row.result;
      continue;
    }
    return true;
  }
  return false;
}
