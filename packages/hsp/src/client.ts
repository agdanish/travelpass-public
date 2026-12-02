import { feeEvidenceAvailable } from "./fee-evidence";
import { args, type ToolSchemas } from "./mcp/args";
import {
  normalizeChainConfig,
  normalizeCreatedOrder,
  normalizeFinalized,
  normalizeOrder,
  normalizePaymentStatus,
  normalizePrepared,
  normalizeSubmitted,
} from "./mcp/normalize";
import { HSP_TOOLS, type HspCallRecord, type HspClient, HspError, type HspToolName, type HspTransport } from "./types";

/**
 * Implements HspClient over any transport (in-process mock or MCP). The same code path runs in the
 * sandbox and live; only the transport differs. Resolves prefixed tool names, requires all 8 tools
 * (especially finalize_payment) and records every call.
 */
export class HspAdapter implements HspClient {
  private names: Partial<Record<HspToolName, string>> | null = null;
  private schemas: ToolSchemas = {};

  constructor(
    private readonly transport: HspTransport,
    private readonly opts: { onCall?: (r: HspCallRecord) => void } = {},
  ) {}

  get mode() {
    return this.transport.mode;
  }

  health() {
    return this.transport.health();
  }

  listTools() {
    return this.transport.listTools();
  }

  /** Resolve tool names (prefixes vary) and keep the live input schemas. Stops if any tool is missing. */
  async init(): Promise<void> {
    if (this.names) return;
    const tools = await this.transport.listTools();
    const names: Partial<Record<HspToolName, string>> = {};
    for (const t of HSP_TOOLS) {
      const hit =
        tools.find((x) => x.name === t) ??
        tools.find((x) => x.name.endsWith(`__${t}`) || x.name.endsWith(`.${t}`) || x.name.endsWith(`_${t}`));
      if (hit) {
        names[t] = hit.name;
        this.schemas[t] = hit.inputSchema;
      }
    }
    const missing = HSP_TOOLS.filter((t) => !names[t]);
    if (missing.length) {
      throw new HspError("TOOLS_MISSING", `HSP is missing tools: ${missing.join(", ")} - stop (guide)`);
    }
    this.names = names;
  }

  private async call(tool: HspToolName, a: Record<string, unknown>): Promise<unknown> {
    await this.init();
    const startedAt = new Date();
    try {
      const result = await this.transport.call(this.names?.[tool] ?? tool, a);
      this.opts.onCall?.({
        tool,
        args: a,
        result,
        startedAt: startedAt.toISOString(),
        ms: Date.now() - startedAt.getTime(),
      });
      return result;
    } catch (e) {
      const err = e instanceof HspError ? e : new HspError("TRANSPORT", (e as Error).message, tool);
      this.opts.onCall?.({
        tool,
        args: a,
        error: { code: err.code, message: err.message },
        startedAt: startedAt.toISOString(),
        ms: Date.now() - startedAt.getTime(),
      });
      throw e;
    }
  }

  async getChainConfig() {
    return normalizeChainConfig(await this.call("get_chain_config", {}));
  }
  async createOrder(i: Parameters<HspClient["createOrder"]>[0]) {
    await this.init();
    return normalizeCreatedOrder(await this.call("create_order", args.createOrder(this.schemas, i)));
  }
  async getOrder(flowId: string) {
    await this.init();
    return normalizeOrder(await this.call("get_order", args.getOrder(this.schemas, flowId)), flowId);
  }
  async estimateFee(i: Parameters<HspClient["estimateFee"]>[0]) {
    await this.init();
    const result = await this.call("estimate_fee", args.estimateFee(this.schemas, i));
    if (!feeEvidenceAvailable(result))
      throw new HspError("FEE_UNAVAILABLE", "fee estimator did not return structured data", "estimate_fee");
    return result;
  }
  async preparePayment(i: Parameters<HspClient["preparePayment"]>[0]) {
    await this.init();
    return normalizePrepared(await this.call("prepare_payment", args.preparePayment(this.schemas, i)));
  }
  async finalizePayment(i: Parameters<HspClient["finalizePayment"]>[0]) {
    await this.init();
    return normalizeFinalized(await this.call("finalize_payment", args.finalizePayment(this.schemas, i)));
  }
  async submitPayment(i: { paymentMandateJson: unknown }) {
    await this.init();
    return normalizeSubmitted(await this.call("submit_payment", args.submitPayment(this.schemas, i)));
  }
  async queryPayment(i: Parameters<HspClient["queryPayment"]>[0]) {
    await this.init();
    return normalizePaymentStatus(await this.call("query_payment", args.queryPayment(this.schemas, i)));
  }
  async close() {
    await this.transport.close?.();
  }
}
