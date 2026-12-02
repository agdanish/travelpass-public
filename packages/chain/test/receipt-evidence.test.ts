import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rpcOperatorGroup, settlementRpcUrls } from "@travelpass/config";
import {
  formatTransactionReceipt,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  TransactionReceiptNotFoundError,
} from "viem";
import { describe, expect, it } from "vitest";
import { type RawReceipt, type ReceiptSource, receiptsRootOf, retrieveReceiptEvidence } from "../src/receipt-evidence";

/** Public Sepolia block 12217391 (contains the historical HSP QA settlement); recorded read-only. */
const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures", "sepolia-block-12217391.json"), "utf8")) as {
  header: { hash: Hex; receiptsRoot: Hex; number: Hex };
  receipts: RawReceipt[];
};
const TX = "0x946fd22886836e79f6f8014a2b3bd5fd7c4dbd5a7e28a21bbed1657fd1f37f5c" as Hex;
const rawTarget = fixture.receipts.find((r) => r.transactionHash.toLowerCase() === TX) as RawReceipt;
const formatted = () => formatTransactionReceipt(structuredClone(rawTarget) as never) as TransactionReceipt;
const SEPOLIA = 11155111;

type Answer = TransactionReceipt | null | Error;
type Header = { hash: Hex; receiptsRoot: Hex };
function fake(o: {
  chainId?: number;
  receipts?: Answer[] | ((call: number) => Answer);
  tx?: { blockNumber: bigint | null } | null;
  header?: Header | Error | ((call: number) => Header | Error);
  blockReceipts?: RawReceipt[] | null;
  chainIdError?: Error;
}) {
  let calls = 0;
  let headerCalls = 0;
  const pub = {
    chain: { id: o.chainId ?? SEPOLIA },
    getChainId: async () => {
      if (o.chainIdError) throw o.chainIdError;
      return o.chainId ?? SEPOLIA;
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const list = o.receipts ?? [null];
      const a = typeof list === "function" ? list(calls) : (list[Math.min(calls, list.length - 1)] as Answer);
      calls++;
      if (a instanceof Error) throw a;
      if (a === null) throw new TransactionReceiptNotFoundError({ hash });
      return a;
    },
    getTransaction: async () => {
      if (!o.tx) throw new Error("TransactionNotFoundError");
      return o.tx;
    },
    getBlock: async () => {
      const h = typeof o.header === "function" ? o.header(headerCalls++) : o.header;
      if (h instanceof Error) throw h;
      return h ?? { hash: fixture.header.hash, receiptsRoot: fixture.header.receiptsRoot };
    },
    request: async ({ method }: { method: string }) => {
      if (method !== "eth_getBlockReceipts") throw new Error("unsupported");
      if (o.blockReceipts === undefined) return structuredClone(fixture.receipts);
      return o.blockReceipts;
    },
  };
  return { pub: pub as unknown as PublicClient, calls: () => calls };
}
const timeout = Object.assign(new Error("The request took too long to respond."), { name: "TimeoutError" });
const rateLimited = Object.assign(new Error("Too Many Requests"), { status: 429 });
/** Each label is its own operator unless one is given (operator groups are what independence is judged by). */
const src = (label: string, f: ReturnType<typeof fake>, operator = label): ReceiptSource => ({
  label,
  pub: f.pub,
  operator,
});
const genuineHeader: Header = { hash: fixture.header.hash, receiptsRoot: fixture.header.receiptsRoot };
const noSleep = { sleep: async () => undefined };
const forgedLogReceipt = () => {
  const r = formatted();
  (r.logs[1] as { data: Hex }).data = `0x${"00".repeat(32)}` as Hex;
  return r;
};

describe("receipts root recomputation on real Sepolia data", () => {
  it("recomputes the header's receiptsRoot for all 111 receipts (types 0-4) and detects any altered log", () => {
    expect(receiptsRootOf(fixture.receipts)).toBe(fixture.header.receiptsRoot);
    const forged = structuredClone(fixture.receipts);
    const i = forged.findIndex((r) => r.transactionHash.toLowerCase() === TX);
    const log = forged[i]?.logs[1] as { data: Hex };
    log.data = `${log.data.slice(0, -2)}00` as Hex;
    expect(receiptsRootOf(forged)).not.toBe(fixture.header.receiptsRoot);
  });
});

describe("bounded, classified receipt retrieval (default policy on Sepolia: cross-source)", () => {
  it("a null from a load-balanced primary is retried; the later primary receipt is corroborated by another operator's header", async () => {
    const primary = fake({ receipts: [null, null, formatted()] });
    const delays: number[] = [];
    const r = await retrieveReceiptEvidence({
      sources: [src("primary", primary), src("fb1", fake({}))],
      txHash: TX,
      expectedChainId: SEPOLIA,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    expect(r.status).toBe("found");
    if (r.status === "found")
      expect([r.source, r.binding, r.attempts]).toEqual(["primary", "cross-source-receipts-root", 3]);
    expect(delays).toEqual([500, 1000]);
  });

  it("primary unavailable: a fallback's receipt is bound to another operator's header via receiptsRoot", async () => {
    const r = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [timeout] })),
        src("fb1", fake({ receipts: [formatted()] })),
        src("fb2", fake({})),
      ],
      txHash: TX,
      expectedChainId: SEPOLIA,
      ...noSleep,
    });
    expect(r.status).toBe("found");
    if (r.status === "found") expect([r.source, r.binding]).toEqual(["fb1", "cross-source-receipts-root"]);
  });

  it("F4: a failed primary plus a lone fallback is insufficient-corroboration, never single-source (bounded)", async () => {
    const primary = fake({ receipts: [timeout], header: timeout });
    const r = await retrieveReceiptEvidence({
      sources: [src("primary", primary), src("fb1", fake({ receipts: [formatted()] }))],
      txHash: TX,
      expectedChainId: SEPOLIA,
      attempts: 3,
      ...noSleep,
    });
    expect(r.status).toBe("insufficient-corroboration");
    expect(r.notes.join(" ")).toContain("primary: header unavailable (timeout, corroboration round 3)");
    expect(primary.calls()).toBe(1 + 3); // one receipt probe before fb1 answered, then three corroboration rounds
  });

  it("all RPCs return null: a known transaction is receipt-unavailable, an unknown one transaction-unknown", async () => {
    const known = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ tx: { blockNumber: 12217391n } })), src("fb1", fake({}))],
      txHash: TX,
      ...noSleep,
    });
    expect(known.status).toBe("receipt-unavailable");
    expect(known.status !== "found" && known.detail).toContain("block 12217391");
    const unknown = await retrieveReceiptEvidence({
      sources: [src("primary", fake({})), src("fb1", fake({}))],
      txHash: TX,
      ...noSleep,
    });
    expect(unknown.status).toBe("transaction-unknown");
  });

  it("timeouts and rate limits on every RPC: rpc-unavailable after a bounded number of attempts", async () => {
    const a = fake({ receipts: [timeout] });
    const b = fake({ receipts: [rateLimited] });
    const r = await retrieveReceiptEvidence({
      sources: [src("primary", a), src("fb1", b)],
      txHash: TX,
      attempts: 3,
      ...noSleep,
    });
    expect(r.status).toBe("rpc-unavailable");
    expect(a.calls() + b.calls()).toBe(6);
    expect(r.notes.join(" ")).toMatch(/timeout/);
    expect(r.notes.join(" ")).toMatch(/rate-limited/);
  });

  it("a wrong-chain provider is never used and never counts as corroboration", async () => {
    const wrong = fake({ chainId: 1, receipts: [formatted()] });
    const r = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ tx: { blockNumber: 12217391n } })), src("fb1", fake({})), src("mainnet", wrong)],
      txHash: TX,
      expectedChainId: SEPOLIA,
      ...noSleep,
    });
    expect(r.status).toBe("receipt-unavailable");
    expect(wrong.calls()).toBe(0);
    expect(r.notes.join(" ")).toContain("wrong chain 1");
    // The only other operator is on another chain: the primary's receipt cannot be corroborated.
    const alone = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ receipts: [formatted()] })), src("mainnet", fake({ chainId: 1 }))],
      txHash: TX,
      expectedChainId: SEPOLIA,
      ...noSleep,
    });
    expect(alone.status).toBe("insufficient-corroboration");
    // A source whose chain identity is unavailable may still answer, but cannot corroborate.
    const unverified = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ receipts: [formatted()] })), src("fb1", fake({ chainIdError: timeout }))],
      txHash: TX,
      expectedChainId: SEPOLIA,
      attempts: 2,
      ...noSleep,
    });
    expect(unverified.status).toBe("insufficient-corroboration");
  });

  it("same-operator URLs do not count as corroboration", async () => {
    // Two URLs of one operator: assurance is unreachable by configuration, before any receipt is trusted.
    const sameOnly = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [formatted()] }), "allnodes"),
        src("fb1", fake({ receipts: [formatted()] }), "allnodes"),
      ],
      txHash: TX,
      ...noSleep,
    });
    expect(sameOnly.status).toBe("insufficient-corroboration");
    expect(sameOnly.status !== "found" && sameOnly.detail).toContain("at least two independent operators");
    // A same-operator fallback serves header and receipts, but the only other operator is down.
    const otherDown = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [formatted()] }), "allnodes"),
        src("fb1", fake({ receipts: [formatted()] }), "allnodes"),
        src("fb2", fake({ receipts: [timeout], header: timeout }), "tenderly"),
      ],
      txHash: TX,
      attempts: 2,
      ...noSleep,
    });
    expect(otherDown.status).toBe("insufficient-corroboration");
    expect(otherDown.notes.join(" ")).toContain("fb1: same operator as primary (allnodes), not corroboration");
    // Sources without an operator group are one group ("unknown"), never independent of each other.
    const unlabelled = await retrieveReceiptEvidence({
      sources: [
        { label: "primary", pub: fake({ receipts: [formatted()] }).pub },
        { label: "fb1", pub: fake({}).pub },
      ],
      txHash: TX,
      ...noSleep,
    });
    expect(unlabelled.status).toBe("insufficient-corroboration");
  });

  it("transport failures at the corroborating operator are retried; a genuine later header recovers", async () => {
    const delays: number[] = [];
    const r = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [formatted()] })),
        src("fb1", fake({ receipts: [timeout], header: (n) => (n < 2 ? timeout : genuineHeader) })),
      ],
      txHash: TX,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    expect(r.status === "found" && [r.source, r.binding]).toEqual(["primary", "cross-source-receipts-root"]);
    expect(delays).toEqual([500, 1000]);
    expect(r.notes.join(" ")).toContain("fb1: header unavailable (timeout, corroboration round 1)");
  });

  it("conflicting evidence fails closed: forged logs, forged block receipts, foreign block hash, other transaction", async () => {
    const viaForgedLogs = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [null] })),
        src("fb1", fake({ receipts: [forgedLogReceipt()] })),
        src("fb2", fake({})),
      ],
      txHash: TX,
      ...noSleep,
    });
    expect(viaForgedLogs.status).toBe("inconsistent");
    // A forged primary receipt is caught too: the primary is no longer trusted alone.
    const forgedPrimary = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ receipts: [forgedLogReceipt()] })), src("fb1", fake({}))],
      txHash: TX,
      ...noSleep,
    });
    expect(forgedPrimary.status).toBe("inconsistent");

    const forgedSet = structuredClone(fixture.receipts);
    (forgedSet[0] as RawReceipt).cumulativeGasUsed = "0x1";
    const viaForgedSet = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [null], blockReceipts: null })),
        src("fb1", fake({ receipts: [formatted()], blockReceipts: forgedSet })),
        src("fb2", fake({ blockReceipts: forgedSet })),
      ],
      txHash: TX,
      ...noSleep,
    });
    expect(viaForgedSet.status).toBe("inconsistent");
    // A forged set from one source is ignored when another source serves the genuine, root-verified set.
    const genuineElsewhere = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [null] })),
        src("fb1", fake({ receipts: [formatted()], blockReceipts: forgedSet })),
      ],
      txHash: TX,
      ...noSleep,
    });
    expect(genuineElsewhere.status === "found" && genuineElsewhere.binding).toBe("cross-source-receipts-root");
    expect(genuineElsewhere.notes.join(" ")).toContain("fb1: block receipts do not match receiptsRoot");

    const viaForeignHeader = await retrieveReceiptEvidence({
      sources: [
        src(
          "primary",
          fake({
            receipts: [null],
            header: { hash: `0x${"11".repeat(32)}`, receiptsRoot: fixture.header.receiptsRoot },
          }),
        ),
        src("fb1", fake({ receipts: [formatted()] })),
      ],
      txHash: TX,
      ...noSleep,
    });
    expect(viaForeignHeader.status).toBe("inconsistent");

    const other = { ...formatted(), transactionHash: `0x${"22".repeat(32)}` as Hex };
    const viaOtherTx = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ receipts: [other] })), src("fb1", fake({}))],
      txHash: TX,
      ...noSleep,
    });
    expect(viaOtherTx.status).toBe("inconsistent");
  });

  it("without eth_getBlockReceipts: two operators' identical receipts agree, disagreement is inconsistent, one is not enough", async () => {
    const agree = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [null], blockReceipts: null })),
        src("fb1", fake({ receipts: [formatted()], blockReceipts: null })),
        src("fb2", fake({ receipts: [formatted()], blockReceipts: null })),
      ],
      txHash: TX,
      attempts: 1,
      ...noSleep,
    });
    expect(agree.status === "found" && agree.binding).toBe("cross-source-agreement");
    const disagree = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [formatted()], blockReceipts: null })),
        src("fb1", fake({ receipts: [forgedLogReceipt()], blockReceipts: null })),
      ],
      txHash: TX,
      attempts: 1,
      ...noSleep,
    });
    expect(disagree.status).toBe("inconsistent");
    const lone = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [null], blockReceipts: null })),
        src("fb1", fake({ receipts: [formatted()], blockReceipts: null })),
      ],
      txHash: TX,
      attempts: 1,
      ...noSleep,
    });
    expect(lone.status).toBe("insufficient-corroboration");
  });

  it("an operator-trusted own node is accepted alone and labelled; a fallback still needs another operator", async () => {
    const own = await retrieveReceiptEvidence({
      sources: [{ ...src("primary", fake({ receipts: [formatted()] }), "local"), trustedOwnNode: true }],
      txHash: TX,
      expectedChainId: SEPOLIA,
      ...noSleep,
    });
    expect(own.status === "found" && own.binding).toBe("trusted-own-node");
    const ownDown = await retrieveReceiptEvidence({
      sources: [
        { ...src("primary", fake({ receipts: [timeout], header: timeout }), "local"), trustedOwnNode: true },
        src("fb1", fake({ receipts: [formatted()] }), "tenderly"),
      ],
      txHash: TX,
      attempts: 2,
      ...noSleep,
    });
    expect(ownDown.status).toBe("insufficient-corroboration");
  });
});

describe("policy defaults and the explicit 'any' policy", () => {
  it("local anvil (31337) is single-source: the local node is the trust anchor", async () => {
    const r = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ chainId: 31337, receipts: [formatted()] }))],
      txHash: TX,
      expectedChainId: 31337,
      ...noSleep,
    });
    expect(r.status === "found" && r.binding).toBe("primary");
  });

  it("'any' keeps the earlier labels: primary, single-source-receipts-root, unverifiable", async () => {
    const primary = await retrieveReceiptEvidence({
      sources: [src("primary", fake({ receipts: [formatted()] }))],
      txHash: TX,
      corroboration: "any",
      ...noSleep,
    });
    expect(primary.status === "found" && primary.binding).toBe("primary");
    const single = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [timeout], header: timeout })),
        src("fb1", fake({ receipts: [formatted()] })),
      ],
      txHash: TX,
      corroboration: "any",
      ...noSleep,
    });
    expect(single.status === "found" && single.binding).toBe("single-source-receipts-root");
    const unverifiable = await retrieveReceiptEvidence({
      sources: [
        src("primary", fake({ receipts: [null], blockReceipts: null })),
        src("fb1", fake({ receipts: [formatted()], blockReceipts: null })),
      ],
      txHash: TX,
      attempts: 1,
      corroboration: "any",
      ...noSleep,
    });
    expect(unverifiable.status).toBe("unverifiable");
  });
});

describe("provider independence by operator group", () => {
  it("groups by registrable domain and known operator aliases, never by path, port or key", () => {
    const g = rpcOperatorGroup;
    expect(g("https://ethereum-sepolia-rpc.publicnode.com")).toBe("allnodes");
    expect(g("https://ethereum-sepolia.publicnode.com/?apikey=x")).toBe("allnodes");
    expect(g("https://sepolia.allnodes.com:8443/rpc")).toBe("allnodes");
    expect(g("https://sepolia.gateway.tenderly.co")).toBe("tenderly");
    expect(g("https://ethereum-sepolia.gateway.tatum.io")).toBe("tatum");
    expect(g("https://sepolia.infura.io/v3/a")).toBe(g("https://sepolia.infura.io/v3/b"));
    expect(g("https://a.example.co.uk")).toBe(g("https://b.example.co.uk"));
    expect(g("https://a.example.co.uk")).not.toBe(g("https://a.other.co.uk"));
    expect(g("http://127.0.0.1:8545")).toBe("local");
    expect(g("http://localhost:9999")).toBe("local");
    expect(g("http://10.1.2.3:8545")).toBe("local");
    expect(g("http://[::1]:8545")).toBe("local");
    expect(g("http://203.0.113.7:8545")).toBe("ip:203.0.113.7");
  });

  it("the default Sepolia settlement RPCs span three distinct operators", () => {
    expect(settlementRpcUrls(SEPOLIA).map(rpcOperatorGroup)).toEqual(["allnodes", "tenderly", "tatum"]);
  });
});
