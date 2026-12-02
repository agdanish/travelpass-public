import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { PreparedPayment } from "@travelpass/hsp";
import express from "express";
import type { Hex } from "viem";
import { ComplianceNode, InstitutionVeto } from "./institution";
import type { InstitutionContext } from "./institution-context";
import { toJson } from "./store";
import { INSTITUTIONS, type InstitutionId } from "./world";

/**
 * Authority separation (F3). The coordinator credential reaches ONLY orchestration commands, each of which the
 * institution re-verifies under its own rules before it signs or writes anything:
 *   sessionFor, clear, consentPayment, countersignSettlement, settle - independently verified (Travel Rule, policy,
 *     settlement-chain receipt);
 *   anchorRefusal - only as the institution's OWN signed decision (F8): derived record id, own customer, unused record,
 *     a vendor-signed order for the flow fetched from the vendor's institution, and a reason the institution re-derives
 *     itself from the registry or that order; anything else is refused (the coordinator records a cancellation);
 *   voidRecord - a coordinator cancellation the originator executes for a record it cleared, never one with an
 *     executed consented payment;
 *   noteOrder - accepted only as the registered vendor agent's signed, unexpired v2 order (F7), once per order id.
 * Administrative commands need the separate institution operator credential, which the coordinator profile never
 * receives: setAgentStatus (freeze / unfreeze / revoke), unrestricted voidRecord / anchorRefusal, operator noteOrder.
 * Policy and identity/key changes are not online commands at all: they are offline profile changes plus the
 * institution admin wallet's on-chain registry update (ops:rotate, docs/release/DEPLOYMENT.md).
 */
export const ORCHESTRATION_COMMANDS = [
  "sessionFor",
  "clear",
  "consentPayment",
  "countersignSettlement",
  "settle",
  "anchorRefusal",
  "voidRecord",
  "noteOrder",
] as const;
export const ADMINISTRATIVE_COMMANDS = ["setAgentStatus", "voidRecord", "anchorRefusal", "noteOrder"] as const;

export type InstitutionCredentials = {
  coordinatorToken: string;
  /** Absent for a profile written before authority separation: administration is then disabled. */
  operatorToken?: string;
};

const bearer = (header: string | undefined, token: string) => {
  const expected = Buffer.from(`Bearer ${token}`);
  const got = Buffer.from(header ?? "");
  return got.length === expected.length && timingSafeEqual(got, expected);
};

/** A standalone institution. It receives only this institution's signing/encryption credentials and public peer data. */
export async function startInstitution(
  ctx: InstitutionContext,
  id: InstitutionId,
  credentials: InstitutionCredentials,
  port: number,
  loadedSecretNames: string[],
) {
  const { coordinatorToken, operatorToken } = credentials;
  if (coordinatorToken.length < 16)
    throw new Error("institution coordinator credential must contain at least 16 characters");
  if (operatorToken !== undefined && (operatorToken.length < 32 || operatorToken === coordinatorToken))
    throw new Error(
      "institution operator credential must have at least 32 characters and differ from the coordinator's",
    );
  const node = new ComplianceNode(ctx, INSTITUTIONS[id]);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.get("/health", (_req, res) =>
    res.json({
      institution: id,
      pid: process.pid,
      signer: ctx.signer.address,
      loadedSecretNames,
      policy: ctx.policy,
      administration: operatorToken
        ? "institution operator credential (separate from the coordinator)"
        : "disabled: profile has no OPERATOR_TOKEN (regenerate profiles or run ops:rotate institution-operator-token)",
    }),
  );
  app.use(`/a2a/institutions/${id}`, node.router());
  const respond = async (res: express.Response, run: () => Promise<unknown>) => {
    try {
      res.type("application/json").send(toJson((await run()) ?? null));
    } catch (error) {
      // A policy veto carries the institution's own signed decision (F8); every other refusal stays opaque.
      if (error instanceof InstitutionVeto)
        return res
          .status(409)
          .type("application/json")
          .send(toJson({ error: "institution veto", decision: error.decision }));
      res.status(409).json({ error: "institution command refused" });
    }
  };

  app.post("/commands", async (req, res) => {
    if (!bearer(req.headers.authorization, coordinatorToken))
      return res.status(401).json({ error: "institution coordinator credential required" });
    const { method, args } = req.body ?? {};
    if (!Array.isArray(args)) return res.status(400).json({ error: "command arguments required" });
    if (!(ORCHESTRATION_COMMANDS as readonly string[]).includes(method))
      return res
        .status(403)
        .json({ error: "not an orchestration command; the coordinator has no administrative authority" });
    await respond(res, async () => {
      switch (method as (typeof ORCHESTRATION_COMMANDS)[number]) {
        case "noteOrder":
          return node.noteOrder(
            String(args[0]),
            args[1] as Parameters<typeof node.noteOrder>[1],
            args[2] as Hex,
            args[3] === undefined ? undefined : String(args[3]),
          );
        case "sessionFor":
          return node.sessionFor(...(args as Parameters<typeof node.sessionFor>));
        case "clear": {
          const steps: unknown[] = [];
          const clearance = await node.clear({
            ...args[0],
            maxPerPaymentUsd6: BigInt(args[0].maxPerPaymentUsd6),
            onStep: (step, detail, data) => steps.push({ step, detail, data }),
          });
          return { clearance, steps };
        }
        case "anchorRefusal":
          return node.anchorRefusal(...(args as Parameters<typeof node.anchorRefusal>));
        case "settle":
          return node.settle(args[0], args[1], args[2], BigInt(args[3]), args[4], args[5]);
        case "countersignSettlement":
          return node.countersignSettlement(args[0], args[1], BigInt(args[2]), args[3]);
        case "voidRecord":
          return node.voidRecord(...(args as Parameters<typeof node.voidRecord>));
        case "consentPayment": {
          const prepared = { ...args[1], quoteExpiresAt: new Date(args[1].quoteExpiresAt) } as PreparedPayment;
          return node.consentPayment(String(args[0]) as Hex, prepared);
        }
      }
    });
  });

  app.post("/admin/commands", async (req, res) => {
    if (bearer(req.headers.authorization, coordinatorToken))
      return res.status(403).json({ error: "the coordinator credential has no administrative authority" });
    if (!operatorToken)
      return res.status(403).json({
        error:
          "institution administration disabled: this profile has no OPERATOR_TOKEN (regenerate profiles or run ops:rotate institution-operator-token)",
      });
    if (!bearer(req.headers.authorization, operatorToken))
      return res.status(401).json({ error: "institution operator credential required" });
    const { method, args } = req.body ?? {};
    if (!Array.isArray(args)) return res.status(400).json({ error: "command arguments required" });
    if (!(ADMINISTRATIVE_COMMANDS as readonly string[]).includes(method))
      return res.status(400).json({ error: "unsupported administrative command" });
    await respond(res, async () => {
      switch (method as (typeof ADMINISTRATIVE_COMMANDS)[number]) {
        case "setAgentStatus":
          return node.setAgentStatus(...(args as Parameters<typeof node.setAgentStatus>));
        case "voidRecord":
          return node.voidRecordAsOperator(...(args as Parameters<typeof node.voidRecordAsOperator>));
        case "anchorRefusal":
          return node.anchorRefusalAsOperator(...(args as Parameters<typeof node.anchorRefusalAsOperator>));
        case "noteOrder":
          return node.noteOrderAsOperator(...(args as Parameters<typeof node.noteOrderAsOperator>));
      }
    });
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actualPort = (server.address() as AddressInfo).port;
  return { node, server, port: actualPort, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
