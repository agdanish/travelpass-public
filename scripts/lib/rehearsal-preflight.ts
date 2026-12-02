/**
 * Gas requirements for an isolated-topology rehearsal (one S1 payment), from executed local receipts recorded in
 * docs/research/funding/hsk-mainnet-budget-2026-11-28-t76.json (current T53 ledger and T66 registry bytecode).
 * `fresh` operations are needed only when the current contracts must first be deployed and seeded.
 */
export type RehearsalRole = "deployer" | "instHangang" | "instHarbour" | "regulator";
export type RehearsalOp = {
  role: RehearsalRole;
  operation: string;
  gas: bigint;
  phase: "fresh" | "run";
  /** Conservative calldata size for the L1 data-fee quote; deployments use the real bytecode instead. */
  calldataBytes: number;
  bytecode?: "registry" | "ledger";
};
export const REHEARSAL_OPS: readonly RehearsalOp[] = [
  {
    role: "deployer",
    operation: "deploy:Registry",
    gas: 1_637_156n,
    phase: "fresh",
    calldataBytes: 0,
    bytecode: "registry",
  },
  {
    role: "deployer",
    operation: "deploy:Ledger",
    gas: 1_460_808n,
    phase: "fresh",
    calldataBytes: 0,
    bytecode: "ledger",
  },
  { role: "deployer", operation: "registerInstitution:HANGANG-KR", gas: 275_170n, phase: "fresh", calldataBytes: 640 },
  { role: "deployer", operation: "registerInstitution:HARBOUR-HK", gas: 302_672n, phase: "fresh", calldataBytes: 640 },
  { role: "regulator", operation: "setRegulatorEncryptionKey", gas: 47_646n, phase: "fresh", calldataBytes: 36 },
  { role: "instHangang", operation: "registerAgent", gas: 210_454n, phase: "fresh", calldataBytes: 320 },
  { role: "instHangang", operation: "registerAgent", gas: 193_282n, phase: "fresh", calldataBytes: 320 },
  { role: "instHarbour", operation: "registerAgent", gas: 210_406n, phase: "fresh", calldataBytes: 320 },
  { role: "instHarbour", operation: "registerAgent", gas: 193_294n, phase: "fresh", calldataBytes: 320 },
  { role: "instHangang", operation: "updateInstitution", gas: 45_824n, phase: "fresh", calldataBytes: 260 },
  { role: "instHarbour", operation: "updateInstitution", gas: 45_824n, phase: "fresh", calldataBytes: 260 },
  { role: "regulator", operation: "setDenied", gas: 48_419n, phase: "fresh", calldataBytes: 68 },
  { role: "instHangang", operation: "S1:attest", gas: 428_638n, phase: "run", calldataBytes: 960 },
  { role: "instHangang", operation: "S1:settle", gas: 172_301n, phase: "run", calldataBytes: 420 },
];

export type RoleRequirement = {
  role: RehearsalRole;
  address: string | null;
  l2GasUnits: string;
  l2Wei: string;
  l1Wei: string | null;
  requiredWei: string;
  balanceWei: string | null;
  ok: boolean;
};

/**
 * Required native balance per role = buffer × (gas × gasPrice + quoted L1 fee). A role with an unknown balance or an
 * unavailable L1 quote is never treated as sufficient.
 */
export function rehearsalRequirements(o: {
  fresh: boolean;
  gasPriceWei: bigint;
  bufferPercent: number;
  l1FeeWei: ReadonlyMap<RehearsalOp, bigint | null>;
  balances: Partial<Record<RehearsalRole, { address: string; balanceWei: bigint }>>;
}): RoleRequirement[] {
  if (!Number.isInteger(o.bufferPercent) || o.bufferPercent < 100) throw new Error("buffer must be at least 100%");
  const roles: RehearsalRole[] = ["deployer", "instHangang", "instHarbour", "regulator"];
  return roles
    .map((role) => {
      const ops = REHEARSAL_OPS.filter((op) => op.role === role && (o.fresh || op.phase === "run"));
      if (!ops.length) return null;
      const gas = ops.reduce((sum, op) => sum + op.gas, 0n);
      const l1Parts = ops.map((op) => o.l1FeeWei.get(op) ?? null);
      const l1 = l1Parts.every((x) => x !== null) ? l1Parts.reduce((sum, x) => sum + (x as bigint), 0n) : null;
      const l2 = gas * o.gasPriceWei;
      const required = ((l2 + (l1 ?? 0n)) * BigInt(o.bufferPercent) + 99n) / 100n;
      const balance = o.balances[role];
      return {
        role,
        address: balance?.address ?? null,
        l2GasUnits: gas.toString(),
        l2Wei: l2.toString(),
        l1Wei: l1 === null ? null : l1.toString(),
        requiredWei: required.toString(),
        balanceWei: balance ? balance.balanceWei.toString() : null,
        ok: !!balance && l1 !== null && balance.balanceWei >= required,
      };
    })
    .filter((r): r is RoleRequirement => r !== null);
}
