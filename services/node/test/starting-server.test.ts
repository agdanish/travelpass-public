import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createStartingServer } from "../src/starting-server";

/** One GET with its own deadline, so a hung request fails the test instead of the suite's timeout. */
function get(port: number, path: string, ms = 2_000) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path }, (res) => {
      let body = "";
      res.on("data", (c) => {
        body += c;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.setTimeout(ms, () => req.destroy(new Error(`no answer within ${ms} ms`)));
    req.on("error", reject);
    req.end();
  });
}

describe("createStartingServer (startNode's listen-before-ready window)", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  async function listening() {
    const s = createStartingServer();
    await new Promise<void>((r) => s.server.listen(0, "127.0.0.1", r));
    close = () => new Promise<void>((r) => s.server.close(() => r()));
    return { ...s, port: (s.server.address() as AddressInfo).port };
  }

  it("answers 503 before the app is attached instead of leaving the request unanswered", async () => {
    const { port } = await listening();
    const r = await get(port, "/health");
    expect(r.status).toBe(503);
    expect(JSON.parse(r.body)).toEqual({ ok: false, starting: true });
  });

  it("hands every later request to the app", async () => {
    const { port, serve } = await listening();
    expect((await get(port, "/health")).status).toBe(503);
    serve((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, path: req.url }));
    });
    const r = await get(port, "/health");
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ok: true, path: "/health" });
  });

  it("a request already in flight when the app attaches is still answered", async () => {
    const { port, serve } = await listening();
    const early = get(port, "/health");
    serve((_req, res) => res.end("ok"));
    // Either outcome is a prompt answer; the defect was no answer at all.
    expect([200, 503]).toContain((await early).status);
  });
});
