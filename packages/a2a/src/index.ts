import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { type AgentCard, type Artifact, type Message, type Part, Role, type Task, TaskState } from "@a2a-js/sdk";
import { ClientFactory, ClientFactoryOptions, JsonRpcTransportFactory } from "@a2a-js/sdk/client";
import {
  AgentEvent,
  type AgentExecutor,
  DefaultRequestHandler,
  type ExecutionEventBus,
  InMemoryTaskStore,
  type RequestContext,
} from "@a2a-js/sdk/server";
import { agentCardHandler, jsonRpcHandler, UserBuilder } from "@a2a-js/sdk/server/express";
import express, { type Router } from "express";

/**
 * TravelPass on A2A v1.0 (@a2a-js/sdk 1.3.0): Agent Cards with the TravelPass + x402 extensions,
 * data-part messages with namespaced metadata (SDD §8.3 / §8.4), an Express mount and a client.
 * Payment data always comes from HSP - this module never builds x402 payment payloads.
 */
export const X402_EXTENSION_URI = "https://github.com/google-a2a/a2a-x402/v0.1";
export type { AgentCard, Message, Task };
export { Role, TaskState };

export type TravelPassExtParams = {
  institutionId: string;
  agentAddress: string;
  registry: { chainId: number; address: string };
  travelRuleThresholdUsd: "0";
  kya: true;
};

export function buildAgentCard(o: {
  name: string;
  description: string;
  url: string;
  version?: string;
  skills: { id: string; name: string; description: string; tags?: string[]; examples?: string[] }[];
  travelpassExtUri: string;
  travelpass: TravelPassExtParams;
  x402?: boolean;
  documentationUrl?: string;
}): AgentCard {
  const extensions = [
    {
      uri: o.travelpassExtUri,
      description: "TravelPass: Know-Your-Agent mandate inside the Travel Rule exchange; HSK registry + ledger",
      required: true,
      params: o.travelpass,
    },
  ];
  if (o.x402) {
    extensions.push({
      uri: X402_EXTENSION_URI,
      description: "x402 v2 via HashKey HSP (payment data produced by HSP, never by the agent)",
      required: true,
      params: undefined as never,
    });
  }
  return {
    name: o.name,
    description: o.description,
    supportedInterfaces: [{ url: o.url, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" }],
    provider: { organization: "TravelPass demo (fictional entities)", url: o.documentationUrl ?? o.url },
    version: o.version ?? "1.0.0",
    ...(o.documentationUrl ? { documentationUrl: o.documentationUrl } : {}),
    capabilities: { streaming: false, pushNotifications: false, extensions },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: o.skills.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      tags: s.tags ?? [],
      examples: s.examples ?? [],
      inputModes: ["application/json"],
      outputModes: ["application/json"],
      securityRequirements: [],
    })),
    signatures: [],
  } as AgentCard;
}

// ---------------------------------------------------------------- messages

export type Meta = Record<string, unknown>;

export const dataPart = (value: unknown, mediaType = "application/json"): Part =>
  ({ content: { $case: "data", value }, metadata: undefined, filename: "", mediaType }) as Part;
export const textPart = (value: string): Part =>
  ({ content: { $case: "text", value }, metadata: undefined, filename: "", mediaType: "text/plain" }) as Part;

export function buildMessage(o: {
  role: "user" | "agent";
  metadata: Meta;
  data?: unknown;
  text?: string;
  taskId?: string;
  contextId?: string;
  messageId?: string;
  extensions?: string[];
}): Message {
  const parts: Part[] = [];
  if (o.text) parts.push(textPart(o.text));
  if (o.data !== undefined) parts.push(dataPart(o.data));
  return {
    messageId: o.messageId ?? randomUUID(),
    contextId: o.contextId ?? "",
    taskId: o.taskId ?? "",
    role: o.role === "user" ? Role.ROLE_USER : Role.ROLE_AGENT,
    parts,
    metadata: o.metadata,
    extensions: o.extensions ?? [],
    referenceTaskIds: [],
  };
}

export function dataOf(m: Message | undefined): unknown {
  const p = m?.parts.find((x) => x.content?.$case === "data");
  return p?.content?.$case === "data" ? p.content.value : undefined;
}

export const TASK_STATE_NAME: Partial<Record<TaskState, string>> = {
  [TaskState.TASK_STATE_SUBMITTED]: "submitted",
  [TaskState.TASK_STATE_WORKING]: "working",
  [TaskState.TASK_STATE_COMPLETED]: "completed",
  [TaskState.TASK_STATE_FAILED]: "failed",
  [TaskState.TASK_STATE_CANCELED]: "canceled",
  [TaskState.TASK_STATE_INPUT_REQUIRED]: "input-required",
  [TaskState.TASK_STATE_REJECTED]: "rejected",
};

// ---------------------------------------------------------------- server

export type Incoming = {
  message: Message;
  metadata: Meta;
  data: unknown;
  taskId: string;
  contextId: string;
  existingTask?: Task;
};

export type Reply = {
  state: "input-required" | "working" | "completed" | "failed" | "canceled" | "rejected";
  metadata: Meta;
  data?: unknown;
  text?: string;
  artifacts?: { name: string; description: string; data: unknown; mediaType?: string }[];
};

const STATE: Record<Reply["state"], TaskState> = {
  "input-required": TaskState.TASK_STATE_INPUT_REQUIRED,
  working: TaskState.TASK_STATE_WORKING,
  completed: TaskState.TASK_STATE_COMPLETED,
  failed: TaskState.TASK_STATE_FAILED,
  canceled: TaskState.TASK_STATE_CANCELED,
  rejected: TaskState.TASK_STATE_REJECTED,
};

class TravelPassExecutor implements AgentExecutor {
  private readonly replies = new Map<string, Reply>();
  constructor(private readonly handle: (i: Incoming) => Promise<Reply>) {}

  async execute(ctx: RequestContext, bus: ExecutionEventBus): Promise<void> {
    const msg = ctx.userMessage;
    let reply = this.replies.get(msg.messageId);
    if (!reply) {
      try {
        reply = await this.handle({
          message: msg,
          metadata: (msg.metadata ?? {}) as Meta,
          data: dataOf(msg),
          taskId: ctx.taskId,
          contextId: ctx.contextId,
          ...(ctx.task ? { existingTask: ctx.task } : {}),
        });
      } catch (e) {
        reply = { state: "failed", metadata: { "travelpass.error": (e as Error).message } };
      }
      this.replies.set(msg.messageId, reply); // idempotent retries (same messageId)
    }
    const statusMessage = buildMessage({
      role: "agent",
      metadata: reply.metadata,
      data: reply.data,
      ...(reply.text ? { text: reply.text } : {}),
      taskId: ctx.taskId,
      contextId: ctx.contextId,
    });
    const artifacts: Artifact[] = (reply.artifacts ?? []).map((a) => ({
      artifactId: randomUUID(),
      name: a.name,
      description: a.description,
      parts: [dataPart(a.data, a.mediaType)],
      metadata: undefined,
      extensions: [],
    }));
    const task: Task = {
      id: ctx.taskId,
      contextId: ctx.contextId,
      status: { state: STATE[reply.state], message: statusMessage, timestamp: new Date().toISOString() },
      artifacts: [...(ctx.task?.artifacts ?? []), ...artifacts],
      history: [...(ctx.task?.history ?? []), msg, statusMessage],
      metadata: undefined,
    };
    bus.publish(AgentEvent.task(task));
    bus.finished();
  }

  async cancelTask(): Promise<void> {}
}

/** Mounts one A2A agent (JSON-RPC + Agent Card at /.well-known/agent-card.json) on a router. */
export function a2aRouter(card: AgentCard, handle: (i: Incoming) => Promise<Reply>): Router {
  const handler = new DefaultRequestHandler(card, new InMemoryTaskStore(), new TravelPassExecutor(handle));
  const router = express.Router();
  router.use("/.well-known/agent-card.json", agentCardHandler({ agentCardProvider: handler }));
  router.use(jsonRpcHandler({ requestHandler: handler, userBuilder: UserBuilder.noAuthentication }));
  return router;
}

// ---------------------------------------------------------------- outbound network guard

/**
 * Agent Cards are untrusted input, and the JSON-RPC endpoint inside a card decides where quote
 * requests, intents and payment status are sent. Discovery is therefore guarded: http(s) only, no
 * credentials in URLs, never link-local / cloud-metadata / unspecified / multicast targets, no
 * redirects, size-capped bodies, and a card may only name the endpoint it was discovered at.
 */
export type A2ANetworkPolicy = {
  /** Loopback and RFC 1918 / ULA / CGNAT IP literals. Default true: the demo and the isolated deployment run there. */
  allowPrivateNetwork?: boolean;
};
export const MAX_AGENT_CARD_BYTES = 64 * 1024;
export const MAX_A2A_RESPONSE_BYTES = 1024 * 1024;

/** A refusal that is never retried (unsafe target, endpoint binding mismatch, oversized or malformed response). */
export class A2ARefusal extends Error {
  override name = "A2ARefusal";
}

const ALWAYS_BLOCKED_HOSTS = new Set(["metadata.google.internal", "metadata", "metadata.azure.internal"]);

/** Expands an IPv6 literal (no brackets) to eight 16-bit groups; a dotted IPv4 tail is folded in. */
function ipv6Groups(host: string): number[] | null {
  if (isIP(host) !== 6) return null;
  let h = host.toLowerCase().split("%")[0] ?? "";
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (dotted) {
    const [o0, o1, o2, o3] = dotted.slice(1).map(Number) as [number, number, number, number];
    h = `${h.slice(0, -dotted[0].length)}${((o0 << 8) | o1).toString(16)}:${((o2 << 8) | o3).toString(16)}`;
  }
  const [head = "", tail] = h.split("::");
  const parse = (x: string) => (x ? x.split(":").map((g) => Number.parseInt(g, 16)) : []);
  const a = parse(head);
  const b = tail === undefined ? [] : parse(tail);
  const fill = tail === undefined ? [] : new Array<number>(Math.max(0, 8 - a.length - b.length)).fill(0);
  const g = [...a, ...fill, ...b];
  return g.length === 8 && g.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? g : null;
}

type HostClass = "public" | "private" | "blocked";

function classifyV4([a = 0, b = 0]: number[]): HostClass {
  if (a === 0 || (a === 169 && b === 254) || a >= 224) return "blocked"; // unspecified, link-local/metadata, multicast, reserved
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
  if (a === 100 && b >= 64 && b <= 127) return "private"; // CGNAT (100.100.100.200 is a metadata address on some clouds)
  return "public";
}

function classifyHost(hostname: string): HostClass {
  const host = hostname
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
    .replace(/\.$/, "");
  if (ALWAYS_BLOCKED_HOSTS.has(host)) return "blocked";
  if (host === "localhost" || host.endsWith(".localhost")) return "private";
  if (isIP(host) === 4) return classifyV4(host.split(".").map(Number));
  const g = ipv6Groups(host);
  if (!g) return "public"; // a DNS name: resolution-time (rebinding) checks are a documented residual risk
  const [g0 = 0, g1 = 0, , , , g5 = 0, g6 = 0, g7 = 0] = g;
  const embedded = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];
  if (g.slice(0, 5).every((x) => x === 0) && g5 === 0xffff) return classifyV4(embedded); // ::ffff:a.b.c.d
  if (g0 === 0x64 && g1 === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return classifyV4(embedded); // NAT64
  if (g.every((x) => x === 0)) return "blocked"; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g7 === 1) return "private"; // ::1
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00) return "blocked"; // link-local, multicast
  if (g0 === 0xfd00 && g1 === 0x0ec2) return "blocked"; // fd00:ec2::/32 cloud metadata
  if ((g0 & 0xfe00) === 0xfc00) return "private"; // ULA
  return "public";
}

/** Throws A2ARefusal unless `raw` is an acceptable outbound A2A target under `policy`. */
export function assertSafeAgentUrl(raw: string, policy: A2ANetworkPolicy = {}): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new A2ARefusal("refused A2A target: not a URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new A2ARefusal(`refused A2A target: ${u.protocol} scheme`);
  }
  if (u.username || u.password) throw new A2ARefusal("refused A2A target: credentials in URL");
  const cls = classifyHost(u.hostname);
  if (cls === "blocked") {
    throw new A2ARefusal(`refused A2A target: ${u.hostname} is a link-local, metadata or reserved address`);
  }
  if (cls === "private" && policy.allowPrivateNetwork === false) {
    throw new A2ARefusal(`refused A2A target: ${u.hostname} is a private-network address`);
  }
  return u;
}

const endpointKey = (u: URL) => `${u.origin}${u.pathname.replace(/\/+$/, "")}${u.search}`;

/** Every JSON-RPC endpoint in the card must be exactly the URL the card was discovered at. */
export function assertCardBinding(baseUrl: string, card: AgentCard, policy: A2ANetworkPolicy = {}): void {
  const expected = endpointKey(assertSafeAgentUrl(baseUrl, policy));
  const rpc = (card.supportedInterfaces ?? []).filter((i) => i.protocolBinding?.toUpperCase() === "JSONRPC");
  if (!rpc.length) throw new A2ARefusal("agent card has no JSON-RPC interface");
  for (const i of rpc) {
    if (typeof i.url !== "string" || endpointKey(assertSafeAgentUrl(i.url, policy)) !== expected) {
      throw new A2ARefusal(`agent card endpoint ${String(i.url)} is not the discovered endpoint ${expected}`);
    }
  }
}

async function readCapped(res: Response, max: number, what: string): Promise<Uint8Array> {
  if (Number(res.headers.get("content-length") ?? "0") > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new A2ARefusal(`${what} exceeds ${max} bytes`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  for (;;) {
    if (!reader) break;
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new A2ARefusal(`${what} exceeds ${max} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function guardedFetch(policy: A2ANetworkPolicy, maxBytes: number): typeof fetch {
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    assertSafeAgentUrl(url, policy);
    const res = await fetch(input, { ...init, redirect: "error" });
    const body = await readCapped(res, maxBytes, "A2A response");
    return new Response(body as unknown as ConstructorParameters<typeof Response>[0], {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };
  return f as typeof fetch;
}

function assertCardShape(v: unknown): asserts v is AgentCard {
  const c = v as Partial<AgentCard> | null;
  const ok =
    !!c &&
    typeof c === "object" &&
    typeof c.name === "string" &&
    Array.isArray(c.supportedInterfaces) &&
    c.supportedInterfaces.every((i) => !!i && typeof i.url === "string" && typeof i.protocolBinding === "string");
  if (!ok) throw new A2ARefusal("malformed agent card");
}

// ---------------------------------------------------------------- client

export type Sent = { state: string; metadata: Meta; data: unknown; taskId: string; contextId: string; task: Task };

export class A2AClient {
  private readonly factory: ClientFactory;
  private readonly clients = new Map<string, Awaited<ReturnType<ClientFactory["createFromUrl"]>>>();
  readonly cards = new Map<string, AgentCard>();
  private readonly policy: A2ANetworkPolicy;

  constructor(private readonly opts: { timeoutMs?: number; retries?: number } & A2ANetworkPolicy = {}) {
    this.policy = { allowPrivateNetwork: opts.allowPrivateNetwork ?? true };
    this.factory = new ClientFactory(
      ClientFactoryOptions.createFrom(ClientFactoryOptions.default, {
        transports: [new JsonRpcTransportFactory({ fetchImpl: guardedFetch(this.policy, MAX_A2A_RESPONSE_BYTES) })],
      }),
    );
  }

  private async client(baseUrl: string) {
    let c = this.clients.get(baseUrl);
    if (!c) {
      const card = this.cards.get(baseUrl) ?? (await this.card(baseUrl));
      assertCardBinding(baseUrl, card, this.policy); // also covers cards placed in the cache directly
      c = await this.factory.createFromAgentCard(card);
      this.clients.set(baseUrl, c);
    }
    return c;
  }

  /** Fetches, validates and caches an Agent Card (discovery). */
  async card(baseUrl: string): Promise<AgentCard> {
    assertSafeAgentUrl(baseUrl, this.policy);
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/.well-known/agent-card.json`, {
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
      redirect: "error",
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`agent card ${baseUrl}: HTTP ${res.status}`);
    }
    const bytes = await readCapped(res, MAX_AGENT_CARD_BYTES, "agent card");
    let card: unknown;
    try {
      card = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new A2ARefusal("malformed agent card");
    }
    assertCardShape(card);
    assertCardBinding(baseUrl, card, this.policy);
    this.cards.set(baseUrl, card);
    return card;
  }

  /**
   * Sends one message (15 s timeout, 2 retries with jitter). Retries reuse the messageId, and the
   * server answers a repeated messageId from cache, so a retry never repeats a side effect.
   */
  async send(
    baseUrl: string,
    o: { metadata: Meta; data?: unknown; taskId?: string; contextId?: string; extensions?: string[] },
  ): Promise<Sent> {
    const message = buildMessage({ role: "user", ...o });
    const retries = this.opts.retries ?? 2;
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const client = await this.client(baseUrl);
        const result = await client.sendMessage(
          {
            tenant: "",
            message,
            configuration: {
              acceptedOutputModes: ["application/json"],
              taskPushNotificationConfig: undefined,
              returnImmediately: false,
            },
            metadata: undefined,
          } as never,
          {
            signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
            // activate the extensions this client supports (TravelPass + x402-via-HSP)
            serviceParameters: { "A2A-Extensions": this.requiredExtensions(baseUrl).join(", ") },
          },
        );
        const task = result as Task;
        if (!task || !("status" in task)) throw new Error("expected a task from the agent");
        const sm = task.status?.message;
        return {
          state: TASK_STATE_NAME[task.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED] ?? "unknown",
          metadata: (sm?.metadata ?? {}) as Meta,
          data: dataOf(sm),
          taskId: task.id,
          contextId: task.contextId,
          task,
        };
      } catch (e) {
        lastError = e;
        if (e instanceof A2ARefusal || (e as { cause?: unknown } | null)?.cause instanceof A2ARefusal) break;
        if (attempt < retries) await new Promise((r) => setTimeout(r, 250 * (attempt + 1) + Math.random() * 250));
      }
    }
    throw new Error(`A2A ${baseUrl}: ${(lastError as Error)?.message ?? lastError}`);
  }

  private requiredExtensions(baseUrl: string): string[] {
    const ext = this.cards.get(baseUrl)?.capabilities?.extensions ?? [];
    return ext.filter((e) => e.required).map((e) => e.uri);
  }

  artifactData(t: Task): unknown[] {
    return t.artifacts.map((a) => dataOf({ parts: a.parts } as Message));
  }
}
