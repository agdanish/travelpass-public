# Deployment: separated operators, reproducible automation and operations

Status, 28 Nov 2026. This page covers how the isolated TravelPass topology is deployed with one operator boundary per role,
what that separation does and does not achieve, and the operational procedures (validation, health, backup/restore,
rotation, failure behaviour). Everything **executed** here ran on local Anvil with the mock HSP ("simulated payment
rail"). No public chain, live HSP payment or real wallet signature was involved.

| Artefact | Executed here? |
|---|---|
| `deploy/Dockerfile`, `deploy/compose.yaml`, `deploy/compose-test.sh` (one container per role on local Anvil) | **Yes**, end to end, see [Evidence](#evidence) |
| `pnpm ops:check`, `ops:health`, `ops:backup`, `ops:rotate` | **Yes** (inside the compose run, and unit tests) |
| `deploy/systemd/*.service` (live loopback topology, one Unix user per role) | **No.** Syntax-checked with `systemd-analyze verify` only |
| On-chain institution key rotation | **No** (owner-run; the existing flow is covered by `test/integration/rotation.test.ts`) |

The live rehearsal of 28 Nov ran the four isolated services (coordinator, HANGANG-KR, HARBOUR-HK, payer signer) plus the
owner's approval terminal on **one VM administered by one owner**. The institutions are fictional and commonly
administered. Nothing here makes them independent licensed institutions.

## Topology

```
                          owner device (uid 10005)
                 owner approval key + coordinator APPROVER token only
                     |  link-owner-coord          |  link-owner-signer
                     v                            v
   +------------------------------+     +--------------------------------+
   | coordinator (uid 10001)      |---->| payer signer (uid 10004)        |
   | no payer key, no owner key   |link-| payer key, own trust roots,     |
   | profile + mandate + tokens   |coord| owner-approval + budget checks  |
   +------------------------------+signer+--------------------------------+
        | link-coord-hangang    | link-coord-harbour
        v                       v
   +-------------------+   +-------------------+
   | HANGANG-KR        |<->| HARBOUR-HK        |   link-hangang-harbour (A2A, signed peer requests)
   | (uid 10002)       |   | (uid 10003)       |
   +-------------------+   +-------------------+

   anvil (chain 31337): reached by every role over its OWN network (chain-<role>); roles never meet there.
```

* **6 role pairs have a network path**, the 4 others have none: an institution cannot reach the payer signer, and the
  owner device cannot reach either institution.
* Each link is a dedicated Docker network marked `internal` (no egress, nothing published on the host).
* Over each link runs a **loopback tunnel** (`scripts/lib/loopback-tunnel.ts`). The descriptor still names only
  `http://127.0.0.1:<port>`, exactly as on the live host. The schema rule that bearer tokens never leave loopback is
  kept: the consumer's loopback is joined to the provider's loopback by TLS (1.2 ECDHE-PSK or 1.3 psk_dhe_ke) with a
  **per-link random 256-bit pre-shared key**. Only the two ends of a link hold that key. A role that can reach a
  port but is not party to that link cannot complete the handshake; `compose-test.sh` checks this for 4 such cases.
  Application authentication (bearer tokens, signed A2A, signed signer transport, owner EIP-712 approvals) still
  applies end to end, unchanged.
* In-namespace ports (private to each container, never host ports): coordinator 14000, HANGANG-KR 14101,
  HARBOUR-HK 14102, signer 14103, anvil 18545; tunnel listeners at service port + 10000. The live defaults
  (4000/4101/4102/4103) are unchanged.

## Per-role configuration

| Role | Volume contents (own uid, dir 700, secrets 600) | Command |
|---|---|---|
| coordinator | `.env.local` (coordinator profile: institution command tokens, signer client identity, pinned signer identity, principal-signed mandate, service tokens; on anvil also the local deployer/agent keys), `world.json`, `tunnels.json`, `data/` | `scripts/topology-coordinator.ts` (anvil + mock HSP only). Live: `coordinator:serve` |
| HANGANG-KR, HARBOUR-HK | `.env.local` (`SIGNING_KEY`, `ENCRYPTION_KEY`, `COORDINATOR_TOKEN`, `OPERATOR_TOKEN`, `POLICY_BASE64`, RPC URLs), `world.json`, `tunnels.json`, `institution.db` | `institution:serve`; administration with `institution:admin` |
| payer signer | `.env.local` (`PAYER_KEY`, `TRANSPORT_KEY`, trust roots, limits, RPC), `world.json`, `tunnels.json`, `signer.db` | `signer:serve` (unchanged) |
| vendor signer (F7, uid 10006) | `.env.local` (`AGENT_KOWLOON_PK`, `AGENT_SHADOW_PK`, `AGENT_BUSAN_PK`, `TRANSPORT_KEY`, `COORDINATOR_IDENTITY_ADDRESS`, `OPERATOR_TOKEN`, `LEDGER_CHAIN_ID`, `REGISTRY_ADDRESS`, `LEDGER_RPC_URL`), `world.json`, `tunnels.json`, `vendor.db` | `vendor:serve` (`scripts/vendor-serve.ts`); in-namespace port 14104, live default 4104; linked to the coordinator only |
| owner device | `approver/.env.local` (`OWNER_APPROVER_KEY`), `coordinator-approver/.env.local` (`APPROVER_TOKEN` only), `owner.json` (public address), `world.json`, `tunnels.json` | `scripts/topology-owner.ts` (simulated, anvil only). Live: `signer:approve`, `coordinator:approve` |
| bootstrap (one-shot) | mounts all five volumes, runs as root with CHOWN/FOWNER/DAC_OVERRIDE only | `scripts/topology-bootstrap.ts`: deploys and seeds the contracts on anvil, creates fresh random keys with `writeInstitutionProfiles` (the same code path as `institution:profiles`), splits them per role and chowns them |

Every container runs `read_only` with a `/tmp` tmpfs, `cap_drop: ALL`, `no-new-privileges`, its own numeric uid,
and exactly one volume (`/srv/role`).

## Institution authority separation (F3)

Each institution exposes two command routes with two different credentials. The coordinator profile holds only the
first; the second is generated by `institution:profiles` (and the compose bootstrap) into the institution's own
`.env.local` and nowhere else (`loadCoordinatorProfile` refuses a profile that names an `OPERATOR_TOKEN`).

| Route / credential | Commands | Institution-side guard |
|---|---|---|
| `POST /commands`, `COORDINATOR_TOKEN` (orchestration) | `clear`, `consentPayment`, `countersignSettlement`, `settle`, `sessionFor` | each re-verified independently (Travel Rule exchange and screening, own versioned policy and VBS, settlement-chain receipt) |
| | `anchorRefusal` | record id must be `recordIdFor(flowId)`; payer must be this institution's customer; `AGENT_FROZEN` / `AGENT_NOT_REGISTERED` / `DENYLIST_BENEFICIARY` / `INSTITUTION_INACTIVE` must hold on the registry now; a Cleared record is refused if any EIP-3009 authorization this institution consented to has executed (`authorizationState`); closed records are refused |
| | `voidRecord` | Cleared record, this institution is originator and cleared it for that flow, and no consented authorization has executed. A paid record can only be settled or recovered |
| | `noteOrder` | must be signed (EIP-191 over `vendorOrderDigest`) by the named vendor agent's registered key, registered under this institution; noted atomically and durably in the institution's own store (`vendor_orders`), bound to the record `recordIdFor(payerFlowId)`; an order id, payment request or record is noted once (survives restarts), an identical retry is idempotent, an order never backs another record |
| | anything else | **403** |
| `POST /admin/commands`, `OPERATOR_TOKEN` (administration) | `setAgentStatus` (freeze / unfreeze / revoke), unrestricted `voidRecord` / `anchorRefusal`, operator `noteOrder` | the coordinator token is refused with **403**; with no `OPERATOR_TOKEN` provisioned the route is disabled (**403**, message names the remedy) |
| none (offline) | policy changes, signing/encryption key or endpoint changes | profile change plus restart (`institution:serve` checks the policy against `world.json`) and the institution admin wallet's on-chain `updateInstitution`; never an HTTP command |

```bash
pnpm institution:admin freeze   --institution HARBOUR-HK --secrets <hk>/.env.local --descriptor world.json --agent 0x...
pnpm institution:admin unfreeze --institution HARBOUR-HK --secrets <hk>/.env.local --descriptor world.json --agent 0x...
pnpm institution:admin void     --institution HANGANG-KR --secrets <kr>/.env.local --descriptor world.json --flow <id> --record 0x... --reason CODE
```

In the isolated topology the Control Room freeze button (coordinator `ADMIN_TOKEN`) now answers 403: freezing is the
institution operator's act. In the shared-process demo (one common operator) it still works.

Residual: in this prototype the vendor agents' keys live in the coordinator profile, so a compromised coordinator can
still sign *new* orders as a vendor (not rewrite noted ones), and can still anchor a refusal with an
institution-unverifiable code (e.g. `PAYEE_MISMATCH`) for a fresh, unpaid flow id of its own. Neither can stop or
reverse a paid record, unfreeze an agent, or move funds.

**Migration of profiles written before this change (including the live OCI profiles).** They have no
`OPERATOR_TOKEN`. They still load: `institution:serve` starts, prints that administration is disabled, and
`/health` reports `administration: disabled`; `ops:check --role institution` fails the `operator-credential` check
with the remedy; `institution:admin` refuses with the same message. Coordinator↔institution orchestration is
unaffected, except that the coordinator can no longer freeze/unfreeze. To migrate in place without touching any key:

```bash
pnpm ops:rotate institution-operator-token --worker <HANGANG-KR>/.env.local   # adds OPERATOR_TOKEN (mode 600)
pnpm ops:rotate institution-operator-token --worker <HARBOUR-HK>/.env.local
# restart both institution services; then ops:check --role institution passes
```

Alternatively regenerate all profiles with `institution:profiles` into a new directory (new coordinator tokens and
signer transport identities; institution keys unchanged because they come from the same source `.env.local`).

## Vendor signing boundary (F7)

The registered vendor agents' keys (kowloon, shadow, busan) live only in the vendor signer's own profile
(`<root>/VENDOR-SIGNER/.env.local`, mode 600), served by `pnpm vendor:serve --secrets <..>/.env.local --store
<..>/vendor.db --port <descriptor vendorSigner port>`. The descriptor names it as `vendorSigner.endpoint` (exact
loopback origin; distinct port). `writeInstitutionProfiles` refuses a descriptor without it and never writes a vendor
key into the coordinator profile; `loadCoordinatorProfile` refuses a profile containing `AGENT_KOWLOON_PK`,
`AGENT_SHADOW_PK` or `AGENT_BUSAN_PK`, or a descriptor without `vendorSigner`.

* **Order signing.** The vendor storefront relay (A2A endpoints and HSP `create_order`, still hosted by the
  coordinator process; the HSP path is unchanged) relays quotes (`/offers`) and negotiation (`/negotiate`) to the
  vendor signer and asks it for an order (no price in the request) **before** creating the HSP
  order and takes the `create_order` inputs (payee, amount, payment request id, label, cart expiry) from the signed
  terms. The order is the vendor agent's EIP-191 signature over `vendorOrderDigest` (`travelpass/vendor-order/v2`):
  registry deployment, institution, vendor id and registered agent address, sku, label, price (decimal and usd6),
  payee, payment request id, payer flow id, delivery content hash, a random 32-byte order id, issue and expiry
  (30 min, at most 1 h).
* **Vendor policy (in the vendor process).** The vendor process owns its catalogue and list prices (published via
  `/offers`, private floor never published), decides negotiation (accept / counter / firm), and decides the order
  price itself: the price it accepted for that payer flow and sku, otherwise list; a request for any other price is
  refused (`PRICE_NOT_OFFERED`), so a list-price order cannot be obtained after the vendor accepted a lower price.
  The sku must be in the vendor's catalogue; the payee must be the vendor's
  own agent; the delivery commitment is computed by the desk; one payment request id gets one order (durable in
  `vendor.db`; an identical retry returns the same order).
* **Verification.** The vendor's institution (`noteOrder`) and the coordinator flow (terms check) verify the
  signature against the registered vendor address and every bound fact; the institution refuses an expired order, a
  second use of an order id, payment request or record (replay, durable in the institution's SQLite store, also
  across restarts within the validity window), a Travel Rule request whose record is not the order's payer flow
  record, and a clearance after the order's expiry. An identical re-note for the same record is idempotent.
* **Transport.** `/offers`, `/negotiate` and `/orders` accept only requests signed by the pinned coordinator vendor-channel
  identity (`VENDOR_SIGNER_CLIENT_KEY` in the coordinator profile, pinned by address in the vendor profile; same
  mutually authenticated protocol as the payer signer, fresh timestamp, single-use nonce, signed responses). That
  identity confers no vendor authority. `/admin/catalog`, `/admin/renege` and `/admin/compromise` (labelled demos) need the vendor `OPERATOR_TOKEN`, which only the vendor
  profile holds. No route signs caller-supplied bytes.
* **Vendor signer down:** no order, no HSP order, no payment signature (the flow fails before terms). Restart on the
  same files resumes.

**Migration of an existing live (OCI) deployment** (no chain write; vendor addresses stay registered):

```bash
systemctl stop travelpass-coordinator          # or the equivalent
pnpm ops:rotate vendor-signer --coordinator <root>/coordinator/.env.local \
  --descriptor <root>/world.json --out <root>/VENDOR-SIGNER --port 4104
# moves the 3 vendor agent keys out of the coordinator profile into VENDOR-SIGNER/.env.local (600, own Unix user),
# adds vendorSigner to world.json and VENDOR_SIGNER_CLIENT_KEY / VENDOR_SIGNER_TRANSPORT_ADDRESS to the coordinator.
# Copy the updated world.json to every role; then:
pnpm ops:check --role vendor --secrets <root>/VENDOR-SIGNER/.env.local --descriptor <root>/world.json --reach
pnpm vendor:serve --secrets <root>/VENDOR-SIGNER/.env.local --store <root>/VENDOR-SIGNER/vendor.db --port 4104
pnpm ops:check --role coordinator --secrets <root>/coordinator/.env.local --descriptor <root>/world.json --reach
# then start the coordinator
```

Until migrated, the coordinator refuses to start with a message naming this command. Upgrading an institution to
the durable vendor-order table needs no step: `vendor_orders` is created on start; orders noted in memory before the
upgrade are not carried over (they expire within 30 min), so restart institutions when no order is pending. Isolation is process- and
file-level on one host: the host administrator (root, Docker socket) can still read the vendor profile.

## What is isolated, and what is not

**Isolated (and verified by `compose-test.sh`):**

* Filesystem: each role mounts only its own volume. The payer key exists only in the signer volume. The owner
  approval key is absent from the coordinator. Institutions see no other role's files.
* Identity: 5 distinct uids; credential directories are 700 and files 600, owned by the role uid.
* Process and namespace: one container (PID, mount and network namespace) per role; read-only root filesystem.
* Network: 12 internal networks. 4 role pairs have no route at all. Links that do exist accept only their own peer
  (PSK). No host port is published and there is no egress.
* Protocol trust (unchanged): signer-side owner approval and budget, bilateral institution consent, receipt
  re-verification before countersigning, and proof verification against chain anchors.

**Not isolated (quantified):**

* **One administrative domain.** All 5 roles run on 1 host under 1 Docker daemon. Root on the host, or anyone who
  can talk to the Docker socket, can read every volume, exec into every container and read every key. That is the
  same trust as the live run (1 VM, 1 owner). This is separation of *operators' blast radius inside the host*, not
  separation of *administrators*.
* **Provisioning sees 100 % of credentials.** The bootstrap (here) and `institution:profiles` (live) generate every
  role's keys in one place. The owner hands them out. No role generated its own key, so no institution can show
  that only it ever held its key.
* **No HSM/MPC: 0 of 5 secret-holding roles use hardware or threshold custody.** The payer key, the 2 institution
  signing keys, the 2 institution encryption keys, the signer transport key, the coordinator transport key and the
  owner approval key (8 private keys) plus 8 bearer tokens (including the 2 institution operator credentials) and 7 link keys are plaintext files at rest, protected
  only by file permissions and the container boundary. Each key is a single-party software key: compromising its one
  file compromises the role.
* **Shared chain node.** All roles use 1 Anvil node, so a faulty RPC is a common-mode failure. On live networks each
  role's profile names its own RPC and fallbacks, but in the live run they were the same public endpoints.
* **Simulated owner device.** In the compose run the owner device approves automatically, and only when every
  coordinator check is green. This is labelled and refused off anvil. On a live host a human types `yes`
  (`coordinator:approve`, `signer:approve`).
* **Live host (systemd units).** Separate Unix users isolate files and processes, but every service listens on the
  shared host loopback. Any local user can open the ports. Bearer tokens and signatures still protect commands, but
  the signer's read-only `/pending`, `/issued` and `/audit` answer any loopback caller. Those units are **not
  executed** here.
* Docker uses cgroup v1 here with the default seccomp profile. There is no user-namespace remapping and no
  rootless daemon.

## Install reproducibility

* Base image pinned by digest (`node:22-bookworm-slim@sha256:be979e55…`, Node 22.23.5), pnpm 10.28.0 via corepack,
  `pnpm install --frozen-lockfile` against the committed lockfile, Foundry image pinned to `v1.5.1` (matches the
  pinned toolchain). The build context excludes `node_modules`, `.env*`, databases, keys, docs and root `*.txt` files
  (`deploy/Dockerfile.dockerignore`). The image contains no credential; all keys are created at bootstrap.
* Restricted networks: `HTTPS_PROXY` (a predefined build arg, kept out of image history) and
  `TP_BUILD_CA_FILE` (a BuildKit secret, never stored in a layer) are honoured by `compose-test.sh`. Here the build
  needed both because direct egress from build containers is blocked.

## Exact commands

```bash
# Full automated run: build, bootstrap, start, validate, negative checks, S1, health, backup/restore,
# role-down checks, teardown (containers, networks and volumes; the test image too unless TP_KEEP_IMAGE=1).
pnpm topology:compose-test           # = bash deploy/compose-test.sh
TP_BUILD_CA_FILE=/path/ca.crt pnpm topology:compose-test   # behind a TLS-intercepting proxy

# Manual operation of the same topology
docker build -f deploy/Dockerfile -t travelpass-role:local .
docker compose -f deploy/compose.yaml up -d --wait anvil
docker compose -f deploy/compose.yaml --profile bootstrap run --rm bootstrap
docker compose -f deploy/compose.yaml up -d --wait hangang harbour signer coordinator owner
docker compose -f deploy/compose.yaml exec owner node --import tsx scripts/topology-owner.ts \
  --descriptor /srv/role/world.json --approver /srv/role/approver/.env.local \
  --approver-token /srv/role/coordinator-approver/.env.local --idempotency-key manual-s1 --expect done
docker compose -f deploy/compose.yaml --profile bootstrap down -v
```

Live host (loopback topology, unchanged commands): `pnpm isolated:descriptor`, `pnpm institution:profiles`,
`pnpm institution:serve`, `pnpm signer:serve`, `pnpm coordinator:serve --allowlisted-host`, `pnpm signer:approve`,
`pnpm coordinator:approve` as in the owner's private runbook. To use the systemd
units, create the users `tp-coordinator`, `tp-hangang`, `tp-harbour` and `tp-signer`. Put each profile in
`/etc/travelpass/<role>/.env.local` (directory 700, file 600, owned by that user) and the public descriptor in
`/etc/travelpass/world.json` (644). Then `systemctl enable --now travelpass-{hangang,harbour,signer,coordinator}`.
Each unit runs `ops:check` in `ExecStartPre`.

## Configuration validation: `pnpm ops:check`

Run it as the role's own user before starting the role. It checks:

* mode 600 for the credential file, no group/other access to its directory, and ownership by the running user;
* the exact credential schema (the same schema objects `institution:serve` and `signer:serve` use, now in
  `scripts/lib/role-config.ts`);
* consistency with the public descriptor: the coordinator's full profile load, no payer key with a separate signer,
  the institution policy hash, the signer's trust roots and payer address, and limits;
* with `--reach`: the RPC chain ID, the institution's on-chain registered identity, and the health of the peers this
  role talks to.

Output names fields and public facts only, never values. The exit code is 1 on any failure.

```bash
pnpm ops:check --role coordinator --secrets <c>/.env.local --descriptor world.json --reach
pnpm ops:check --role institution --institution HANGANG-KR --secrets <kr>/.env.local --descriptor world.json --reach
pnpm ops:check --role signer --secrets <s>/.env.local --descriptor world.json --reach
pnpm ops:check --role owner --secrets <owner>/.env.local
pnpm ops:check --role tunnel --secrets <role>/tunnels.json
```

## Health and readiness: `pnpm ops:health`

`pnpm ops:health --descriptor world.json [--only coordinator,HANGANG-KR,HARBOUR-HK,payer-signer,ledger-rpc]` reads
every `/health` named in the descriptor plus the ledger RPC chain ID. It prints one JSON report (pid, signer/payer
address, policy version, issued signatures, HSP status) and exits 1 if anything is down. In compose, run it in the
coordinator container, the only role linked to every service. Each container also has its own Docker healthcheck,
and the coordinator starts only after both institutions and the signer are healthy.

## Backup and restore: `pnpm ops:backup`

```bash
pnpm ops:backup backup  --db <store.db> --out <backup.db>    # online: VACUUM INTO + manifest (sha256, row counts)
pnpm ops:backup verify  --backup <backup.db>
pnpm ops:backup restore --backup <backup.db> --db <store.db> [--replace]   # stop the role first
```

* Backups are transaction-consistent while the role keeps writing (WAL mode), standalone, mode 600, and never
  overwrite an existing file.
* Restore verifies the hash, `integrity_check` and row counts, writes to a staging file and renames it atomically.
  With `--replace`, the old store and its `-wal`/`-shm` files are moved aside rather than deleted.
* Run backups as the role's uid. Store each role's backups with that role's own credentials, not in a shared place.
* **Payer-signer caution.** The signer store holds the issuance log, the daily budget and the transport-nonce
  replay set. Restoring an older signer store after signatures were issued would under-count today's budget and
  forget used nonces. Restore a signer store only to recover the newest backup after loss. Then reconcile with
  `/audit` (chain-derived) before signing again. The coordinator store holds flow state and idempotency keys.
  After restoring it, use the read-only reconciliation endpoint before any new payment, and never create a
  replacement payment.

## Rotation: `pnpm ops:rotate`

All steps are offline and atomic. A mode-600 temporary file is renamed into place. No old secret is kept and no value
is printed. Restart the services the output names.

| What | Command | Then |
|---|---|---|
| Coordinator `APPROVER_TOKEN` / `ADMIN_TOKEN` / `REGULATOR_TOKEN` / `INTEGRATOR_TOKEN` | `pnpm ops:rotate coordinator-tokens --coordinator <c>/.env.local --names APPROVER_TOKEN,ADMIN_TOKEN [--owner-token <owner>/coordinator-approver/.env.local]` | restart coordinator; old tokens stop working immediately |
| Institution operator credential (`OPERATOR_TOKEN`, institution profile only) | `pnpm ops:rotate institution-operator-token --worker <kr>/.env.local` (adds it to an older profile, or rotates it; never reads or writes the coordinator profile) | restart that worker |
| Coordinator→institution command credential | `pnpm ops:rotate institution-token --institution HANGANG-KR --coordinator <c>/.env.local --worker <kr>/.env.local` (refuses if the pair already differs) | restart coordinator and that worker |
| Institution signing key | `pnpm ops:rotate stage-institution-key --worker <kr>/.env.local` writes `<kr>/.env.local.next` and prints the new public signer | **owner-run on-chain step:** `updateInstitution(id, newSigner, encryptionKey, endpoint)` from the institution's admin wallet (the existing registry flow). After it is confirmed, move `.next` over `.env.local` and restart the worker. `institution:serve` refuses to start unless its key matches the registry. Historical proofs stay valid at their observed block, and the retired key can no longer consent (`rotation.test.ts`) |
| Payer signer owner approver | `pnpm signer:approver-key --out <new>/.env.local`, then set `OWNER_APPROVER_ADDRESS` in the signer profile and restart the signer | publish the new approver address to reviewers; proof bundles name the approver that signed them |

The token and staging procedures are unit-tested (`scripts/test/operations.test.ts`). Bringing a staged institution
key into service was **not executed** in this topology, because it needs the on-chain update.

## Failure modes

| Failure | Behaviour | Evidence |
|---|---|---|
| Receiving institution down | flow `FAILED`, no payment signature, no HSP submit; `ops:health` exits 1 naming it | `compose-test.sh` (containers) and `isolated.test.ts` |
| Payer signer down | no signature, no finalize/submit; flow `VOIDED`/`FAILED` | `signer-boundary.test.ts`; `compose-test.sh` checks health reports it |
| Coordinator down | the owner device and integrators cannot start flows; the signer signs nothing without an authenticated coordinator request **and** an owner approval | by construction; signer transport tests |
| Wrong or missing credential, mode not 600, policy mismatch, key not registered | role refuses to start (`*-serve`), `ops:check` names the field | serve commands; `ops:check` |
| Link key missing or wrong | handshake refused; the consumer's request fails, so the flow fails closed | unit tests; `compose-test.sh` probes |
| Store corruption | `ops:backup verify` / `restore` refuse a backup whose hash, integrity or row counts differ | unit tests |
| Shared RPC down | every role's chain reads fail, and flows fail closed | not separately tested here |

Compose uses `restart: "no"` so the test can observe failures. Production operators would choose `on-failure`.

## Evidence

`bash deploy/compose-test.sh` on 28 Nov 2026 in the development container (Docker 29.9.3, daemon started for the
run): **53 checks passed, 0 failed**. The checks covered:

* 5 roles each validated by `ops:check` as their own uid, and 5 link configs;
* 15 uid, mount and permission checks; key placement; read-only root filesystem;
* 8 network probes: 4 role pairs with no route, and 4 reachable ports that refused a non-party;
* S1 `DONE` with 2 coordinator approvals and 1 owner signer approval; proof **29/29** checks verified against the
  chain; tampered proof rejected; signer audit **1 matched / 0 unexplained**;
* `ops:health` all 5 components ready;
* backup and verified restore of the signer, both institution stores and the coordinator store;
* HARBOUR-HK stopped: health fails and a second S1 ends without any signature;
* signer stopped: health fails.

Re-run on 29 Nov 2026 after institution authority separation (F3): **57 checks passed, 0 failed**. The 4 added
checks: the coordinator volume holds no `OPERATOR_TOKEN`; the HARBOUR-HK container freezes its customer with
`institution:admin` and its own operator credential; the coordinator container, using its real HARBOUR-HK command
token, gets 403 for `setAgentStatus` on `/commands` and `/admin/commands` and for `setPolicy`; the operator unfreezes.

Teardown left no containers, networks or volumes. The first run found one defect, an owner subdirectory at 755,
which was fixed in the bootstrap.
