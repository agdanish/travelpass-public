import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { a2aRouter, buildAgentCard } from "@travelpass/a2a";
import { chainInfo, explorerAddressUrl, explorerTxUrl, fromRoot } from "@travelpass/config";
import { canonicalHash, parseUsd, REASON_TEXT, type ReasonCode } from "@travelpass/core";
import { formatResultReport } from "@travelpass/hsp";
import express, { type NextFunction, type Request, type Response } from "express";
import { type Address, getAddress, type Hex, isAddress } from "viem";
import { recoverAnchor } from "./anchor-recovery";
import { authorityKey } from "./authorization";
import { flowProvenance, verifyFlowProvenance } from "./decision-provenance";
import type { FlowData, FlowRunner, Scenario } from "./flow";
import { AdministrativeCommandRefused, type InstitutionService } from "./institution-remote";
import { modelDriven, OBJECTIVE_MAX_CHARS, procurementFromText } from "./objective";
import { exportProofBundle } from "./proof-bundle";
import { reconcileFlow } from "./reconciliation";
import { openRecord } from "./regulator";
import type { Runtime } from "./runtime";
import { toJson } from "./store";
import type { VendorAgent } from "./vendor";
import { AGENTS, type AgentId, agentUrl, INSTITUTIONS, type InstitutionId, PRINCIPALS } from "./world";

export type Services = {
  nodes: Record<InstitutionId, InstitutionService>;
  vendors: Partial<Record<AgentId, VendorAgent>>;
  runner: FlowRunner;
  payerSigner: import("./payer-signer").PayerSigner;
};

const send = (res: Response, body: unknown, status = 200) => {
  res.status(status).type("application/json").send(toJson(body));
};

/** Express 5 app: REST + SSE (SDD §9.1), A2A servers, and the built web app. */
export function createApp(rt: Runtime, s: Services) {
  const app = express();
  app.disable("x-powered-by");
  // Reads stay public for the prototype. State changes are refused from any cross-origin page that is not an
  // allowlisted development origin: otherwise a web page could POST "human" approvals to a judge's local sandbox,
  // whose credentials are deliberately open.
  const allowedOrigins = new Set(
    ["http://localhost:5173", "http://127.0.0.1:5173", ...(process.env.CORS_ORIGINS ?? "").split(",")]
      .map((o) => o.trim())
      .filter(Boolean),
  );
  // DNS-rebinding guard for the credential-free sandbox: an attacker page that rebinds its own domain to this host
  // would pass the same-origin check below (Origin and Host both carry the attacker's name), so the Host header
  // itself must be a local name or the configured public base URL.
  const sandboxHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
  try {
    sandboxHosts.add(new URL(rt.baseUrl).hostname);
  } catch {
    /* no configured public host */
  }
  for (const h of (process.env.SANDBOX_ALLOWED_HOSTS ?? "").split(",")) if (h.trim()) sandboxHosts.add(h.trim());
  app.use((req, res, next) => {
    if (rt.hsp.mode !== "mock") return next();
    let hostname = "";
    try {
      hostname = new URL(`http://${req.headers.host ?? ""}`).hostname;
    } catch {
      hostname = "";
    }
    if (!sandboxHosts.has(hostname)) return res.status(421).json({ error: "unrecognized Host for the local sandbox" });
    return next();
  });
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    let sameOrigin = false;
    try {
      sameOrigin = !!origin && new URL(origin).host === req.headers.host;
    } catch {
      sameOrigin = false;
    }
    const readOnly = req.method === "GET" || req.method === "HEAD";
    if (origin && !sameOrigin && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "content-type, authorization, idempotency-key");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST");
    } else if (readOnly) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    } else if (origin && !sameOrigin) {
      return send(res, { error: "cross-origin state change refused" }, 403);
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: "1mb" }));

  const sandbox = rt.hsp.mode === "mock";
  type Role = "admin" | "approver" | "regulator" | "integrator";
  /** Compares a presented Authorization header with the expected one in constant time (no early exit on a prefix). */
  const sameHeader = (got: string | undefined, want: string) => {
    const a = Buffer.from(got ?? "");
    const b = Buffer.from(want);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  /** Accepts any of the listed roles. Each role has its own credential; an integrator can never approve. */
  const auth =
    (...kinds: Role[]) =>
    (req: Request, res: Response, next: NextFunction) => {
      const kind = kinds[0] as Role;
      for (const k of kinds) {
        const token = rt.keys.tokens[k];
        if (token === "sandbox" && sandbox) return next();
        if (token && sameHeader(req.headers.authorization, `Bearer ${token}`)) return next();
      }
      if (kind === "regulator")
        rt.store.logRegulatorAccess(String(req.body?.recordId ?? "unavailable"), "unauthenticated", {
          allChecksPass: false,
          outcome: "denied",
          reason: "regulator credential required",
        });
      return send(res, { error: `${kind} token required` }, 401);
    };

  // ---------------------------------------------------------------- A2A
  // Explicit human withdrawal of the current deployment's authority. Does not cancel signatures already issued to HSP.
  app.post("/api/authorities/current/withdraw", auth("approver"), (req, res) => {
    if (req.body?.mandateId !== rt.procurementMandate.authority.mandateId)
      return send(res, { error: "current mandateId required" }, 400);
    const state = rt.store.revokeAuthority(authorityKey(rt.procurementMandate));
    return send(res, { ...state, scope: "this deployment's controlled signer", cancelsIssuedSignatures: false });
  });

  for (const v of Object.values(s.vendors)) if (v) app.use(`/a2a/agents/${v.def.id}`, v.router());
  for (const n of Object.values(s.nodes)) app.use(`/a2a/institutions/${n.def.id}`, n.router());
  const proc = AGENTS.procurement;
  app.use(
    "/a2a/agents/procurement",
    a2aRouter(
      buildAgentCard({
        name: proc.name,
        description: "Payment Agent for Mirae Robotics (fictional) - pays through HashKey HSP with a signed mandate",
        url: agentUrl(rt.baseUrl, "procurement"),
        skills: [{ id: "procure", name: "Procure data", description: "Buys datasets within its signed mandate" }],
        travelpassExtUri: rt.env.TRAVELPASS_EXT_URI,
        travelpass: {
          institutionId: proc.institutionId,
          agentAddress: rt.address(proc.keyRole),
          registry: { chainId: rt.ledger.chainId, address: rt.ledger.deployment.registry },
          travelRuleThresholdUsd: "0",
          kya: true,
        },
      }),
      async () => ({ state: "rejected", metadata: { "travelpass.error": "the payer agent does not take orders" } }),
    ),
  );

  // ---------------------------------------------------------------- status
  app.get("/health", async (_req, res) => {
    const hsp = await rt.hsp.health().catch((e: Error) => ({ ok: false, detail: e.message }));
    send(res, {
      ok: true,
      mode: sandbox ? "sandbox" : "live",
      hspMode: rt.hsp.mode,
      approvalMode: rt.env.APPROVAL_MODE,
      ledgerChainId: rt.ledger.chainId,
      settlementChainId: rt.settlement.chainId,
      hsp,
    });
  });

  app.get("/api/world", async (_req, res) => {
    const reg = rt.ledger.registry;
    const institutions = await Promise.all(
      Object.values(INSTITUTIONS).map(async (i) => ({ ...i, onchain: await reg.getInstitution(i.id) })),
    );
    const agents = await Promise.all(
      Object.values(AGENTS).map(async (a) => {
        const address = rt.address(a.keyRole);
        const onchain = await reg.getAgent(address);
        const freeze = rt.store.getKv<{ txHash: Hex; blockTime: string; by: string }>(
          `freeze:${address.toLowerCase()}`,
        );
        return {
          id: a.id,
          name: a.name,
          role: a.role,
          institutionId: a.institutionId,
          principal: { id: a.principalId, legalName: PRINCIPALS[a.principalId].legalName },
          address,
          addressUrl: explorerAddressUrl(rt.ledger.chainId, address),
          offers: a.offers,
          cardUrl: `${agentUrl(rt.baseUrl, a.id)}/.well-known/agent-card.json`,
          onchain,
          freeze,
        };
      }),
    );
    const d = rt.ledger.deployment;
    send(res, {
      mode: sandbox ? "sandbox" : "live",
      merchantName: rt.merchantName,
      fictional: "All institutions, companies and people shown are fictional. Prototype - not legal compliance.",
      ledger: {
        chainId: rt.ledger.chainId,
        label: chainInfo(rt.ledger.chainId).label,
        registry: d.registry,
        ledger: d.ledger,
        registryUrl: explorerAddressUrl(rt.ledger.chainId, d.registry),
        ledgerUrl: explorerAddressUrl(rt.ledger.chainId, d.ledger),
      },
      settlement: {
        chainId: rt.settlement.chainId,
        label: chainInfo(rt.settlement.chainId).label,
        token: rt.settlement.token,
      },
      mandate: { ...rt.procurementMandate.authority, signature: rt.procurementMandate.signature },
      institutions,
      agents,
      reasons: REASON_TEXT,
    });
  });

  // ---------------------------------------------------------------- flows
  app.get("/api/flows/:id/reconcile", auth("approver", "integrator"), async (req, res) => {
    const from = typeof req.query.fromBlock === "string" ? req.query.fromBlock : undefined;
    if (from !== undefined && !/^\d{1,20}$/.test(from))
      return send(res, { error: "fromBlock must be an unsigned block number" }, 400);
    try {
      return send(res, await reconcileFlow(rt, req.params.id as string, from === undefined ? undefined : BigInt(from)));
    } catch {
      return send(res, { error: "Reconciliation evidence unavailable; do not submit a replacement payment" }, 409);
    }
  });
  // Owner-gated settlement-anchor recovery. Dry run unless execute=true AND confirmRecordId is typed back.
  app.post("/api/flows/:id/recover-anchor", auth("approver"), async (req, res) => {
    const from = req.body?.fromBlock;
    if (from !== undefined && !(typeof from === "string" && /^\d{1,20}$/.test(from)))
      return send(res, { error: "fromBlock must be an unsigned block number string" }, 400);
    if (req.body?.execute !== undefined && typeof req.body.execute !== "boolean")
      return send(res, { error: "execute must be a boolean" }, 400);
    try {
      const result = await recoverAnchor(rt, s.nodes, req.params.id as string, {
        isRunning: (id) => s.runner.isRunning(id),
        execute: req.body?.execute === true,
        ...(typeof req.body?.confirmRecordId === "string" ? { confirmRecordId: req.body.confirmRecordId } : {}),
        ...(typeof req.body?.confirmPlanHash === "string" ? { confirmPlanHash: req.body.confirmPlanHash } : {}),
        ...(from !== undefined ? { fromBlock: BigInt(from) } : {}),
      });
      return send(res, result, result.status === "refused" ? 409 : result.status === "in-progress" ? 423 : 200);
    } catch {
      return send(res, { error: "Recovery evidence unavailable; do not submit a replacement payment" }, 409);
    }
  });
  /**
   * Autonomous procurement from a natural-language objective (approver only). The model proposes bounded fields; the
   * coordinator maps them deterministically to the request (objective.ts). `requireModel: true` refuses to start any
   * flow unless the model's own validated answer was used, so no payment is started for a run that would not be
   * AI-driven. Every deterministic control and owner approval of the PROCURE flow applies unchanged.
   */
  app.post("/api/flows/objective", auth("approver"), async (req, res) => {
    const b = req.body as Record<string, unknown> | undefined;
    if (
      !b ||
      typeof b !== "object" ||
      Array.isArray(b) ||
      Object.keys(b).some((k) => k !== "objective" && k !== "requireModel") ||
      typeof b.objective !== "string" ||
      b.objective.trim().length < 10 ||
      b.objective.length > OBJECTIVE_MAX_CHARS ||
      (b.requireModel !== undefined && typeof b.requireModel !== "boolean")
    )
      return send(
        res,
        { error: `objective (10-${OBJECTIVE_MAX_CHARS} characters) and optional requireModel only` },
        400,
      );
    const key = req.header("idempotency-key");
    if (key && !/^[a-zA-Z0-9:_-]{1,128}$/.test(key)) return send(res, { error: "invalid idempotency key" }, 400);
    const objective = b.objective.trim();
    const requireModel = b.requireModel === true;
    const fingerprint = canonicalHash({ scenario: "PROCURE", objective, requireModel });
    try {
      const prior = key ? rt.store.idempotentPrevious(`objective:${key}`, fingerprint) : null;
      if (prior) return send(res, prior, 200);
      const { request, provenance } = await procurementFromText(rt, objective);
      const summary = {
        source: provenance.source,
        fallbackUsed: provenance.fallbackUsed,
        provider: provenance.provider,
        model: provenance.responseModel ?? provenance.requestedModel,
        responseId: provenance.responseId,
        structured: provenance.structured,
        weights: provenance.weights,
        note: provenance.note,
      };
      if (requireModel && !modelDriven(provenance))
        return send(res, { error: "model_not_used", detail: "nothing was started", interpretation: summary }, 409);
      const create = () => ({ ...s.runner.start("PROCURE", { procurement: request }), interpretation: summary });
      send(res, key ? rt.store.idempotentRequest(`objective:${key}`, fingerprint, create) : create(), 201);
    } catch (error) {
      send(res, { error: (error as Error).message.split("\n")[0] }, 409);
    }
  });
  app.post("/api/flows", auth("approver"), (req, res) => {
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).some((field) => field !== "scenario" && field !== "goal") ||
      (req.body.goal !== undefined && (typeof req.body.goal !== "string" || req.body.goal.length > 200))
    )
      return send(res, { error: "Only scenario and an optional goal of at most 200 characters are supported" }, 400);
    const scenario = req.body.scenario as Scenario;
    if (!["S1", "S2", "S3", "S5", "S5b"].includes(scenario))
      return send(res, { error: "scenario must be S1|S2|S3|S5|S5b" }, 400);
    const goal = req.body.goal as string | undefined;
    const key = req.header("idempotency-key");
    if (key && !/^[a-zA-Z0-9:_-]{1,128}$/.test(key)) return send(res, { error: "invalid idempotency key" }, 400);
    try {
      const create = () => s.runner.start(scenario, goal ? { goal } : {});
      send(res, key ? rt.store.idempotentRequest(key, canonicalHash({ scenario, goal }), create) : create(), 201);
    } catch (error) {
      send(res, { error: (error as Error).message }, 409);
    }
  });
  /**
   * Versioned external-integration API. An institution submits a structured payment intent against the registered
   * vendor catalogue; the same deterministic clearance, exact-payment consent, signer and approval controls apply.
   * Idempotency-Key is mandatory: a timeout is an uncertain outcome, never a reason to create a replacement.
   */
  app.post("/api/v1/payment-intents", auth("integrator"), (req, res) => {
    const b = req.body as Record<string, unknown> | undefined;
    const fields = ["vendor", "sku", "purpose", "maxUsd", "reference"];
    if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).some((k) => !fields.includes(k)))
      return send(res, { error: "invalid_request", detail: `only ${fields.join(", ")} are accepted` }, 400);
    const vendor = String(b.vendor ?? "") as AgentId;
    const offer = s.vendors[vendor] ? AGENTS[vendor].offers.find((o) => o.sku === b.sku) : undefined;
    if (!offer) return send(res, { error: "unknown_vendor_or_sku", detail: "vendor and sku must be registered" }, 422);
    if (b.purpose !== "dataset" && b.purpose !== "data-feed")
      return send(res, { error: "invalid_purpose", detail: "purpose must be dataset or data-feed" }, 400);
    if (typeof b.maxUsd !== "string" || !/^\d{1,6}\.\d{2}$/.test(b.maxUsd) || parseUsd(b.maxUsd) <= 0n)
      return send(res, { error: "invalid_max_usd", detail: "maxUsd must be a positive decimal with 2 places" }, 400);
    if (typeof b.reference !== "string" || !/^[A-Za-z0-9:_-]{1,64}$/.test(b.reference))
      return send(res, { error: "invalid_reference", detail: "reference must match [A-Za-z0-9:_-]{1,64}" }, 400);
    const key = req.header("idempotency-key");
    if (!key || !/^[a-zA-Z0-9:_-]{1,128}$/.test(key))
      return send(res, { error: "idempotency_key_required", detail: "send a unique Idempotency-Key header" }, 400);
    const intent = {
      vendor,
      sku: String(b.sku),
      purpose: b.purpose,
      maxUsd: b.maxUsd,
      reference: b.reference,
    } as const;
    try {
      const create = () => {
        const { flowId } = s.runner.start("INTENT", { intent });
        return { intentId: flowId, flowId, status: "accepted", statusUrl: `/api/v1/payment-intents/${flowId}` };
      };
      send(res, rt.store.idempotentRequest(`intent:${key}`, canonicalHash(intent), create), 201);
    } catch (error) {
      send(res, { error: "conflict", detail: (error as Error).message }, 409);
    }
  });
  app.get("/api/v1/payment-intents/:id", (req, res) => {
    const f = rt.store.getFlow(req.params.id);
    const data = f?.data as FlowData | undefined;
    if (!f || !data?.intent) return send(res, { error: "not_found" }, 404);
    const decision =
      f.state === "DONE"
        ? "settled"
        : f.state === "REFUSED" || f.state === "VOIDED"
          ? "refused"
          : f.state === "FAILED"
            ? "failed"
            : "pending";
    send(res, {
      intentId: f.id,
      intent: data.intent,
      state: f.state,
      decision,
      terminal: ["settled", "refused", "failed"].includes(decision),
      reasonCode: f.reason ?? null,
      reasonDetail:
        decision === "refused" || decision === "failed"
          ? (([...rt.store.events(f.id)].reverse().find((e) => e.state === f.state)?.detail as string | undefined) ??
            data.error ??
            null)
          : null,
      institutionDecision:
        ([...rt.store.events(f.id)].reverse().find((e) => e.state === f.state)?.data as { decision?: unknown })
          ?.decision ?? null,
      // F8: coordinator-cancellation | institutional-refusal | regulator-intervention (verify at provenanceUrl).
      decisionProvenance: flowProvenance(rt.store.events(f.id))?.kind ?? null,
      provenanceUrl: `/api/flows/${f.id}/provenance`,
      // Separate facts, never collapsed: settlement does not imply delivery, and no dispute is auto-resolved.
      lifecycle: {
        payment: data.verification?.ok ? "settlement-verified" : data.payment ? data.payment.status : "none",
        delivery: data.delivered
          ? "integrity-verified"
          : data.dispute
            ? "failed"
            : decision === "pending"
              ? "pending"
              : "none",
        dispute: data.dispute ? data.dispute.status : data.delivered ? "not-assessed" : "none",
      },
      dispute: data.dispute ?? null,
      clearanceTx: data.clearance?.txHash ?? null,
      payment: data.payment ? { status: data.payment.status, txHash: data.payment.txHash } : null,
      proofUrl: decision === "settled" ? `/api/proof/bundles/${f.id}` : null,
      reconcileUrl: `/api/flows/${f.id}/reconcile`,
    });
  });
  app.get("/api/flows", (_req, res) => send(res, rt.store.listFlows(100)));
  app.get("/api/flows/:id", (req, res) => {
    const f = rt.store.getFlow(req.params.id);
    if (!f) return send(res, { error: "not found" }, 404);
    send(res, {
      ...f,
      events: rt.store.events(f.id),
      approvals: rt.store.approvals({ flowId: f.id }),
      // Raw finalize/submit arguments can contain a usable payment authorization. Never expose them through this public view.
      hspCalls: rt.store.hspCalls(f.id).map(({ tool, at, ms }) => ({ tool, at, ms })),
    });
  });

  const sse = (req: Request, res: Response, flowId?: string) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    if (flowId) for (const e of rt.store.events(flowId)) res.write(`data: ${toJson(e)}\n\n`);
    const off = rt.events.subscribe((e) => {
      if (!flowId || e.flowId === flowId) res.write(`data: ${toJson(e)}\n\n`);
    });
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.on("close", () => {
      clearInterval(ping);
      off();
    });
  };
  // F8: who ended this flow - coordinator cancellation, institutional refusal or regulator intervention - re-verified
  // against the registry signer and the ledger record, not taken from the coordinator's own labels.
  app.get("/api/flows/:id/provenance", async (req, res) => {
    const f = rt.store.getFlow(req.params.id);
    const data = f?.data as FlowData | undefined;
    if (!f || !data) return send(res, { error: "not found" }, 404);
    const provenance = flowProvenance(rt.store.events(f.id));
    try {
      const verification = await verifyFlowProvenance(
        {
          chainId: rt.ledger.chainId,
          ledger: rt.ledger.deployment.ledger,
          signerOf: async (id) => (await rt.ledger.registry.getInstitution(id))?.signer ?? null,
          getRecord: (id) => rt.ledger.ledger.getRecord(id),
        },
        { id: f.id, recordId: data.recordId, provenance },
      );
      send(res, {
        flowId: f.id,
        recordId: data.recordId,
        state: f.state,
        reason: f.reason ?? null,
        provenance,
        verification,
      });
    } catch (e) {
      send(res, { error: (e as Error).message }, 502);
    }
  });
  app.get("/api/flows/:id/events", (req, res) => sse(req, res, req.params.id));
  app.get("/api/events", (req, res) => sse(req, res));

  // ---------------------------------------------------------------- approvals (human only)
  app.get("/api/approvals", (req, res) =>
    send(res, rt.store.approvals({ ...(req.query.status ? { status: String(req.query.status) } : {}) })),
  );
  for (const action of ["approve", "decline"] as const) {
    app.post(`/api/approvals/:id/${action}`, auth("approver"), (req, res) => {
      // The evidence records the channel the human used; anything but the owner terminal tool is the web UI.
      const by = req.body?.via === "terminal" ? "human (terminal)" : "human (web UI)";
      // A step-up approval may carry the principal's own EIP-712 signature over the shown StepUpApproval (F2).
      const principalSignature =
        action === "approve" && typeof req.body?.principalSignature === "string"
          ? String(req.body.principalSignature)
          : undefined;
      try {
        send(
          res,
          rt.approvals.decide(
            String(req.params.id),
            action === "approve" ? "approved" : "declined",
            by,
            principalSignature ? { principalSignature } : {},
          ),
        );
      } catch (e) {
        send(res, { error: (e as Error).message }, 409);
      }
    });
  }

  // ---------------------------------------------------------------- institutions: freeze / unfreeze
  app.post("/api/institutions/:id/agents/:address/status", auth("admin"), async (req, res) => {
    const node = s.nodes[req.params.id as InstitutionId];
    const address = String(req.params.address);
    const status = String(req.body?.status ?? "");
    if (!node || !isAddress(address) || !["Frozen", "Active"].includes(status)) {
      return send(res, { error: "institution, address and status (Frozen|Active) required" }, 400);
    }
    const agent = Object.values(AGENTS).find((a) => rt.address(a.keyRole).toLowerCase() === address.toLowerCase());
    if (!agent || agent.institutionId !== node.def.id)
      return send(res, { error: "agent is not a customer of this institution" }, 403);
    try {
      const reason = status === "Frozen" ? String(req.body?.reason ?? "SUSPICIOUS_ACTIVITY") : "";
      const tx = await node.setAgentStatus(getAddress(address) as Address, status as "Frozen" | "Active", reason);
      send(res, {
        txHash: tx.hash,
        blockTime: tx.blockTimestamp,
        url: explorerTxUrl(rt.ledger.chainId, tx.hash) ?? null,
        status,
      });
    } catch (e) {
      // Isolated topology: freeze / unfreeze is institution administration, not a coordinator power (F3).
      send(res, { error: (e as Error).message }, e instanceof AdministrativeCommandRefused ? 403 : 500);
    }
  });

  // ---------------------------------------------------------------- records (chain reader) + regulator
  app.get("/api/records", async (_req, res) => {
    const records = await rt.ledger.ledger.listRecords({ limit: 200 });
    send(
      res,
      records.map((r) => ({
        ...r,
        reasonText: r.reasonCode ? (REASON_TEXT[r.reasonCode as ReasonCode] ?? null) : null,
        txs: rt.store
          .chainTxs({ recordId: r.recordId })
          .map((t) => ({ ...t, url: explorerTxUrl(rt.ledger.chainId, String(t.hash)) ?? null })),
      })),
    );
  });
  app.get("/api/records/:recordId", async (req, res) => {
    try {
      const r = await rt.ledger.ledger.getRecord(req.params.recordId as Hex);
      send(res, { ...r, txs: rt.store.chainTxs({ recordId: r.recordId }) });
    } catch (e) {
      send(res, { error: (e as Error).message }, 400);
    }
  });
  app.post("/api/regulator/open", auth("regulator"), async (req, res) => {
    try {
      send(
        res,
        await openRecord(rt, s.nodes, String(req.body?.recordId) as Hex, "Demo Supervisory Authority (fictional)"),
      );
    } catch (e) {
      send(res, { error: (e as Error).message }, 400);
    }
  });
  app.get("/api/regulator/log", auth("regulator"), (_req, res) => send(res, rt.store.regulatorAccessLog()));

  // ---------------------------------------------------------------- proof (SDD §15.3)
  app.get("/api/proof/bundles/:flowId", async (req, res) => {
    try {
      const bundle = await exportProofBundle(rt, s.nodes, req.params.flowId as string);
      if (!bundle) return send(res, { error: "flow not found" }, 404);
      res.setHeader("Content-Disposition", 'attachment; filename="travelpass-proof.json"');
      return send(res, bundle);
    } catch {
      return send(
        res,
        { error: "Consent-bound proof bundle unavailable; historical receipts do not prove current authorization" },
        409,
      );
    }
  });
  app.get("/api/proof", async (_req, res) => {
    const records = await rt.ledger.ledger.listRecords({ limit: 500 });
    const count = (st: string) => records.filter((r) => r.status === st).length;
    const recordLine = (flowId: unknown) => {
      const f = rt.store.getFlow(String(flowId));
      if (!f) return "TravelPass record: unavailable";
      const d = f.data as { recordId?: string; txs?: { kind: string; hash: string }[]; verification?: { ok: boolean } };
      const tx = (k: string) => d.txs?.find((t) => t.kind === k)?.hash ?? "unavailable";
      return `TravelPass record: ${d.recordId ?? "unavailable"} · cleared ${tx("attest")} · settled ${tx("settle")} · verified on-chain by TravelPass ${d.verification?.ok ? "✓" : "✗"}`;
    };
    const payments = (rt.store.hspPayments() as Record<string, unknown>[]).map(
      (p): Record<string, unknown> => ({
        ...p,
        report: `${sandbox ? "SIMULATED (mock HSP, local anvil) - not an HSP QA result\n" : ""}${formatResultReport({
          status: p.status as string,
          merchantName: rt.merchantName,
          attributionVerified: p.attributionVerified as boolean | null,
          network: p.network as string | null,
          tokenTotalRaw: p.tokenTotalRaw as string,
          toPayAddress: p.toPayAddress as string | null,
          payerAddress: p.payerAddress as string | null,
          txHash: p.txHash as string | null,
        })}\n${recordLine(p.flowId)}`,
      }),
    );
    const d = rt.ledger.deployment;
    send(res, {
      generatedAt: new Date().toISOString(),
      mode: sandbox ? "sandbox (simulated payment rail)" : "live (HSP QA)",
      merchantName: rt.merchantName,
      contracts: {
        chainId: d.chainId,
        registry: { address: d.registry, url: explorerAddressUrl(d.chainId, d.registry) ?? null },
        ledger: { address: d.ledger, url: explorerAddressUrl(d.chainId, d.ledger) ?? null },
        deployBlock: d.deployBlock,
        gitCommit: d.gitCommit,
      },
      counters: {
        records: records.length,
        cleared: count("Cleared"),
        settled: count("Settled"),
        refused: count("Refused"),
        voided: count("Voided"),
        hspPaymentsSafeOrFinalAttributed: payments.filter(
          (p) => ["payment-safe", "payment-finalized"].includes(String(p.status)) && p.attributionVerified === true,
        ).length,
      },
      payments,
    });
  });

  // ---------------------------------------------------------------- web app (built SPA)
  const web = fromRoot("apps", "web", "dist");
  if (existsSync(join(web, "index.html"))) {
    app.use(express.static(web, { index: "index.html", maxAge: "1h" }));
    app.get(/^\/(?!api|a2a|health).*/, (_req, res) => res.sendFile(join(web, "index.html")));
  }
  return app;
}
