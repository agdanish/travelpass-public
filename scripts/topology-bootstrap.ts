import { chmodSync, chownSync, cpSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arg } from "./lib";
import { provisionLocalTopology, TOPOLOGY_ROLES, type TopologyRole } from "./lib/local-topology";

/**
 * Owner bootstrap for the separately deployed LOCAL-ANVIL topology (deploy/compose.yaml):
 *
 *   tsx scripts/topology-bootstrap.ts --rpc http://anvil:18545 --out /provision --mount-point /srv/role \
 *     [--owners coordinator=10001,hangang=10002,harbour=10003,signer=10004,owner=10005]
 *
 * Deploys and seeds the contracts on anvil, creates fresh random credentials, and places each role's files in
 * <out>/<role>/ (which must exist and be empty, e.g. a per-role volume), owned by that role's uid with mode 600/700.
 * This is the single provisioning step that sees every credential, as `institution:profiles` is on the live host.
 * Refuses any chain other than anvil (31337). Prints public addresses only.
 */
/** Every directory in a role tree is 700 (copies do not keep it); credential files keep their 600 mode. */
function secureTree(path: string, uid: number | undefined) {
  if (uid !== undefined) chownSync(path, uid, uid);
  if (!statSync(path).isDirectory()) return;
  chmodSync(path, 0o700);
  for (const entry of readdirSync(path)) secureTree(join(path, entry), uid);
}

try {
  const rpcUrl = arg("rpc");
  const out = arg("out");
  if (!rpcUrl || !out) throw new Error("--rpc and --out required");
  const owners = Object.fromEntries(
    (arg("owners") ?? "")
      .split(",")
      .filter(Boolean)
      .map((pair) => {
        const [role, uid] = pair.split("=");
        if (!TOPOLOGY_ROLES.includes(role as TopologyRole) || !/^\d+$/.test(uid ?? "")) throw new Error("bad --owners");
        return [role, Number(uid)];
      }),
  ) as Partial<Record<TopologyRole, number>>;
  for (const role of TOPOLOGY_ROLES)
    if (readdirSync(join(out, role)).length) throw new Error(`${role} volume is not empty; refusing to overwrite`);
  const staging = join(mkdtempSync(join(tmpdir(), "tp-bootstrap-")), "roles");
  try {
    const mountPoint = arg("mount-point");
    const result = await provisionLocalTopology({ rpcUrl, out: staging, ...(mountPoint ? { mountPoint } : {}) });
    for (const role of TOPOLOGY_ROLES) {
      const target = join(out, role);
      for (const entry of readdirSync(result.dirs[role]))
        cpSync(join(result.dirs[role], entry), join(target, entry), { recursive: true, preserveTimestamps: true });
      secureTree(target, owners[role]);
    }
    console.log(
      JSON.stringify({
        provisioned: true,
        chainId: result.deployment.chainId,
        registry: result.deployment.registry,
        ledger: result.deployment.ledger,
        ownerApprover: result.ownerApprover,
        roles: TOPOLOGY_ROLES,
      }),
    );
  } finally {
    rmSync(join(staging, ".."), { recursive: true, force: true });
  }
} catch (error) {
  console.error(`Topology bootstrap refused: ${(error as Error).message.split("\n")[0]}`);
  process.exitCode = 1;
}
