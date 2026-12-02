import { arg } from "./lib";
import {
  type CoordinatorToken,
  migrateVendorSigner,
  rotateCoordinatorTokens,
  rotateInstitutionCommandToken,
  rotateInstitutionOperatorToken,
  stageInstitutionSigningKey,
} from "./lib/rotate";

/**
 * Credential rotation (offline; never writes chain state, never prints a value):
 *
 *   pnpm ops:rotate coordinator-tokens --coordinator <coord>/.env.local --names APPROVER_TOKEN,ADMIN_TOKEN \
 *       [--owner-token <owner>/coordinator-approver/.env.local]
 *   pnpm ops:rotate institution-token --institution HANGANG-KR --coordinator <coord>/.env.local --worker <kr>/.env.local
 *   pnpm ops:rotate institution-operator-token --worker <kr>/.env.local   (adds it to an older profile, or rotates it)
 *   pnpm ops:rotate vendor-signer --coordinator <coord>/.env.local --descriptor <world.json> --out <root>/VENDOR-SIGNER [--port 4104]
 *   pnpm ops:rotate stage-institution-key --worker <kr>/.env.local
 *
 * Then restart the services named in `restart`. For a staged institution key the owner performs the on-chain registry
 * update first (see docs/release/DEPLOYMENT.md, "Rotation"); this command only prepares the new credential file.
 */
const mode = process.argv[2];
try {
  let result: unknown;
  if (mode === "coordinator-tokens") {
    const coordinator = arg("coordinator");
    const names = (arg("names") ?? "").split(",").filter(Boolean) as CoordinatorToken[];
    if (!coordinator || !names.length) throw new Error("--coordinator and --names required");
    const owner = arg("owner-token");
    result = rotateCoordinatorTokens({ coordinator, names, ...(owner ? { ownerApproverFile: owner } : {}) });
  } else if (mode === "institution-token") {
    const institution = arg("institution");
    const coordinator = arg("coordinator");
    const worker = arg("worker");
    if ((institution !== "HANGANG-KR" && institution !== "HARBOUR-HK") || !coordinator || !worker)
      throw new Error("--institution, --coordinator and --worker required");
    result = rotateInstitutionCommandToken({ institution, coordinator, worker });
  } else if (mode === "institution-operator-token") {
    const worker = arg("worker");
    if (!worker) throw new Error("--worker required");
    result = rotateInstitutionOperatorToken({ worker });
  } else if (mode === "vendor-signer") {
    // F7 migration: pnpm ops:rotate vendor-signer --coordinator <coord>/.env.local --descriptor <coord>/world.json \
    //   --out <root>/VENDOR-SIGNER [--port 4104]
    const coordinator = arg("coordinator");
    const descriptor = arg("descriptor");
    const out = arg("out");
    if (!coordinator || !descriptor || !out) throw new Error("--coordinator, --descriptor and --out required");
    result = migrateVendorSigner({ coordinator, descriptor, out, port: Number(arg("port") ?? 4104) });
  } else if (mode === "stage-institution-key") {
    const worker = arg("worker");
    if (!worker) throw new Error("--worker required");
    const staged = stageInstitutionSigningKey({ worker });
    result = {
      ...staged,
      ownerOnChainStep:
        "registry.updateInstitution(id, newSigner, currentEncryptionKey, currentEndpoint) from the institution admin wallet; then replace the worker profile with the staged file and restart the worker",
    };
  } else
    throw new Error(
      "usage: ops:rotate coordinator-tokens|institution-token|institution-operator-token|vendor-signer|stage-institution-key",
    );
  console.log(JSON.stringify({ ok: true, mode, result }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, mode, error: (error as Error).message.split("\n")[0] }));
  process.exitCode = 1;
}
