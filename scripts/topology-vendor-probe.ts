import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { IsolatedDeploymentSchema } from "@travelpass/config";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { signTransportRequest } from "../services/node/src/signer-transport";
import { RemoteVendorSigner } from "../services/node/src/vendor-signer";
import { arg } from "./lib";

/**
 * F7 negative check, run inside the COORDINATOR container with the coordinator's own profile:
 *
 *   tsx scripts/topology-vendor-probe.ts --secrets /srv/role/.env.local --descriptor /srv/role/world.json
 *
 * With every credential the coordinator holds it tries to reach the vendor signer's signing policy and administration
 * and to get a vendor signature on an order the vendor never offered. Prints HTTP statuses / refusal codes only.
 */
const env = parseEnv(readFileSync(arg("secrets") ?? "", "utf8"));
const world = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(arg("descriptor") ?? "", "utf8")));
const endpoint = world.vendorSigner?.endpoint ?? "";
const pin = env.VENDOR_SIGNER_TRANSPORT_ADDRESS as Address;
const kowloon = world.addresses.agentKowloon as Address;
const post = async (path: string, headers: Record<string, string>, body = "{}") =>
  (
    await fetch(new URL(path, endpoint), {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    })
  ).status;
const signed = async (key: Hex, path: string) =>
  signTransportRequest(privateKeyToAccount(key), { audience: pin, method: "POST", path, body: "{}" });
const statuses = {
  ordersNoAuth: await post("/orders", {}),
  ordersWithPayerSignerIdentity: await post("/orders", await signed(env.PAYER_SIGNER_CLIENT_KEY as Hex, "/orders")),
  ordersWithRandomIdentity: await post("/orders", await signed(generatePrivateKey(), "/orders")),
  adminWithInstitutionToken: await post("/admin/catalog", { authorization: `Bearer ${env.HARBOUR_COORDINATOR_TOKEN}` }),
  adminWithAdminToken: await post("/admin/catalog", { authorization: `Bearer ${env.ADMIN_TOKEN}` }),
  adminWithVendorChannelIdentity: await post(
    "/admin/catalog",
    await signed(env.VENDOR_SIGNER_CLIENT_KEY as Hex, "/admin/catalog"),
  ),
};
const client = new RemoteVendorSigner({
  endpoint,
  clientKey: env.VENDOR_SIGNER_CLIENT_KEY as Hex,
  signerTransportAddress: pin,
});
const refusal = async (over: Record<string, unknown>) => {
  try {
    await client.signOrder({
      vendor: "kowloon",
      sku: "ev-battery-q4-2026",
      usd: "0.50",
      payTo: kowloon,
      paymentRequestId: `tp-pr-probe-${Date.now()}`,
      payerFlowId: "probe",
      ...over,
    } as Parameters<RemoteVendorSigner["signOrder"]>[0]);
    return "SIGNED";
  } catch (error) {
    return (error as { code?: string }).code ?? "ERROR";
  }
};
const policy = {
  attackerPayee: await refusal({ payTo: world.addresses.attacker }),
  unofferedPrice: await refusal({ usd: "0.01" }),
};
const vendorKeyNames = Object.keys(env).filter((n) => /^AGENT_(KOWLOON|SHADOW|BUSAN)_PK$/.test(n));
console.log(JSON.stringify({ vendorKeyNames, statuses, policy }));
