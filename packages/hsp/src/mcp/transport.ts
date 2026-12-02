import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { HspError, type HspTransport, HspUnavailableError } from "../types";

/**
 * HSP Agentic Payment MCP over Streamable HTTP (official guide: key `hsp-agentic-payment`,
 * https://mcp-qa.hashkeymerchant.com/). A failed connection raises HspUnavailableError: callers stop
 * and ask the human to confirm IP allowlisting - they never retry a blocked endpoint in a loop.
 */
/**
 * True when the server no longer knows this client's MCP session. Over Streamable HTTP the server answers 404 to a request
 * carrying an expired or unknown session id, and the client must start a new session (MCP specification, session
 * management). Such a request was rejected before any tool ran, so it was never processed.
 * Observed live on HSP QA (2 Dec 2026, 07:52 UTC): after ~4.5 h idle, `get_chain_config` failed with
 * "Streamable HTTP error: Error POSTing to endpoint: session not found" and the coordinator kept the dead session.
 */
export function isSessionExpired(e: unknown): boolean {
  if ((e as { code?: unknown } | null)?.code === 404) return true;
  return /session not found/i.test(e instanceof Error ? e.message : String(e));
}

export class McpTransport implements HspTransport {
  readonly mode = "mcp" as const;
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(private readonly o: { url?: string; transportFactory?: () => Transport; fetchTimeoutMs?: number } = {}) {}

  private async connected(): Promise<Client> {
    if (this.client) return this.client;
    this.connecting ??= (async () => {
      const client = new Client({ name: "travelpass", version: "1.0.0" });
      const transport = this.o.transportFactory
        ? this.o.transportFactory()
        : new StreamableHTTPClientTransport(new URL(this.o.url ?? "https://mcp-qa.hashkeymerchant.com/"));
      try {
        await client.connect(transport);
      } catch (e) {
        this.connecting = null;
        throw new HspUnavailableError(
          `Cannot connect to HSP MCP (${(e as Error).message}). Confirm the IP allowlisting with HSP; do not retry in a loop.`,
        );
      }
      this.client = client;
      return client;
    })();
    return this.connecting;
  }

  async health() {
    if (!this.o.url) return { ok: true, detail: "in-memory MCP" };
    try {
      const res = await fetch(new URL("/health", this.o.url), {
        signal: AbortSignal.timeout(this.o.fetchTimeoutMs ?? 10_000),
      });
      const body = await res.text();
      return { ok: res.ok && /"status"\s*:\s*"ok"/.test(body), detail: `HTTP ${res.status} ${body.slice(0, 80)}` };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }

  /** Drops the cached session so the next call opens a new one. */
  private async reset() {
    const old = this.client;
    this.client = null;
    this.connecting = null;
    await old?.close().catch(() => undefined);
  }

  /**
   * Runs `op` on the current session; if the server reports the session as unknown, opens exactly one new session and
   * runs `op` once more. Any other error, or a second session failure, is thrown unchanged (no loop, no other retry).
   */
  private async withSession<T>(op: (c: Client) => Promise<T>): Promise<T> {
    try {
      return await op(await this.connected());
    } catch (e) {
      if (!isSessionExpired(e)) throw e;
      await this.reset();
      return op(await this.connected());
    }
  }

  async listTools() {
    return this.withSession((c) => this.listToolsOn(c));
  }

  private async listToolsOn(c: Client) {
    const out: { name: string; inputSchema: unknown }[] = [];
    let cursor: string | undefined;
    do {
      const r = await c.listTools(cursor ? { cursor } : undefined);
      for (const t of r.tools) out.push({ name: t.name, inputSchema: t.inputSchema });
      cursor = r.nextCursor;
    } while (cursor);
    return out;
  }

  async call(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const r = (await this.withSession((c) => c.callTool({ name: tool, arguments: args }))) as {
      isError?: boolean;
      structuredContent?: unknown;
      content?: { type: string; text?: string }[];
    };
    const text = (r.content ?? [])
      .filter((x) => x.type === "text" && typeof x.text === "string")
      .map((x) => x.text as string)
      .join("\n");
    if (r.isError) {
      const code = /\b(\d{5})\b/.exec(text)?.[1] ?? "TOOL_ERROR";
      throw new HspError(code, text || "tool error", tool, r);
    }
    if (r.structuredContent !== undefined) return r.structuredContent;
    try {
      return JSON.parse(text);
    } catch {
      return { text };
    }
  }

  async close() {
    await this.client?.close();
    this.client = null;
    this.connecting = null;
  }
}
