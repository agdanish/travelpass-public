import { TokenReader } from "@travelpass/chain";
import { sameAddress } from "@travelpass/core";
import { type Address, type Hex, type PublicClient, parseAbiItem } from "viem";

/**
 * Independent cumulative-spending audit from the settlement chain, the authoritative history of payer debits.
 * Every ERC-20 debit emits Transfer(from = payer); every EIP-3009 use emits AuthorizationUsed(payer, nonce).
 * The audit reconciles those events against the signer's issuance log (which carries NO signatures):
 *  - matched:     an on-chain debit explained by exactly one signer-issued authorization (nonce, recipient, value);
 *  - unexplained: any payer debit the signer did not authorize (direct transfer, transferFrom, foreign nonce,
 *                 ambiguous batch). This DETECTS off-path spending by any other key holder; it cannot prevent it;
 *  - outstanding: issued but not used; releasable only once the chain's own clock passes validBefore while
 *                 authorizationState(payer, nonce) is still false, so the authorization can never execute.
 * Needs only a settlement RPC, the token and payer addresses; anyone can run it without trusting TravelPass.
 */
export type IssuedRecord = { nonce: Hex; to: Address; valueRaw: string; validBefore: string; signingDigest: Hex };
export type ChainDebit = {
  txHash: Hex;
  blockNumber: string;
  day: string;
  to: Address;
  valueRaw: string;
  nonce: Hex | null;
  reason?: string;
};
export type SpendingAudit = {
  payer: Address;
  token: Address;
  chainId: number;
  fromBlock: string;
  toBlock: string;
  chainTime: string;
  matched: ChainDebit[];
  unexplained: ChainDebit[];
  outstanding: (IssuedRecord & { releasable: boolean; usedOnChain: boolean })[];
  onChainDebitRawByDay: Record<string, string>;
  ok: boolean;
};

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const AUTH_USED = parseAbiItem("event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)");
const WINDOW = 1_999n;

export async function auditSpending(p: {
  pub: PublicClient;
  token: Address;
  payer: Address;
  fromBlock: bigint;
  toBlock?: bigint;
  issued: IssuedRecord[];
}): Promise<SpendingAudit> {
  const latestBlock = await p.pub.getBlock(
    p.toBlock === undefined ? { blockTag: "latest" } : { blockNumber: p.toBlock },
  );
  const latest = latestBlock.number;
  const transfers: { txHash: Hex; blockNumber: bigint; logIndex: number; to: Address; value: bigint }[] = [];
  const auths: { txHash: Hex; nonce: Hex }[] = [];
  for (let from = p.fromBlock; from <= latest; from += WINDOW + 1n) {
    const to = from + WINDOW < latest ? from + WINDOW : latest;
    const [t, a] = await Promise.all([
      p.pub.getLogs({ address: p.token, event: TRANSFER, args: { from: p.payer }, fromBlock: from, toBlock: to }),
      p.pub.getLogs({
        address: p.token,
        event: AUTH_USED,
        args: { authorizer: p.payer },
        fromBlock: from,
        toBlock: to,
      }),
    ]);
    for (const l of t)
      transfers.push({
        txHash: l.transactionHash as Hex,
        blockNumber: l.blockNumber as bigint,
        logIndex: Number(l.logIndex),
        to: l.args.to as Address,
        value: l.args.value as bigint,
      });
    for (const l of a)
      auths.push({ txHash: l.transactionHash as Hex, nonce: (l.args.nonce as Hex).toLowerCase() as Hex });
  }
  const dayOf = new Map<bigint, string>();
  for (const b of new Set(transfers.map((t) => t.blockNumber))) {
    const block = await p.pub.getBlock({ blockNumber: b });
    dayOf.set(b, new Date(Number(block.timestamp) * 1000).toISOString().slice(0, 10));
  }
  const issuedByNonce = new Map(p.issued.map((i) => [i.nonce.toLowerCase(), i]));
  const usedNonces = new Set<string>();
  const matched: ChainDebit[] = [];
  const unexplained: ChainDebit[] = [];
  const byDay: Record<string, bigint> = {};
  const byTx = new Map<Hex, typeof transfers>();
  for (const t of transfers) byTx.set(t.txHash, [...(byTx.get(t.txHash) ?? []), t]);
  for (const [txHash, list] of byTx) {
    const txAuths = auths.filter((a) => a.txHash === txHash);
    for (const t of list) {
      const day = dayOf.get(t.blockNumber) ?? "unknown";
      byDay[day] = (byDay[day] ?? 0n) + t.value;
      const debit: ChainDebit = {
        txHash,
        blockNumber: t.blockNumber.toString(),
        day,
        to: t.to,
        valueRaw: t.value.toString(),
        nonce: null,
      };
      // Conservative: only an unambiguous one-authorization/one-debit transaction is attributable.
      if (list.length !== 1 || txAuths.length !== 1) {
        unexplained.push({ ...debit, reason: "debit not attributable to exactly one payer authorization" });
        continue;
      }
      const nonce = txAuths[0].nonce;
      const issued = issuedByNonce.get(nonce);
      if (!issued) unexplained.push({ ...debit, nonce, reason: "authorization nonce was not issued by the signer" });
      else if (!sameAddress(issued.to, t.to) || BigInt(issued.valueRaw) !== t.value)
        unexplained.push({ ...debit, nonce, reason: "recipient or value differs from the issued authorization" });
      else {
        matched.push({ ...debit, nonce });
        usedNonces.add(nonce);
      }
    }
  }
  const reader = new TokenReader(p.pub, p.token);
  const outstanding: SpendingAudit["outstanding"] = [];
  for (const i of p.issued) {
    if (usedNonces.has(i.nonce.toLowerCase())) continue;
    const usedOnChain = await reader.authorizationState(p.payer, i.nonce);
    outstanding.push({ ...i, usedOnChain, releasable: !usedOnChain && BigInt(i.validBefore) <= latestBlock.timestamp });
  }
  return {
    payer: p.payer,
    token: p.token,
    chainId: await p.pub.getChainId(),
    fromBlock: p.fromBlock.toString(),
    toBlock: latest.toString(),
    chainTime: new Date(Number(latestBlock.timestamp) * 1000).toISOString(),
    matched,
    unexplained,
    outstanding,
    onChainDebitRawByDay: Object.fromEntries(Object.entries(byDay).map(([d, v]) => [d, v.toString()])),
    // A used-but-unmatched issued nonce means its debit fell outside the scanned range: not reconciled.
    ok: unexplained.length === 0 && outstanding.every((o) => !o.usedOnChain),
  };
}
