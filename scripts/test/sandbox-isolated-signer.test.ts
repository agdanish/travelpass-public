import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { authorityHash, authorityScopeHash, canonicalHash, signAuthority, signPaymentConsent } from "@travelpass/core";
import { toSignable } from "@travelpass/hsp";
import { hashTypedData, recoverTypedDataAddress } from "viem";
import { describe, expect, it } from "vitest";
import { acct, mandate, principal } from "../../packages/core/test/fixtures";

describe("sandbox isolated signer experiment", () => {
  it("requires the separate owner channel, both exact consents and a one-use budget claim", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tp-signer-"));
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/sandbox-isolated-signer.ts", join(dir, "budget.db")],
      {
        stdio: ["pipe", "pipe", "pipe", "pipe"],
      },
    );
    const owner = child.stdio[3];
    if (!owner || !("write" in owner)) throw new Error("owner pipe unavailable");
    const lines = createInterface({ input: child.stdout });
    const received: unknown[] = [];
    const waiters: ((value: any) => void)[] = [];
    lines.on("line", (line) => {
      const value = JSON.parse(line);
      const waiter = waiters.shift();
      if (waiter) waiter(value);
      else received.push(value);
    });
    const next = () =>
      new Promise<any>((resolve) => {
        if (received.length) resolve(received.shift());
        else waiters.push(resolve);
      });
    const sendOwner = async (value: unknown) => {
      owner.write(`${JSON.stringify(value)}\n`);
      return next();
    };
    const requestSign = async (value: unknown) => {
      child.stdin.write(`${JSON.stringify(value)}\n`);
      return next();
    };
    try {
      const ready = await next();
      expect(ready.ready).toBe(true);
      const payer = ready.payer;
      const token = acct("synthetic-token").address;
      const ledger = acct("synthetic-ledger").address;
      const recipient = acct("synthetic-recipient").address;
      const kr = acct("sandbox-signer-kr");
      const hk = acct("sandbox-signer-hk");
      const institutions = [kr, hk].map((a, n) => ({
        id: canonicalHash(`institution-${n}`),
        signer: a.address,
        policyHash: canonicalHash(`policy-${n}`),
      }));
      const recordId = canonicalHash("synthetic-record");
      const attestationDigest = canonicalHash("synthetic-attestation");
      expect(
        (
          await sendOwner({
            type: "configure",
            principal: principal.address,
            token,
            ledger,
            institutions,
            recordId,
            attestationDigest,
            recipient,
          })
        ).ownerAccepted,
      ).toBe("configure");
      const now = Date.now();
      const authority = await signAuthority(
        principal,
        mandate({
          agent: payer,
          dailyBudgetUsd: "0.75",
          assets: [{ chainId: 31337, token }],
          validFrom: new Date(now - 60000).toISOString(),
          expiresAt: new Date(now + 600000).toISOString(),
        }),
      );
      const preparation = {
        eip712: {
          domain: { name: "Synthetic", version: "1", chainId: 31337, verifyingContract: token },
          types: {
            TransferWithAuthorization: [
              { name: "from", type: "address" },
              { name: "to", type: "address" },
              { name: "value", type: "uint256" },
              { name: "validAfter", type: "uint256" },
              { name: "validBefore", type: "uint256" },
              { name: "nonce", type: "bytes32" },
            ],
          },
          primaryType: "TransferWithAuthorization",
          message: {
            from: payer,
            to: recipient,
            value: "500000",
            validAfter: "0",
            validBefore: String(Math.floor(now / 1000) + 300),
            nonce: canonicalHash("nonce"),
          },
        },
        quoteExpiresAt: new Date(now + 300000).toISOString(),
        tokenTotalRaw: "500000",
        payTo: recipient,
        payer,
        cartHash: "synthetic",
        paymentPayloadHash: canonicalHash("payload"),
        paymentMandateContentsHash: canonicalHash("mandate"),
      };
      const scope = { purpose: "dataset", originatorJurisdiction: "KR", beneficiaryJurisdiction: "HK" };
      const digest = hashTypedData(toSignable(preparation.eip712));
      const consents = await Promise.all(
        [kr, hk].map((account, n) =>
          signPaymentConsent(
            account,
            {
              version: 2,
              scopeHash: authorityScopeHash(scope),
              recordId,
              attestationDigest,
              preparationHash: canonicalHash(preparation),
              signingDigest: digest,
              authorityHash: authorityHash(authority, null),
              institutionId: institutions[n].id,
              policyHash: institutions[n].policyHash,
              expiresAt: String(Math.floor(now / 1000) + 300),
            },
            31337,
            ledger,
          ),
        ),
      );
      const request = { id: "synthetic-request", preparation, authority, scope, consents };
      expect((await requestSign(request)).error).toBe("signing refused");
      expect((await requestSign({ type: "approve", digest })).error).toBe("signing refused");
      await sendOwner({ type: "approve", digest });
      expect((await requestSign({ ...request, consents: [consents[0]] })).error).toBe("signing refused");
      expect(
        (
          await requestSign({
            ...request,
            preparation: {
              ...preparation,
              eip712: { ...preparation.eip712, message: { ...preparation.eip712.message, to: hk.address } },
            },
          })
        ).error,
      ).toBe("signing refused");
      const signed = await requestSign(request);
      expect(
        await recoverTypedDataAddress({ ...toSignable(preparation.eip712), signature: signed.signature } as Parameters<
          typeof recoverTypedDataAddress
        >[0]),
      ).toBe(payer);
      await sendOwner({ type: "approve", digest });
      expect((await requestSign(request)).error).toBe("signing refused");
      const secondPreparation = {
        ...preparation,
        eip712: {
          ...preparation.eip712,
          message: { ...preparation.eip712.message, nonce: canonicalHash("second-nonce") },
        },
      };
      const secondDigest = hashTypedData(toSignable(secondPreparation.eip712));
      const secondConsents = await Promise.all(
        [kr, hk].map((account, n) =>
          signPaymentConsent(
            account,
            {
              version: 2,
              scopeHash: authorityScopeHash(scope),
              recordId,
              attestationDigest,
              preparationHash: canonicalHash(secondPreparation),
              signingDigest: secondDigest,
              authorityHash: authorityHash(authority, null),
              institutionId: institutions[n].id,
              policyHash: institutions[n].policyHash,
              expiresAt: String(Math.floor(now / 1000) + 300),
            },
            31337,
            ledger,
          ),
        ),
      );
      await sendOwner({ type: "approve", digest: secondDigest });
      expect((await requestSign({ ...request, preparation: secondPreparation, consents: secondConsents })).error).toBe(
        "signing refused",
      );
    } finally {
      const stopped = new Promise<void>((resolve) => child.once("close", () => resolve()));
      child.kill();
      lines.close();
      await stopped;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
