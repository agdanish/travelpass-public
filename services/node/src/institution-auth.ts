import { randomUUID } from "node:crypto";
import { canonicalHash, sameAddress } from "@travelpass/core";
import { type Hex, recoverMessageAddress } from "viem";
import type { InstitutionContext } from "./institution-context";
import { INSTITUTIONS, type InstitutionId } from "./world";

type Auth = { from: InstitutionId; to: InstitutionId; nonce: string; expiresAt: number; signature: Hex };
function digest(ctx: InstitutionContext, auth: Omit<Auth, "signature">, metadata: Record<string, unknown>) {
  return canonicalHash({
    protocol: "travelpass/institution-request/v1",
    registry: ctx.ledger.deployment.registry,
    chainId: ctx.ledger.chainId,
    ...auth,
    payloadHash: canonicalHash(metadata),
  });
}
export async function authenticatedMetadata(
  ctx: InstitutionContext,
  from: InstitutionId,
  to: InstitutionId,
  metadata: Record<string, unknown>,
) {
  const auth = { from, to, nonce: randomUUID(), expiresAt: Math.floor(ctx.now().getTime() / 1000) + 60 };
  return {
    ...metadata,
    "travelpass.auth": {
      ...auth,
      signature: await ctx.signer.signMessage({ message: { raw: digest(ctx, auth, metadata) } }),
    },
  };
}
export async function verifyInstitutionMetadata(
  ctx: InstitutionContext,
  self: InstitutionId,
  metadata: Record<string, unknown>,
): Promise<InstitutionId> {
  const { "travelpass.auth": raw, ...payload } = metadata;
  const a = raw as Auth | undefined;
  const now = Math.floor(ctx.now().getTime() / 1000);
  if (
    !a ||
    !INSTITUTIONS[a.from] ||
    a.to !== self ||
    !/^[a-zA-Z0-9-]{16,64}$/.test(a.nonce) ||
    !Number.isSafeInteger(a.expiresAt) ||
    a.expiresAt <= now ||
    a.expiresAt > now + 60
  )
    throw new Error("institution request authentication required or expired");
  const peer = await ctx.ledger.registry.getInstitution(a.from);
  if (peer?.status !== "Active") throw new Error("institution peer is inactive");
  const sender = await recoverMessageAddress({
    message: { raw: digest(ctx, { from: a.from, to: a.to, nonce: a.nonce, expiresAt: a.expiresAt }, payload) },
    signature: a.signature,
  });
  if (!sameAddress(sender, peer.signer)) throw new Error("institution request signer mismatch");
  if (
    !ctx.store.useNonce(
      `institution-request:${a.from}:${a.nonce}`,
      String((payload["travelpass.tr.payload"] as { recordId?: string })?.recordId ?? "transport"),
    )
  )
    throw new Error("institution request replay");
  return a.from;
}
