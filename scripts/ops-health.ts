import { readFileSync } from "node:fs";
import { publicClientFor } from "@travelpass/chain";
import { IsolatedDeploymentSchema } from "@travelpass/config";
import { arg } from "./lib";

/**
 * Aggregated health/readiness for the isolated topology, read-only:
 *
 *   pnpm ops:health --descriptor <world.json> [--only coordinator,HANGANG-KR,HARBOUR-HK,payer-signer,vendor-signer,ledger-rpc]
 *
 * Reads each service's /health at the endpoints the public descriptor names (on the live host: the loopback
 * defaults; in the compose topology: run it in the coordinator container, the one role linked to every service).
 * Reports pid, identity and readiness facts only. Exit code 1 if any selected component is down or not ready.
 */
type Row = { component: string; ok: boolean; detail: Record<string, unknown> | string };

async function getJson(url: URL) {
  const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

const descriptor = IsolatedDeploymentSchema.parse(JSON.parse(readFileSync(arg("descriptor") ?? "", "utf8")));
const only = arg("only")?.split(",");
const want = (c: string) => !only || only.includes(c);
const rows: Row[] = [];
const probe = async (
  component: string,
  url: string,
  ready: (b: Record<string, unknown>) => Record<string, unknown> & { ok: boolean },
) => {
  if (!want(component)) return;
  try {
    const { status, body } = await getJson(new URL("/health", url));
    const facts = ready(body);
    rows.push({ component, ok: status === 200 && facts.ok, detail: { status, ...facts } });
  } catch {
    rows.push({ component, ok: false, detail: "unreachable" });
  }
};
await probe("coordinator", descriptor.coordinatorUrl, (b) => ({
  ok: b.ok === true && (b.hsp as { ok?: boolean } | undefined)?.ok !== false,
  mode: b.mode,
  hspMode: b.hspMode,
  approvalMode: b.approvalMode,
  hspOk: (b.hsp as { ok?: boolean } | undefined)?.ok ?? null,
}));
for (const id of ["HANGANG-KR", "HARBOUR-HK"] as const)
  await probe(id, new URL(descriptor.institutions[id].endpoint).origin, (b) => ({
    ok: b.institution === id && typeof b.signer === "string",
    pid: b.pid,
    signer: b.signer,
    policy: (b.policy as { version?: string } | undefined)?.version,
  }));
if (descriptor.payerSigner)
  await probe("payer-signer", descriptor.payerSigner.endpoint, (b) => ({
    ok: b.service === "payer-signer" && typeof b.payer === "string",
    pid: b.pid,
    payer: b.payer,
    issuedSignatures: b.issuedSignatures,
    spentTodayRaw: b.spentTodayRaw,
  }));
if (descriptor.vendorSigner)
  await probe("vendor-signer", descriptor.vendorSigner.endpoint, (b) => ({
    ok: b.service === "vendor-signer" && typeof b.vendors === "object",
    pid: b.pid,
    vendors: b.vendors,
    signedOrders: b.signedOrders,
  }));
if (want("ledger-rpc")) {
  try {
    const id = await publicClientFor(descriptor.deployment.chainId, descriptor.ledgerRpcUrl).getChainId();
    rows.push({ component: "ledger-rpc", ok: id === descriptor.deployment.chainId, detail: { chainId: id } });
  } catch {
    rows.push({ component: "ledger-rpc", ok: false, detail: "unreachable" });
  }
}
const ok = rows.length > 0 && rows.every((r) => r.ok);
console.log(JSON.stringify({ ok, components: rows }, null, 2));
if (!ok) process.exitCode = 1;
