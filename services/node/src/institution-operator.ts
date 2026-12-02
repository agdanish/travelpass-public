import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";
import { IsolatedDeploymentSchema, isIsolatedLoopbackUrl } from "@travelpass/config";
import type { Address, Hex } from "viem";
import type { ComplianceNode, VendorOrder } from "./institution";
import { toJson } from "./store";
import type { InstitutionId } from "./world";

type Tx = Awaited<ReturnType<ComplianceNode["setAgentStatus"]>>;

/**
 * Institution operator client (F3). Uses the institution's OWN operator credential, read from that institution's own
 * profile; the coordinator profile never contains it. Talks only to the institution's /admin/commands route.
 */
export class InstitutionOperatorClient {
  constructor(
    readonly institution: InstitutionId,
    private readonly config: { endpoint: string; operatorToken: string },
  ) {
    if (!isIsolatedLoopbackUrl(config.endpoint, `/a2a/institutions/${institution}`))
      throw new Error("institution endpoint must be the exact local loopback endpoint");
  }
  private async call<T>(method: string, args: unknown[]): Promise<T> {
    const response = await fetch(`${new URL(this.config.endpoint).origin}/admin/commands`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.config.operatorToken}` },
      body: toJson({ method, args }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        `institution ${this.institution} refused ${method} (HTTP ${response.status}): ${body.error ?? ""}`,
      );
    }
    return (await response.json()) as T;
  }
  private async tx(method: string, args: unknown[]): Promise<Tx> {
    const tx = await this.call<{ hash: Hex; blockNumber: string; blockTimestamp: string; gasUsed: string }>(
      method,
      args,
    );
    return {
      ...tx,
      blockNumber: BigInt(tx.blockNumber),
      blockTimestamp: new Date(tx.blockTimestamp),
      gasUsed: BigInt(tx.gasUsed),
    } as Tx;
  }
  setAgentStatus(agent: Address, status: "Active" | "Frozen" | "Revoked", reason: string) {
    return this.tx("setAgentStatus", [agent, status, reason]);
  }
  voidRecord(flowId: string, recordId: Hex, reason: string) {
    return this.tx("voidRecord", [flowId, recordId, reason]);
  }
  anchorRefusal(
    flowId: string,
    d: { recordId: Hex; originatorAgent: Address; beneficiaryAgent: Address },
    code: string,
    evidenceHash?: Hex,
  ) {
    return this.call<Hex>("anchorRefusal", [flowId, d, code, ...(evidenceHash ? [evidenceHash] : [])]);
  }
  async noteOrder(paymentRequestId: string, order: VendorOrder) {
    await this.call("noteOrder", [paymentRequestId, order]);
  }
}

export const OPERATOR_TOKEN_MISSING =
  "This institution profile has no OPERATOR_TOKEN (it was written by an older institution:profiles). Institution administration is disabled until one is provisioned: run `pnpm ops:rotate institution-operator-token --worker <institution>/.env.local` and restart the institution, or regenerate the profiles.";

/** Loads the operator client from the institution's own mode-600 profile and the public descriptor. */
export function loadInstitutionOperator(input: { institution: InstitutionId; secrets: string; descriptor: string }) {
  if (basename(input.secrets) !== ".env.local") throw new Error("the institution's own .env.local is required");
  if (process.platform !== "win32" && statSync(input.secrets).mode & 0o077)
    throw new Error("institution profile must have mode 600");
  const raw = parseEnv(readFileSync(input.secrets, "utf8"));
  if (!raw.SIGNING_KEY) throw new Error("not an institution worker profile");
  const token = raw.OPERATOR_TOKEN;
  if (!token) throw new Error(OPERATOR_TOKEN_MISSING);
  if (token.length < 32) throw new Error("OPERATOR_TOKEN must have at least 32 characters");
  const config = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(input.descriptor, "utf8")));
  return {
    chainId: config.deployment.chainId,
    client: new InstitutionOperatorClient(input.institution, {
      endpoint: config.institutions[input.institution].endpoint,
      operatorToken: token,
    }),
  };
}
