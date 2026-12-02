import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RawReceipt } from "@travelpass/chain";
import {
  type Address,
  formatTransactionReceipt,
  type Hex,
  type PublicClient,
  pad,
  type TransactionReceipt,
  TransactionReceiptNotFoundError,
} from "viem";
import { describe, expect, it } from "vitest";
import { verifySettlement } from "../src/verify";

/**
 * Settlement verification against the real historical HSP QA receipt (public Sepolia block 12217391, recorded
 * read-only). Deterministic: no network. Every non-verified outcome must fail closed with a specific class.
 */
const fixture = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "chain", "test", "fixtures", "sepolia-block-12217391.json"), "utf8"),
) as { header: { hash: Hex; receiptsRoot: Hex }; receipts: RawReceipt[] };
const TX = "0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c" as Hex;
const TOKEN = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as Address;
const PAYER = "0xBdBA12509b343F8fdE3D84DCDD19eA3d49585ff5" as Address;
const PAYEE = "0x06537A361eB6f12829A0B83dD0b5C91c0Cb4BEC7" as Address;
const NONCE = "0xf20560a5ac72723ab99921103166d2b22fdc6ed17970b3794550cfa506027a92" as Hex;
const raw = () => structuredClone(fixture.receipts.find((r) => r.transactionHash.toLowerCase() === TX) as RawReceipt);
const fmt = (r: RawReceipt) => formatTransactionReceipt(r as never) as TransactionReceipt;

function client(o: { receipt?: TransactionReceipt | null; authorizationUsed?: boolean; tx?: boolean; down?: boolean }) {
  const unreachable = () => {
    throw Object.assign(new Error("fetch failed"), { name: "HttpRequestError" });
  };
  return {
    chain: { id: 11155111 },
    getChainId: async () => 11155111,
    readContract: async () => o.authorizationUsed ?? true,
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      if (o.down) unreachable();
      if (!o.receipt) throw new TransactionReceiptNotFoundError({ hash });
      return o.receipt;
    },
    getTransaction: async () => {
      if (!o.tx) throw new Error("not found");
      return { blockNumber: 12217391n };
    },
    getBlock: async () =>
      o.down ? unreachable() : { hash: fixture.header.hash, receiptsRoot: fixture.header.receiptsRoot },
    request: async () => (o.down ? unreachable() : structuredClone(fixture.receipts)),
  } as unknown as PublicClient;
}
const base = { token: TOKEN, payer: PAYER, payTo: PAYEE, value: 500051n, nonce: NONCE, txHash: TX };
type Source = { label: string; pub: PublicClient; operator?: string; trustedOwnNode?: boolean };
/** Default: the primary plus an archive of another operator that serves the genuine header and block receipts. */
const twoOperators = (primary: PublicClient): Source[] => [
  { label: "primary", pub: primary, operator: "operator-a" },
  { label: "fallback-1", pub: client({ receipt: null }), operator: "operator-b" },
];
const check = (pub: PublicClient, over: Partial<typeof base> = {}, sources?: Source[]) =>
  verifySettlement({
    pub,
    ...base,
    ...over,
    sources: sources ?? twoOperators(pub),
    retry: { sleep: async () => undefined },
  });
/**
 * Log-validation cases alter the receipt itself, which a genuine second operator would contradict (`inconsistent`);
 * they exercise the log rules alone under the explicit `any` policy with a single source.
 */
const checkLogs = (pub: PublicClient, over: Partial<typeof base> = {}) =>
  verifySettlement({
    pub,
    ...base,
    ...over,
    sources: [{ label: "primary", pub }],
    corroboration: "any",
    retry: { sleep: async () => undefined },
  });

describe("settlement verification on the historical HSP QA receipt", () => {
  it("verifies the exact transfer and authorization (historical v2 S1 compatibility)", async () => {
    const r = await check(client({ receipt: fmt(raw()) }));
    expect(r.ok).toBe(true);
    expect(r.evidence).toBe("verified");
    expect(r.blockNumber).toBe(12217391n);
    // The primary-served receipt is corroborated by the other operator's header and receipts root.
    expect([r.receiptSource, r.receiptBinding]).toEqual(["primary", "cross-source-receipts-root"]);
  });

  it("F4: a lone fallback after a failed primary is insufficient-corroboration, never countersignable", async () => {
    const down = client({ receipt: null, down: true });
    const r = await check(down, {}, [
      { label: "primary", pub: down, operator: "operator-a" },
      { label: "fallback-1", pub: client({ receipt: fmt(raw()) }), operator: "operator-b" },
    ]);
    expect(r.ok).toBe(false);
    expect(r.evidence).toBe("insufficient-corroboration");
  });

  it("same-operator URLs do not corroborate; a single public RPC is insufficient; an operator-trusted own node is", async () => {
    const pub = client({ receipt: fmt(raw()) });
    const same = await check(pub, {}, [
      { label: "primary", pub, operator: "allnodes" },
      { label: "fallback-1", pub: client({ receipt: fmt(raw()) }), operator: "allnodes" },
    ]);
    expect([same.ok, same.evidence]).toEqual([false, "insufficient-corroboration"]);
    const lone = await check(pub, {}, [{ label: "primary", pub, operator: "allnodes" }]);
    expect([lone.ok, lone.evidence]).toEqual([false, "insufficient-corroboration"]);
    const own = await check(pub, {}, [{ label: "primary", pub, operator: "local", trustedOwnNode: true }]);
    expect([own.ok, own.receiptBinding]).toEqual([true, "trusted-own-node"]);
  });

  it("provider disagreement is inconsistent: a forged primary receipt is contradicted by the other operator", async () => {
    const r = raw();
    r.logs = [...r.logs, structuredClone(r.logs[0] as RawReceipt["logs"][number])];
    const result = await check(client({ receipt: fmt(r) }));
    expect([result.ok, result.evidence]).toEqual([false, "inconsistent"]);
  });

  it("a pruned primary plus a trusted archive fallback verifies with a receipts-root binding", async () => {
    const primary = client({ receipt: null, tx: true });
    const r = await check(primary, {}, [
      { label: "primary", pub: primary, operator: "operator-a" },
      { label: "archive", pub: client({ receipt: fmt(raw()) }), operator: "operator-b" },
    ]);
    expect(r.ok).toBe(true);
    expect([r.receiptSource, r.receiptBinding]).toEqual(["archive", "cross-source-receipts-root"]);
  });

  it("missing evidence is reported as such, never as bad logs", async () => {
    const r = await check(client({ receipt: null, tx: true }));
    expect(r.ok).toBe(false);
    expect(r.evidence).toBe("receipt-unavailable");
    expect(r.detail).toContain("pruned history");
  });

  it("refuses a reverted transaction, wrong payer, payee, nonce, amount or token", async () => {
    const reverted = raw();
    reverted.status = "0x0";
    expect((await checkLogs(client({ receipt: fmt(reverted) }))).evidence).toBe("transaction-failed");
    const pub = client({ receipt: fmt(raw()) });
    for (const over of [
      { payer: PAYEE },
      { payTo: PAYER },
      { value: 500050n },
      { nonce: `0x${"ab".repeat(32)}` as Hex },
      { token: "0x000000000000000000000000000000000000dEaD" as Address },
    ]) {
      const r = await check(pub, over);
      expect(r.ok, Object.keys(over).join()).toBe(false);
      expect(r.evidence).toBe("logs-invalid");
    }
  });

  it("refuses a receipt missing the Transfer or the AuthorizationUsed log", async () => {
    for (const drop of ["Transfer", "AuthorizationUsed"]) {
      const r = raw();
      const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
      r.logs = r.logs.filter((l) =>
        drop === "Transfer" ? l.topics[0] !== transferTopic : l.topics[0] === transferTopic,
      );
      const result = await checkLogs(client({ receipt: fmt(r) }));
      expect(result.ok, drop).toBe(false);
      expect(result.evidence).toBe("logs-invalid");
    }
  });

  it("refuses duplicate same-payer Transfer or AuthorizationUsed events (ambiguous batch)", async () => {
    for (const dup of [0, 1]) {
      const r = raw();
      const copy = structuredClone(r.logs[dup] as RawReceipt["logs"][number]);
      r.logs = [...r.logs, copy];
      const result = await checkLogs(client({ receipt: fmt(r) }));
      expect(result.ok).toBe(false);
      expect(result.evidence).toBe("ambiguous-payer-events");
    }
  });

  it("ignores unrelated logs from other contracts, even with lookalike topics", async () => {
    const r = raw();
    const lookalike = structuredClone(r.logs.find((l) => l.topics.length === 3) as RawReceipt["logs"][number]);
    lookalike.address = "0x000000000000000000000000000000000000bEEF";
    lookalike.topics = [lookalike.topics[0] as Hex, pad(PAYER), pad(PAYEE)];
    r.logs = [...r.logs, lookalike];
    expect((await checkLogs(client({ receipt: fmt(r) }))).evidence).toBe("verified");
  });

  it("an unused authorization takes precedence over any receipt", async () => {
    const r = await check(client({ receipt: fmt(raw()), authorizationUsed: false }));
    expect(r.ok).toBe(false);
    expect(r.evidence).toBe("authorization-unused");
  });
});
