import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseEnv } from "node:util";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/**
 * Credential rotation for role profiles. Each rewrite is atomic (write a mode-600 temporary file, then rename) and
 * keeps every other entry unchanged. No old secret is kept on disk and no value is returned or printed.
 * The affected services must be restarted to load the new values; chain state is never written here.
 */
const COORDINATOR_TOKENS = ["ADMIN_TOKEN", "APPROVER_TOKEN", "REGULATOR_TOKEN", "INTEGRATOR_TOKEN"] as const;
export type CoordinatorToken = (typeof COORDINATOR_TOKENS)[number];

function read(file: string) {
  if (basename(file) !== ".env.local") throw new Error("profiles are .env.local files");
  if (process.platform !== "win32" && statSync(file).mode & 0o077) throw new Error("profile must have mode 600");
  return parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
}
function write(file: string, data: Record<string, string>) {
  const tmp = `${file}.rotating`;
  rmSync(tmp, { force: true });
  writeFileSync(
    tmp,
    Object.entries(data)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}\n`)
      .join(""),
    { mode: 0o600, flag: "wx" },
  );
  renameSync(tmp, file);
}
const token = () => randomBytes(24).toString("hex");

/** Rotates coordinator bearer tokens; the new APPROVER_TOKEN is also written to the owner device's token file. */
export function rotateCoordinatorTokens(o: {
  coordinator: string;
  names: CoordinatorToken[];
  ownerApproverFile?: string;
}) {
  const env = read(o.coordinator);
  for (const name of o.names) {
    if (!COORDINATOR_TOKENS.includes(name)) throw new Error(`not a coordinator token: ${name}`);
    if (!env[name]) throw new Error(`${name} is not configured in this profile`);
  }
  const fresh = Object.fromEntries(o.names.map((n) => [n, token()]));
  if (o.ownerApproverFile) {
    if (!fresh.APPROVER_TOKEN) throw new Error("owner token file given but APPROVER_TOKEN is not being rotated");
    const owner = read(o.ownerApproverFile);
    write(o.ownerApproverFile, { ...owner, APPROVER_TOKEN: fresh.APPROVER_TOKEN });
  }
  write(o.coordinator, { ...env, ...fresh });
  return { rotated: o.names, restart: ["coordinator"] };
}

/** Rotates the coordinator->institution command credential on both ends to one new value. */
export function rotateInstitutionCommandToken(o: {
  institution: "HANGANG-KR" | "HARBOUR-HK";
  coordinator: string;
  worker: string;
}) {
  const name = o.institution === "HANGANG-KR" ? "HANGANG_COORDINATOR_TOKEN" : "HARBOUR_COORDINATOR_TOKEN";
  const c = read(o.coordinator);
  const w = read(o.worker);
  if (!c[name] || !w.COORDINATOR_TOKEN || c[name] !== w.COORDINATOR_TOKEN)
    throw new Error("coordinator and worker command credentials are not currently paired");
  const fresh = token();
  write(o.worker, { ...w, COORDINATOR_TOKEN: fresh });
  write(o.coordinator, { ...c, [name]: fresh });
  return { rotated: [name, "COORDINATOR_TOKEN"], restart: ["coordinator", o.institution] };
}

/**
 * Adds (migration of a profile written before authority separation) or rotates the institution operator credential.
 * It lives ONLY in the institution's own profile; the coordinator profile is never read or written here.
 */
export function rotateInstitutionOperatorToken(o: { worker: string }) {
  const w = read(o.worker);
  if (!w.SIGNING_KEY || !w.COORDINATOR_TOKEN) throw new Error("not an institution worker profile");
  const added = !w.OPERATOR_TOKEN;
  let fresh = randomBytes(32).toString("hex");
  while (fresh === w.COORDINATOR_TOKEN) fresh = randomBytes(32).toString("hex");
  write(o.worker, { ...w, OPERATOR_TOKEN: fresh });
  return { rotated: ["OPERATOR_TOKEN"], added, restart: ["institution"] };
}

/**
 * Stages an institution signing-key rotation: writes <worker>.next with a NEW SIGNING_KEY (all else unchanged) and
 * returns the new public signer. The live file is untouched. The owner then runs the on-chain registry update
 * (`updateInstitution(id, newSigner, encryptionKey, endpoint)` from the institution's admin wallet), and only after it
 * is confirmed replaces the worker profile with the staged file and restarts the worker.
 */
export function stageInstitutionSigningKey(o: { worker: string }) {
  const w = read(o.worker);
  if (!w.SIGNING_KEY) throw new Error("not an institution worker profile");
  const staged = `${o.worker}.next`;
  if (existsSync(staged)) throw new Error("a staged rotation already exists; finish or remove it first");
  const key = generatePrivateKey();
  const previous = privateKeyToAccount(w.SIGNING_KEY as Hex).address;
  const tmp = `${staged}.rotating`;
  rmSync(tmp, { force: true });
  writeFileSync(
    tmp,
    Object.entries({ ...w, SIGNING_KEY: key })
      .map(([k, v]) => `${k}=${JSON.stringify(v)}\n`)
      .join(""),
    { mode: 0o600, flag: "wx" },
  );
  renameSync(tmp, staged);
  return { staged, previousSigner: previous, newSigner: privateKeyToAccount(key).address };
}

const VENDOR_KEYS = ["AGENT_KOWLOON_PK", "AGENT_SHADOW_PK", "AGENT_BUSAN_PK"] as const;
const VENDOR_ROLE_OF = {
  AGENT_KOWLOON_PK: "agentKowloon",
  AGENT_SHADOW_PK: "agentShadow",
  AGENT_BUSAN_PK: "agentBusan",
} as const;
/**
 * F7 in-place migration of an existing isolated deployment: MOVES the vendor agent keys out of the coordinator
 * profile into a new vendor-signer profile (<out>/.env.local, mode 600, fresh transport identities and operator
 * credential), adds the vendor signer endpoint to the public descriptor, and gives the coordinator only the
 * vendor-channel identity. No chain write: the vendor agents keep their registered addresses. Then start
 * `pnpm vendor:serve` on the new profile, copy the updated world.json to every role, and restart the coordinator.
 */
export function migrateVendorSigner(o: { coordinator: string; descriptor: string; out: string; port: number }) {
  const c = read(o.coordinator);
  if (!VENDOR_KEYS.every((name) => c[name]))
    throw new Error("coordinator profile holds no complete vendor key set (already migrated?)");
  if (!Number.isInteger(o.port) || o.port <= 0 || o.port > 65535) throw new Error("vendor signer port required");
  const world = JSON.parse(readFileSync(o.descriptor, "utf8")) as {
    ledgerRpcUrl: string;
    deployment: { chainId: number; registry: string };
    addresses: Record<string, string>;
  };
  for (const name of VENDOR_KEYS)
    if (
      privateKeyToAccount(c[name] as Hex).address.toLowerCase() !== world.addresses[VENDOR_ROLE_OF[name]]?.toLowerCase()
    )
      throw new Error("vendor key does not match the published vendor agent address");
  if (existsSync(o.out)) throw new Error("vendor signer profile directory already exists; refusing to overwrite");
  const clientKey = generatePrivateKey();
  const transportKey = generatePrivateKey();
  mkdirSync(o.out, { recursive: true, mode: 0o700 });
  const vendorFile = join(o.out, ".env.local");
  writeFileSync(
    vendorFile,
    Object.entries({
      ...Object.fromEntries(VENDOR_KEYS.map((name) => [name, c[name] as string])),
      TRANSPORT_KEY: transportKey,
      COORDINATOR_IDENTITY_ADDRESS: privateKeyToAccount(clientKey).address,
      OPERATOR_TOKEN: randomBytes(32).toString("hex"),
      LEDGER_CHAIN_ID: String(world.deployment.chainId),
      REGISTRY_ADDRESS: world.deployment.registry,
      LEDGER_RPC_URL: c.LEDGER_RPC_URL ?? world.ledgerRpcUrl,
    })
      .map(([k, v]) => `${k}=${JSON.stringify(v)}\n`)
      .join(""),
    { mode: 0o600, flag: "wx" },
  );
  const descriptorTmp = `${o.descriptor}.migrating`;
  rmSync(descriptorTmp, { force: true });
  writeFileSync(
    descriptorTmp,
    `${JSON.stringify({ ...world, vendorSigner: { endpoint: `http://127.0.0.1:${o.port}/` } }, null, 2)}\n`,
    { mode: statSync(o.descriptor).mode & 0o777, flag: "wx" },
  );
  renameSync(descriptorTmp, o.descriptor);
  const rest = Object.fromEntries(
    Object.entries(c).filter(([name]) => !(VENDOR_KEYS as readonly string[]).includes(name)),
  );
  write(o.coordinator, {
    ...rest,
    VENDOR_SIGNER_CLIENT_KEY: clientKey,
    VENDOR_SIGNER_TRANSPORT_ADDRESS: privateKeyToAccount(transportKey).address,
  });
  return { vendorProfile: vendorFile, moved: [...VENDOR_KEYS], restart: ["vendor-signer (new)", "coordinator"] };
}
