import { isIsolatedLoopbackUrl } from "@travelpass/config";
import { attestationFromJson } from "@travelpass/core";
import type { PreparedPayment } from "@travelpass/hsp";
import express from "express";
import type { Hex } from "viem";
import type { InstitutionDecision } from "./decision-provenance";
import { type Clearance, type ComplianceNode, InstitutionVeto } from "./institution";
import { toJson } from "./store";

export type InstitutionService = Pick<
  ComplianceNode,
  | "def"
  | "url"
  | "card"
  | "router"
  | "noteOrder"
  | "clear"
  | "anchorRefusal"
  | "settle"
  | "voidRecord"
  | "setAgentStatus"
  | "sessionFor"
  | "consentPayment"
  | "countersignSettlement"
>;
export type RemoteInstitutionConfig = { endpoint: string; coordinatorToken: string };

/** An administrative command was requested through the coordinator, which holds no institution operator credential. */
export class AdministrativeCommandRefused extends Error {
  constructor(command: string, institution: string) {
    super(
      `${command} is an institution administrative command: the coordinator holds no ${institution} operator credential; use pnpm institution:admin with that institution's own profile`,
    );
  }
}

/** Authenticated coordinator client; contains no institution signing or decryption key. */
export class RemoteInstitution implements InstitutionService {
  constructor(
    readonly def: ComplianceNode["def"],
    private readonly config: RemoteInstitutionConfig,
  ) {
    if (!isIsolatedLoopbackUrl(config.endpoint, `/a2a/institutions/${def.id}`))
      throw new Error("institution command endpoint must be the exact local loopback endpoint");
  }
  get url() {
    return this.config.endpoint;
  }
  private async call<T>(method: string, args: unknown[]): Promise<T> {
    const response = await fetch(`${new URL(this.url).origin}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.config.coordinatorToken}` },
      body: toJson({ method, args }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (!response.ok) {
      const message = `institution ${this.def.id} refused ${method} (HTTP ${response.status})`;
      // A veto carries the institution's own signed decision; the flow verifies it before attributing anything.
      const body = (await response.json().catch(() => null)) as { decision?: InstitutionDecision } | null;
      if (response.status === 409 && body?.decision) throw new InstitutionVeto(message, body.decision);
      throw new Error(message);
    }
    return (await response.json()) as T;
  }
  card(): ReturnType<ComplianceNode["card"]> {
    throw new Error("fetch the isolated institution Agent Card directly");
  }
  router() {
    const router = express.Router();
    router.use((_req, res) =>
      res.status(503).json({ error: "institution runs at its separately configured endpoint" }),
    );
    return router;
  }
  async noteOrder(...args: Parameters<ComplianceNode["noteOrder"]>) {
    await this.call("noteOrder", args);
  }
  async clear(input: Parameters<ComplianceNode["clear"]>[0]): Promise<Clearance> {
    const { onStep, ...request } = input;
    type Step = { step: Parameters<typeof onStep>[0]; detail: string; data?: Record<string, unknown> };
    const result = await this.call<{ clearance: Record<string, unknown>; steps: Step[] }>("clear", [request]);
    for (const step of result.steps) onStep(step.step, step.detail, step.data);
    const c = result.clearance;
    if (c.ok)
      return {
        ...c,
        attestation: attestationFromJson(c.attestation),
        blockTime: new Date(String(c.blockTime)),
      } as Extract<Clearance, { ok: true }>;
    return c as Extract<Clearance, { ok: false }>;
  }
  async anchorRefusal(...args: Parameters<ComplianceNode["anchorRefusal"]>) {
    return this.call<Awaited<ReturnType<ComplianceNode["anchorRefusal"]>>>("anchorRefusal", args);
  }
  async settle(...args: Parameters<ComplianceNode["settle"]>) {
    return this.tx("settle", args);
  }
  async voidRecord(...args: Parameters<ComplianceNode["voidRecord"]>) {
    return this.tx("voidRecord", args);
  }
  async setAgentStatus(
    ..._args: Parameters<ComplianceNode["setAgentStatus"]>
  ): ReturnType<ComplianceNode["setAgentStatus"]> {
    throw new AdministrativeCommandRefused("setAgentStatus", this.def.id);
  }
  private async tx(method: string, args: unknown[]) {
    const tx = await this.call<{ hash: Hex; blockNumber: string; blockTimestamp: string; gasUsed: string }>(
      method,
      args,
    );
    return {
      ...tx,
      blockNumber: BigInt(tx.blockNumber),
      blockTimestamp: new Date(tx.blockTimestamp),
      gasUsed: BigInt(tx.gasUsed),
    };
  }
  async sessionFor(...args: Parameters<ComplianceNode["sessionFor"]>) {
    return this.call<Awaited<ReturnType<ComplianceNode["sessionFor"]>>>("sessionFor", args);
  }
  async countersignSettlement(...args: Parameters<ComplianceNode["countersignSettlement"]>) {
    return this.call<Awaited<ReturnType<ComplianceNode["countersignSettlement"]>>>("countersignSettlement", args);
  }
  async consentPayment(recordId: Hex, prepared: PreparedPayment) {
    return this.call<Awaited<ReturnType<ComplianceNode["consentPayment"]>>>("consentPayment", [recordId, prepared]);
  }
}
