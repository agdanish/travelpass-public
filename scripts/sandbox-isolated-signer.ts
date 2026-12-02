/**
 * OFFLINE EXPERIMENT ONLY. This is not wired into the payment flow or a live signer.
 * It generates an ephemeral random key, accepts no externally supplied private key,
 * permits only anvil chain 31337 and performs no network or submission operations.
 * FD 3 represents an owner-controlled channel in the test harness; same-user OS
 * processes and their channels are not a security boundary against the host owner.
 */

import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import {
  authorityHash,
  authorityScopeHash,
  canonicalHash,
  checkAuthority,
  type PreparationProof,
  parseUsd,
  recoverPaymentConsentSigner,
  type SignedAgentAuthority,
  type SignedPaymentConsent,
  sameAddress,
  validEip3009SigningSchema,
} from "@travelpass/core";
import { signReturnedTypedData, toSignable } from "@travelpass/hsp";
import { type Address, type Hex, hashTypedData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

type OwnerConfig = {
  type: "configure";
  principal: Address;
  token: Address;
  ledger: Address;
  institutions: { id: Hex; signer: Address; policyHash: Hex }[];
  recordId: Hex;
  attestationDigest: Hex;
  recipient: Address;
};
type Request = {
  id: string;
  preparation: PreparationProof;
  authority: SignedAgentAuthority;
  scope: { purpose: string; originatorJurisdiction: string; beneficiaryJurisdiction: string };
  consents: SignedPaymentConsent[];
};
const payer = privateKeyToAccount(generatePrivateKey());
const db = new DatabaseSync(process.argv[2]);
db.exec("CREATE TABLE IF NOT EXISTS claims (nonce TEXT PRIMARY KEY, day TEXT NOT NULL, amount TEXT NOT NULL)");
let config: OwnerConfig | undefined;
const approvals = new Set<string>();
const send = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
const owner = createInterface({ input: createReadStream("", { fd: 3, autoClose: false }) });
owner.on("line", (line) => {
  try {
    const m = JSON.parse(line);
    if (m.type === "configure" && !config && m.institutions?.length === 2) config = m as OwnerConfig;
    else if (m.type === "approve" && /^0x[0-9a-f]{64}$/i.test(m.digest)) approvals.add(m.digest.toLowerCase());
    else throw new Error("invalid owner command");
    send({ ownerAccepted: m.type });
  } catch {
    send({ error: "owner command refused" });
  }
});

async function sign(request: Request) {
  const c = config;
  if (!c || sameAddress(c.institutions[0].signer, c.institutions[1].signer))
    throw new Error("independent owner configuration unavailable");
  const p = request.preparation;
  const e = p.eip712;
  const m = e.message;
  const now = new Date();
  const nowSeconds = BigInt(Math.floor(now.getTime() / 1000));
  if (
    !validEip3009SigningSchema(e) ||
    Number(e.domain.chainId) !== 31337 ||
    !sameAddress(String(e.domain.verifyingContract), c.token) ||
    !sameAddress(String(m.from), payer.address) ||
    !sameAddress(p.payer, payer.address) ||
    !sameAddress(String(m.to), c.recipient) ||
    !sameAddress(p.payTo, c.recipient) ||
    String(m.value) !== p.tokenTotalRaw ||
    BigInt(String(m.validAfter)) > nowSeconds ||
    BigInt(String(m.validBefore)) <= nowSeconds ||
    !Number.isFinite(Date.parse(p.quoteExpiresAt)) ||
    Date.parse(p.quoteExpiresAt) <= now.getTime() ||
    !/^0x[0-9a-f]{64}$/i.test(String(m.nonce))
  )
    throw new Error("payload rejected");
  const value = BigInt(p.tokenTotalRaw);
  if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("invalid debit");
  if (!sameAddress(request.authority.authority.principalSigner, c.principal)) throw new Error("principal mismatch");
  const digest = hashTypedData(toSignable(e));
  const binding = canonicalHash(p);
  const scopeHash = authorityScopeHash(request.scope);
  if (request.consents.length !== 2 || new Set(c.institutions.map((i) => i.id)).size !== 2)
    throw new Error("two independent institutions required");
  for (const inst of c.institutions) {
    const match = request.consents.filter((s) => s.institutionId === inst.id);
    const s = match[0];
    if (
      match.length !== 1 ||
      !("version" in s) ||
      s.version !== 2 ||
      s.scopeHash !== scopeHash ||
      s.recordId !== c.recordId ||
      s.attestationDigest !== c.attestationDigest ||
      s.preparationHash !== binding ||
      s.signingDigest !== digest ||
      s.authorityHash !== authorityHash(request.authority, null) ||
      s.policyHash !== inst.policyHash ||
      BigInt(s.expiresAt) <= nowSeconds ||
      !sameAddress(await recoverPaymentConsentSigner(s, 31337, c.ledger), inst.signer)
    )
      throw new Error("institution consent refused");
  }
  const day = now.toISOString().slice(0, 10);
  db.exec("BEGIN IMMEDIATE");
  try {
    const rows = db.prepare("SELECT amount FROM claims WHERE day = ?").all(day) as { amount: string }[];
    const used = rows.reduce((sum, row) => sum + BigInt(row.amount), 0n);
    const authority = await checkAuthority(request.authority, {
      originatorAgent: payer.address,
      purpose: request.scope.purpose,
      amountUsd6: value,
      asset: { chainId: 31337, token: c.token },
      counterpartyJurisdictions: [request.scope.originatorJurisdiction, request.scope.beneficiaryJurisdiction],
      now,
      spentTodayUsd6: used,
      stepUp: null,
    });
    if (!authority.ok || value > parseUsd(request.authority.authority.dailyBudgetUsd))
      throw new Error("authority or budget refused");
    if (!approvals.delete(digest.toLowerCase())) throw new Error("owner approval missing");
    db.prepare("INSERT INTO claims VALUES (?, ?, ?)").run(String(m.nonce).toLowerCase(), day, value.toString());
    // Commit before signing: failure is conservative and the claim cannot be replayed.
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return signReturnedTypedData(payer, e);
}
let queue = Promise.resolve();
createInterface({ input: process.stdin }).on("line", (line) => {
  queue = queue.then(async () => {
    let request: Request;
    try {
      request = JSON.parse(line);
      const signature = await sign(request);
      send({ id: request.id, signature });
    } catch {
      send({ error: "signing refused" });
    }
  });
});
send({ ready: true, payer: payer.address, scope: "offline synthetic experiment" });
