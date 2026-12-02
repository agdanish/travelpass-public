import { createServer, type RequestListener, type Server } from "node:http";

/**
 * An HTTP server that can listen before its app exists. startNode binds the port first (so a busy port fails fast and
 * port 0 yields the base URL), then builds the runtime, which takes a moment (ledger check, services). Without a
 * 'request' listener in that window Node accepts a connection and never answers it: Playwright's webServer probe has
 * no socket timeout, so one probe that landed there stalled CI for the whole 180 s although the server was up
 * (run 46800264115). Until `serve` is called every request gets a quick 503, which every poller treats as "not yet".
 */
export function createStartingServer(): { server: Server; serve: (app: RequestListener) => void } {
  let app: RequestListener | undefined;
  const server = createServer((req, res) => {
    if (app) return app(req, res);
    res.writeHead(503, { "content-type": "application/json", "retry-after": "1", connection: "close" });
    res.end(JSON.stringify({ ok: false, starting: true }));
  });
  return {
    server,
    serve: (next) => {
      app = next;
    },
  };
}
