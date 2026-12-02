import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { arg } from "./lib";
import { TUNNEL_CIPHERS } from "./lib/loopback-tunnel";

/**
 * Negative-check probe for the separated topology (run inside a role's container):
 *
 *   tsx scripts/topology-probe.ts --host signer --port 24103 [--identity hangang]
 *
 * Reports whether the name resolves and a TCP connection opens, and whether a tunnel handshake succeeds with a
 * RANDOM key under the given identity (it must not). Prints JSON only; it holds no real key.
 */
const host = arg("host") ?? "";
const port = Number(arg("port"));
const identity = arg("identity") ?? "probe";
const tcp = await new Promise<{ ok: boolean; code?: string }>((resolve) => {
  const s = connect({ host, port });
  s.setTimeout(3000, () => {
    s.destroy();
    resolve({ ok: false, code: "TIMEOUT" });
  });
  s.on("connect", () => {
    s.end();
    resolve({ ok: true });
  });
  s.on("error", (e: NodeJS.ErrnoException) => resolve({ ok: false, code: e.code ?? "error" }));
});
const handshake = tcp.ok
  ? await new Promise<{ ok: boolean; code?: string }>((resolve) => {
      const s = tlsConnect({
        host,
        port,
        ciphers: TUNNEL_CIPHERS,
        minVersion: "TLSv1.2",
        checkServerIdentity: () => undefined,
        pskCallback: () => ({ psk: randomBytes(32), identity }),
      });
      s.setTimeout(3000, () => {
        s.destroy();
        resolve({ ok: false, code: "TIMEOUT" });
      });
      s.on("secureConnect", () => {
        s.end();
        resolve({ ok: true });
      });
      s.on("error", (e: NodeJS.ErrnoException) => resolve({ ok: false, code: e.code ?? "error" }));
    })
  : { ok: false, code: "NO_TCP" };
console.log(JSON.stringify({ host, port, identity, tcp, handshakeWithRandomKey: handshake }));
