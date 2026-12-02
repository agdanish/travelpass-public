import type { Hex } from "viem";
import { describe, expect, it } from "vitest";
import { AuthorizationError } from "../src/authorization";
import { type FlowData, FlowRunner } from "../src/flow";
import type { AuthorizationStatus } from "../src/payer-signer";
import { Store } from "../src/store";

/**
 * Durable recovery of flows whose execution (or failure handling) was interrupted: decisions are made only from
 * independent chain evidence, and nothing is voided while an authorization could still execute.
 */
const NONCE = `0x${"ab".repeat(32)}` as Hex;
const REC = `0x${"cd".repeat(32)}` as Hex;
const CLEAR_TX = `0x${"11".repeat(32)}` as Hex;
const LATE_VOID_TX = `0x${"22".repeat(32)}` as Hex;
const NEW_VOID_TX = `0x${"33".repeat(32)}` as Hex;

function setup(o: {
  state?: string;
  clearance?: boolean;
  nonce?: boolean;
  status?: AuthorizationStatus | "throws" | "unsupported";
  /** the flow finishes (DONE) while the evidence read is in flight */
  finishesDuringRead?: boolean;
  voidThrows?: "timeout";
  ledgerStatus?: "Cleared" | "Voided";
}) {
  const store = new Store(":memory:");
  const id = "01a2ffff-0000-7000-8000-000000000001";
  const calls = { voids: 0, statusReads: 0, emits: 0 };
  const rt = {
    store,
    now: () => new Date(),
    events: {
      emit: () => {
        calls.emits++;
      },
    },
    a2a: { send: async () => undefined },
    baseUrl: "http://127.0.0.1:1",
    ledger: {
      chainId: 133,
      deployment: { ledger: `0x${"00".repeat(20)}` },
      registry: { getInstitution: async () => null },
      ledger: {
        getRecord: async () => ({ status: o.ledgerStatus ?? "Cleared" }),
        pub: { getTransactionReceipt: async () => ({ blockNumber: 7n }) },
        findVoidTx: async () => ({ hash: LATE_VOID_TX, blockNumber: 9n }),
      },
    },
  };
  const nodes = {
    "HANGANG-KR": {
      voidRecord: async () => {
        calls.voids++;
        if (o.voidThrows)
          throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        return { hash: NEW_VOID_TX };
      },
    },
  };
  const signer = {
    kind: "isolated-process" as const,
    ...(o.status === "unsupported"
      ? {}
      : {
          authorizationStatus: async () => {
            calls.statusReads++;
            if (o.status === "throws") throw new Error("signer unavailable");
            if (o.finishesDuringRead) {
              const row = store.getFlow(id);
              if (row) store.upsertFlow({ ...row, state: "DONE" });
            }
            return (o.status ?? "never-issued") as AuthorizationStatus;
          },
        }),
  };
  const runner = new FlowRunner(rt as never, nodes as never, {} as never, signer as never);
  const state = o.state ?? "AWAITING_SUBMIT_APPROVAL";
  const data = {
    scenario: "S1",
    goal: "g",
    vendors: [],
    recordId: REC,
    approvals: [],
    txs: [],
    ...(o.clearance === false ? {} : { clearance: { txHash: CLEAR_TX, blockTime: new Date().toISOString() } }),
    ...(o.nonce === false
      ? {}
      : {
          prepared: {
            tokenTotalRaw: "500151",
            quoteExpiresAt: new Date().toISOString(),
            nonce: NONCE,
            payTo: `0x${"22".repeat(20)}`,
            payer: `0x${"33".repeat(20)}`,
          },
        }),
    history: [{ state, at: new Date().toISOString() }],
  } as unknown as FlowData;
  store.upsertFlow({ id, scenario: "S1", state, reason: null, createdAt: new Date().toISOString(), data });
  const flow = () => store.getFlow(id);
  return { runner, store, calls, id, flow, rt };
}

describe("interrupted flows are finished from chain evidence", () => {
  it("failure handling that itself throws (institution timeout while voiding) never rejects and leaves the flow open and marked", async () => {
    const t = setup({ voidThrows: "timeout" });
    const f = (t.runner as unknown as { loadFlow: (r: unknown) => unknown }).loadFlow(t.flow());
    const failSafely = (t.runner as unknown as { failSafely: (f: unknown, e: unknown) => Promise<void> }).failSafely;
    await expect(
      failSafely.call(t.runner, f, new AuthorizationError("TRAVEL_RULE_INVALID", "payer signer refused (UNAVAILABLE)")),
    ).resolves.toBeUndefined();
    const row = t.flow();
    expect(row?.state).toBe("AWAITING_SUBMIT_APPROVAL");
    expect((row?.data as { interrupted?: { handling?: string } } | undefined)?.interrupted?.handling).toMatch(
      /timeout/,
    );
    expect(t.calls.voids).toBe(1);
  });

  it("never-issued or dead authorization: the record is voided once, the flow ends VOIDED with the void transaction", async () => {
    for (const status of ["never-issued", "dead"] as const) {
      const t = setup({ status });
      expect(await t.runner.recoverInterrupted()).toEqual([
        { id: t.id, action: status === "dead" ? "voided-authorization-expired-unused" : "voided-no-authorization" },
      ]);
      const row = t.flow();
      expect(row?.state).toBe("VOIDED");
      expect(row?.reason).toBe("EXPIRED");
      expect((row?.data as FlowData | undefined)?.txs.map((x) => x.hash)).toEqual([NEW_VOID_TX]);
      expect(t.calls.voids).toBe(1);
    }
  });

  it("an authorization that is still usable is never voided: nothing changes until chain time passes validBefore", async () => {
    const t = setup({ status: "live" });
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("waiting-authorization-still-usable");
    expect(t.flow()?.state).toBe("AWAITING_SUBMIT_APPROVAL");
    expect(t.calls.voids).toBe(0);
  });

  it("an authorization used on the settlement chain is never voided: FAILED for the owner-gated anchor recovery", async () => {
    const t = setup({ status: "used" });
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("failed-authorization-used");
    expect(t.flow()?.state).toBe("FAILED");
    expect(t.calls.voids).toBe(0);
  });

  it("without independent evidence, or when the evidence read fails, nothing is decided", async () => {
    const a = setup({ status: "unsupported" });
    expect((await a.runner.recoverInterrupted())[0]?.action).toBe("waiting-no-chain-evidence");
    const b = setup({ status: "throws" });
    expect((await b.runner.recoverInterrupted())[0]?.action).toBe("retry-later");
    for (const t of [a, b]) {
      expect(t.flow()?.state).toBe("AWAITING_SUBMIT_APPROVAL");
      expect(t.calls.voids).toBe(0);
    }
  });

  it("a void that timed out but LANDED is adopted from the ledger's Voided event, never repeated", async () => {
    const t = setup({ status: "dead", voidThrows: "timeout", ledgerStatus: "Voided" });
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("voided-authorization-expired-unused");
    const row = t.flow();
    expect(row?.state).toBe("VOIDED");
    expect((row?.data as FlowData | undefined)?.txs.map((x) => x.hash)).toEqual([LATE_VOID_TX]);
    expect(t.calls.voids).toBe(1); // the one (timed out) attempt; the landed void was adopted, not resent
  });

  it("a void that timed out and did NOT land stays open for the next sweep", async () => {
    const t = setup({ status: "dead", voidThrows: "timeout", ledgerStatus: "Cleared" });
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("retry-later");
    expect(t.flow()?.state).toBe("AWAITING_SUBMIT_APPROVAL");
  });

  it("flows already submitted to HSP are never touched; a flow with no clearance fails without any chain write", async () => {
    const sub = setup({ state: "SUBMITTED", status: "dead" });
    expect((await sub.runner.recoverInterrupted())[0]?.action).toBe("left-for-owner-reconciliation");
    expect(sub.flow()?.state).toBe("SUBMITTED");
    expect(sub.calls.voids).toBe(0);
    const pre = setup({ state: "SCREENED", clearance: false, nonce: false });
    expect((await pre.runner.recoverInterrupted())[0]?.action).toBe("failed-before-clearance");
    expect(pre.flow()?.state).toBe("FAILED");
    expect(pre.calls.voids).toBe(0);
  });

  it("terminal flows are skipped", async () => {
    const t = setup({ state: "VOIDED" });
    expect(await t.runner.recoverInterrupted()).toEqual([]);
  });

  it("a flow that finishes while the chain evidence is being read is never touched (no stale write-back)", async () => {
    const t = setup({ status: "dead", finishesDuringRead: true });
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("skipped-flow-changed");
    expect(t.flow()?.state).toBe("DONE");
    expect(t.calls.voids).toBe(0);
  });

  it("a flow left for owner reconciliation is marked once, not rewritten on every sweep", async () => {
    const t = setup({ state: "SUBMITTED", status: "dead" });
    await t.runner.recoverInterrupted();
    const after1 = t.calls.emits;
    await t.runner.recoverInterrupted();
    await t.runner.recoverInterrupted();
    expect(t.calls.emits).toBe(after1);
  });
});

/**
 * F2 (independent review, 2 Dec): the live failure path must keep the same invariant as the recovery sweep. A cleared
 * record is voided only when the settlement chain shows its authorization can no longer execute.
 */
describe("F2: a failure after signing never voids while the signed authorization could still execute", () => {
  type Run = { failSafely: (f: unknown, e: unknown) => Promise<void>; loadFlow: (r: unknown) => unknown };
  const failAfterSigning = async (t: ReturnType<typeof setup>) => {
    const r = t.runner as unknown as Run;
    await r.failSafely.call(
      t.runner,
      r.loadFlow.call(t.runner, t.flow()),
      new AuthorizationError("TRAVEL_RULE_INVALID", "payer signer refused (UNAVAILABLE): request timed out"),
    );
  };
  const setStatus = (t: ReturnType<typeof setup>, s: AuthorizationStatus) => {
    (
      t.runner as unknown as { payerSigner: { authorizationStatus: () => Promise<AuthorizationStatus> } }
    ).payerSigner.authorizationStatus = async () => s;
  };

  it("live: no void, the flow stays open and marked, and the sweep voids it with the original reason once the chain proves it dead", async () => {
    const t = setup({ status: "live" });
    await failAfterSigning(t);
    expect(t.calls.voids).toBe(0);
    expect(t.flow()?.state).toBe("AWAITING_SUBMIT_APPROVAL");
    const data = t.flow()?.data as FlowData & { pendingVoid?: { code: string } };
    expect(data.interrupted?.cause).toMatch(/still execute/);
    expect(data.pendingVoid?.code).toBe("TRAVEL_RULE_INVALID");
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("waiting-authorization-still-usable");
    expect(t.calls.voids).toBe(0);
    setStatus(t, "dead");
    expect((await t.runner.recoverInterrupted())[0]?.action).toBe("voided-authorization-expired-unused");
    expect(t.flow()?.state).toBe("VOIDED");
    expect(t.flow()?.reason).toBe("TRAVEL_RULE_INVALID");
    expect(t.calls.voids).toBe(1);
  });

  it("used: never voided; FAILED for the owner-gated anchor recovery", async () => {
    const t = setup({ status: "used" });
    await failAfterSigning(t);
    expect(t.calls.voids).toBe(0);
    expect(t.flow()?.state).toBe("FAILED");
  });

  it("evidence read fails: nothing is decided, the flow stays open for the sweep", async () => {
    const t = setup({ status: "throws" });
    await failAfterSigning(t);
    expect(t.calls.voids).toBe(0);
    expect(t.flow()?.state).toBe("AWAITING_SUBMIT_APPROVAL");
  });

  it("never-issued or dead: voided at once, as before", async () => {
    for (const status of ["never-issued", "dead"] as const) {
      const t = setup({ status });
      await failAfterSigning(t);
      expect(t.calls.voids).toBe(1);
      expect(t.flow()?.state).toBe("VOIDED");
    }
  });

  it("a signer without chain evidence (the in-process sandbox signer) voids at once, as before", async () => {
    const t = setup({ status: "unsupported" });
    await failAfterSigning(t);
    expect(t.calls.voids).toBe(1);
    expect(t.flow()?.state).toBe("VOIDED");
  });
});
