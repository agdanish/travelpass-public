import { parseEther } from "viem";

export const FUNDING_ROLES = ["instHangang", "instHarbour", "regulator"] as const;
export type FundingRole = (typeof FUNDING_ROLES)[number];
export type FundingLine = { role: FundingRole; targetWei: bigint; balanceWei: bigint; sendWei: bigint };

/**
 * Role funding as TARGET balances (top-up). Only the roles the operator names are funded, each up to its target, so a
 * re-run after a partial failure sends nothing twice. There is no implicit default amount, and chain 177 accepts only
 * explicit per-role targets. The whole plan must fit the deployer's balance (with a gas reserve) before anything is
 * sent, so the step cannot stop halfway for lack of funds.
 */
export function fundingPlan(o: {
  chainId: number;
  amount?: string | undefined;
  amounts?: string | undefined;
  balances: Record<FundingRole, bigint>;
  deployerBalanceWei: bigint;
  gasReserveWei: bigint;
}): { lines: FundingLine[]; totalSendWei: bigint } {
  if (o.amount !== undefined && o.amounts !== undefined) throw new Error("use either --amount or --amounts, not both");
  if (o.amount === undefined && o.amounts === undefined)
    throw new Error("explicit target balances required: --amounts instHangang=<HSK>,instHarbour=<HSK>,regulator=<HSK>");
  if (o.chainId === 177 && o.amounts === undefined)
    throw new Error("chain 177 needs explicit per-role --amounts taken from the measured budget");
  const decimal = /^\d+(\.\d{1,18})?$/;
  const targets = new Map<FundingRole, bigint>();
  if (o.amounts !== undefined) {
    for (const pair of o.amounts.split(",").filter(Boolean)) {
      const [role, value, extra] = pair.split("=");
      if (extra !== undefined || !FUNDING_ROLES.includes(role as FundingRole) || !decimal.test(value ?? ""))
        throw new Error("--amounts accepts instHangang|instHarbour|regulator=<decimal HSK>");
      if (targets.has(role as FundingRole)) throw new Error(`--amounts names ${role} twice`);
      targets.set(role as FundingRole, parseEther(value as string));
    }
    if (!targets.size) throw new Error("--amounts names no role");
  } else {
    if (!decimal.test(o.amount as string)) throw new Error("--amount must be a decimal HSK value");
    for (const role of FUNDING_ROLES) targets.set(role, parseEther(o.amount as string));
  }
  const lines = [...targets].map(([role, targetWei]) => {
    const balanceWei = o.balances[role];
    return { role, targetWei, balanceWei, sendWei: balanceWei >= targetWei ? 0n : targetWei - balanceWei };
  });
  const totalSendWei = lines.reduce((sum, l) => sum + l.sendWei, 0n);
  if (totalSendWei + o.gasReserveWei > o.deployerBalanceWei)
    throw new Error("deployer balance does not cover the whole funding plan plus gas; nothing was sent");
  return { lines, totalSendWei };
}
