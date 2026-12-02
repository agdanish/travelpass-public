import { recoverTypedDataAddress } from "viem";
import { describe, expect, it } from "vitest";
import { attacker, procurement } from "../../core/test/fixtures";
import { signReturnedTypedData, toSignable } from "../src/signing";

describe("payer key trust boundary (negative security demonstration)", () => {
  it("a key holder can sign a substituted recipient without a clearance or consent", async () => {
    // Synthetic typed data only. No gateway, RPC, transaction, or real key is used.
    // This passing test demonstrates an attack, not a protective security control.
    const payload = {
      domain: {
        name: "Example Token",
        version: "1",
        chainId: 31337,
        verifyingContract: "0x1111111111111111111111111111111111111111",
      },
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
        from: procurement.address,
        to: attacker.address,
        value: "1000000",
        validAfter: "0",
        validBefore: "9999999999",
        nonce: `0x${"01".repeat(32)}`,
      },
    };

    // A compromised coordinator holding the payer key can call the primitive directly,
    // bypassing the orchestration guard and both institutions' vetoes.
    const signature = await signReturnedTypedData(procurement, payload);
    const recovered = await recoverTypedDataAddress({ ...toSignable(payload), signature } as Parameters<
      typeof recoverTypedDataAddress
    >[0]);
    expect(recovered.toLowerCase()).toBe(procurement.address.toLowerCase());
    expect(payload.message.to.toLowerCase()).toBe(attacker.address.toLowerCase());
  });
});
