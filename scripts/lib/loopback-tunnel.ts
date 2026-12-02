import { createServer as createNetServer, connect as netConnect, type Server, type Socket } from "node:net";
import { createServer as createTlsServer, type TLSSocket, connect as tlsConnect } from "node:tls";
import { z } from "zod";

/**
 * Loopback-preserving link between two separately deployed roles (e.g. two containers on a private network).
 *
 * The isolated topology deliberately accepts only exact `http://127.0.0.1:<port>` endpoints for the coordinator and
 * institutions, because their command credentials are plaintext bearer tokens that must never leave loopback. When
 * roles run in separate network namespaces, each link is carried by this tunnel instead of widening that rule:
 *
 *   consumer process -> 127.0.0.1:<port> (consumer's own loopback)
 *     -> TLS 1.2/1.3 with a per-link pre-shared key (mutual authentication, ECDHE forward secrecy)
 *     -> provider tunnel -> 127.0.0.1:<port> (provider's own loopback) -> provider process
 *
 * Every link has its own random 256-bit key known only to its two ends, so a role that is not a party to a link
 * cannot complete the handshake even when it can reach the port. Application-layer authentication (bearer tokens,
 * signed peer requests, signer transport signatures) is unchanged and still required end to end.
 */
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const identity = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
const port = z.number().int().min(1).max(65535);
/** 0 = an ephemeral port (tests); deployments use fixed, distinct ports. */
const listenPort = z.number().int().min(0).max(65535);
export const TunnelConfigSchema = z
  .object({
    v: z.literal(1),
    role: identity,
    /** Provider side: accept PSK-authenticated peers on listenPort and forward to this role's own loopback. */
    serve: z
      .array(
        z
          .object({
            name: identity,
            listenHost: z.string().min(1).default("0.0.0.0"),
            listenPort,
            targetPort: port,
            peers: z.record(identity, hex64).refine((p) => Object.keys(p).length > 0, "at least one peer"),
          })
          .strict(),
      )
      .default([]),
    /** Consumer side: expose the remote service on this role's own loopback. */
    connect: z
      .array(
        z
          .object({
            name: identity,
            listenPort,
            host: z.string().min(1),
            port,
            psk: hex64,
          })
          .strict(),
      )
      .default([]),
  })
  .strict()
  .superRefine((c, ctx) => {
    const listens = [...c.serve.map((s) => s.listenPort), ...c.connect.map((s) => s.listenPort)].filter((p) => p !== 0);
    if (new Set(listens).size !== listens.length)
      ctx.addIssue({ code: "custom", message: "tunnel listen ports must be distinct" });
    const keys = [...c.serve.flatMap((s) => Object.values(s.peers)), ...c.connect.map((s) => s.psk)];
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: "custom", message: "every link must have its own pre-shared key" });
  });
export type TunnelConfig = z.input<typeof TunnelConfigSchema>;

/** PSK suites with ephemeral ECDHE only (TLS 1.2); TLS 1.3 uses psk_dhe_ke with its default AEAD suites. */
export const TUNNEL_CIPHERS =
  "ECDHE-PSK-CHACHA20-POLY1305:ECDHE-PSK-AES256-CBC-SHA384:TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256";

export type TunnelEvent =
  | { event: "listening"; name: string; side: "serve" | "connect"; port: number }
  | { event: "refused"; name: string; peer: string | null; code: string }
  | { event: "upstream-unavailable"; name: string; code: string };

function pipe(a: Socket | TLSSocket, b: Socket | TLSSocket) {
  a.pipe(b);
  b.pipe(a);
  const end = () => {
    a.destroy();
    b.destroy();
  };
  a.on("error", end);
  b.on("error", end);
  a.on("close", end);
  b.on("close", end);
}

export async function startTunnels(input: TunnelConfig, log: (e: TunnelEvent) => void = () => {}) {
  const config = TunnelConfigSchema.parse(input);
  const servers: Server[] = [];
  const listen = (server: Server, p: number, host: string) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(p, host, () => {
        server.off("error", reject);
        resolve((server.address() as { port: number }).port);
      });
    });
  const ports: Record<string, number> = {};
  try {
    for (const s of config.serve) {
      const keys = new Map(Object.entries(s.peers).map(([id, key]) => [id, Buffer.from(key, "hex")]));
      const server = createTlsServer(
        {
          ciphers: TUNNEL_CIPHERS,
          minVersion: "TLSv1.2",
          pskIdentityHint: `${config.role}/${s.name}`,
          pskCallback: (_socket, peer) => keys.get(peer) ?? null,
        },
        (socket) => {
          const upstream = netConnect({ host: "127.0.0.1", port: s.targetPort });
          upstream.once("error", (e: NodeJS.ErrnoException) =>
            log({ event: "upstream-unavailable", name: s.name, code: e.code ?? "error" }),
          );
          pipe(socket, upstream);
        },
      );
      server.on("tlsClientError", (e: NodeJS.ErrnoException, socket) => {
        log({ event: "refused", name: s.name, peer: null, code: e.code ?? "TLS_ERROR" });
        socket.destroy();
      });
      servers.push(server);
      ports[s.name] = await listen(server, s.listenPort, s.listenHost);
      log({ event: "listening", name: s.name, side: "serve", port: ports[s.name] as number });
    }
    for (const c of config.connect) {
      const key = Buffer.from(c.psk, "hex");
      const server = createNetServer((local) => {
        const remote = tlsConnect({
          host: c.host,
          port: c.port,
          ciphers: TUNNEL_CIPHERS,
          minVersion: "TLSv1.2",
          // No certificate is involved: the peer is authenticated by completing the PSK handshake.
          checkServerIdentity: () => undefined,
          pskCallback: () => ({ psk: key, identity: config.role }),
        });
        remote.once("error", (e: NodeJS.ErrnoException) =>
          log({ event: "upstream-unavailable", name: c.name, code: e.code ?? "error" }),
        );
        pipe(local, remote);
      });
      servers.push(server);
      // Consumer side always binds the role's own IPv4 loopback, exactly what the descriptor names.
      ports[c.name] = await listen(server, c.listenPort, "127.0.0.1");
      log({ event: "listening", name: c.name, side: "connect", port: ports[c.name] as number });
    }
  } catch (error) {
    await Promise.all(servers.map((s) => new Promise((r) => s.close(() => r(null)))));
    throw error;
  }
  return {
    ports,
    close: () => Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r())))).then(() => undefined),
  };
}
