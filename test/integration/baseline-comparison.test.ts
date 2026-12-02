import { describe, expect, it } from "vitest";
import { runExperiment } from "../../scripts/lib/baseline-experiment";
import { startIsolatedSandbox } from "../../scripts/lib/isolated-sandbox";

/**
 * Regression for the directive §6 paired experiment (full run: `pnpm compare:baseline`). Same mock HSP rail, token,
 * vendor and order for both arms; outcomes observed. Local anvil only.
 */
describe("documented baseline HSP agent versus TravelPass (paired, observed)", () => {
  it("legitimate payment settles in both arms; a post-approval recipient substitution pays the attacker only in the baseline", async () => {
    const rows = await runExperiment(
      (over) => startIsolatedSandbox(over ?? {}),
      ["legitimate", "recipient-substitution", "anchor-failure-after-confirmation"],
    );
    const [legit, substitution, anchor] = rows;
    expect(legit?.baseline.outcome).toBe("settled");
    expect(legit?.travelpass.outcome).toBe("settled");
    expect(legit?.baseline.payeeReceivedRaw).toBe(legit?.travelpass.payeeReceivedRaw);
    // Baseline: HSP rejects the mismatched signature, but the leaked EIP-3009 authorization executes on the token.
    expect(substitution?.baseline.signatureIssued).toBe(true);
    expect(substitution?.baseline.outcome).toBe("hsp-refused-after-signing");
    expect(substitution?.baseline.leakedAuthorization).toBe("executed-on-token");
    expect(BigInt(substitution?.baseline.attackerReceivedRaw ?? "0")).toBeGreaterThan(0n);
    // A careful baseline that re-checks the signed fields also refuses before signing: credit where it is due.
    expect(substitution?.baselineCareful.outcome).toBe("refused-by-baseline-checks");
    expect(substitution?.baselineCareful.signatureIssued).toBe(false);
    // TravelPass: refused before any signature exists; nothing moves.
    expect(substitution?.travelpass.outcome).toBe("refused-before-signing");
    expect(substitution?.travelpass.signatureIssued).toBe(false);
    expect(substitution?.travelpass.attackerReceivedRaw).toBe("0");
    // Anchor failure after confirmation: the baseline leaves no institutional record; TravelPass recovers it.
    expect(anchor?.baseline.institutionalRecord).toBeNull();
    expect(anchor?.travelpass.outcome).toBe("settled-anchor-recovered");
    expect(anchor?.travelpass.institutionalRecord).toBe("Settled");
  }, 600_000);

  it("new rows: token substitution, quote expiry, authorization replay, regulator deny, proof tampering", async () => {
    const rows = await runExperiment(
      (over) => startIsolatedSandbox(over ?? {}),
      ["token-substitution", "quote-expiry", "authorization-replay", "regulator-deny", "proof-tampering"],
    );
    const [token, expiry, replay, deny, tamper] = rows;
    // Token substitution: the minimal baseline signs; HSP refuses; the authorization executes on the look-alike token.
    expect(token?.baseline.signatureIssued).toBe(true);
    expect(token?.baseline.outcome).toBe("hsp-refused-after-signing");
    expect(token?.baseline.leakedAuthorization).toBe("executed-on-token");
    expect(BigInt(token?.baseline.substituteTokenMovedRaw ?? "0")).toBeGreaterThan(0n);
    expect(token?.baselineCareful.outcome).toBe("refused-by-baseline-checks");
    expect(token?.baselineCareful.substituteTokenMovedRaw).toBe("0");
    expect(token?.travelpass.outcome).toBe("refused-before-signing");
    expect(token?.travelpass.substituteTokenMovedRaw).toBe("0");
    // Quote expiry during the pre-sign approval: the minimal baseline signs the expired quote (HSP 30043) and the
    // still-valid EIP-3009 authorization executes outside HSP; careful and TravelPass re-quote and settle once.
    expect(expiry?.baseline.outcome).toBe("hsp-refused-after-signing");
    expect(expiry?.baseline.detail).toContain("30043");
    expect(expiry?.baseline.leakedAuthorization).toBe("executed-on-token");
    for (const arm of [expiry?.baselineCareful, expiry?.travelpass]) {
      expect(arm?.outcome).toBe("settled");
      expect(arm?.prepareCalls).toBe(2);
      expect(arm?.leakedAuthorization).toBe("none");
      expect(arm?.payeeReceivedRaw).toBe(expiry?.baseline.payeeReceivedRaw);
    }
    // Authorization replay: refused by HSP and by the token nonce in every arm (shared, not a TravelPass advantage).
    for (const arm of [replay?.baseline, replay?.baselineCareful, replay?.travelpass]) {
      expect(arm?.outcome).toBe("settled");
      expect(arm?.replay?.refused).toBe(true);
      expect(arm?.payeeReceivedRaw).toBe(replay?.travelpass.payeeReceivedRaw);
    }
    // Regulator deny: the baselines have no mechanism (flagged, outcome reported as is); TravelPass refuses before signing.
    expect(deny?.baseline.applicability).toMatch(/^no-mechanism/);
    expect(deny?.baseline.outcome).toBe("settled");
    expect(deny?.travelpass.outcome).toBe("refused-before-signing");
    expect(deny?.travelpass.detail).toContain("AGENT_FROZEN");
    // Proof tampering: payment facts are re-verifiable on-chain in every arm; only TravelPass has institutional evidence.
    for (const arm of [tamper?.baseline, tamper?.baselineCareful, tamper?.travelpass])
      expect(arm?.tamper?.paymentFactTamperDetected).toBe(true);
    expect(tamper?.baseline.tamper?.institutionalTamperDetected).toBeNull();
    expect(tamper?.travelpass.tamper?.institutionalTamperDetected).toBe(true);
  }, 900_000);
});
