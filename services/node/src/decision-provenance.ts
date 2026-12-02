import { randomBytes } from "node:crypto";
import type { AgentView } from "@travelpass/chain";
import { type Actor, canonicalHash, recordIdFor, sameAddress } from "@travelpass/core";
import { type Address, type Hex, recoverMessageAddress, toHex } from "viem";

/**
 * Authenticated institutional decision provenance (F8).
 *
 * A refusal is attributed to an institution only when that institution produced it itself: it re-derived the reason
 * from evidence it can check (its own screening, the Travel Rule exchange, the registry, a vendor-signed order it
 * fetched from the vendor's own institution) and signed this decision inside its own process with its registered
 * signer. Reasons only the coordinator observed are recorded as a COORDINATOR CANCELLATION: never institution-attributed
 * and never anchored as an institutional refusal.
 */
export const DECISION_PROTOCOL = "travelpass/institution-decision/v2";

/** What the institution re-derived its decision from. `regulator:*` marks a regulator action the institution enforced. */
export type DecisionBasis =
  | "screening"
  | "travel-rule"
  | "authority"
  | "policy"
  | "registry:agent-status"
  | "registry:institution-status"
  | "regulator:deny-list"
  | "regulator:hold"
  | "vendor-signed-order"
  | "institution-operator";

export type InstitutionDecision = {
  v: 2;
  protocol: typeof DECISION_PROTOCOL;
  /** Ledger deployment the decision is scoped to (the record id lives there). */
  chainId: number;
  ledger: string;
  institution: string;
  jurisdiction: string;
  policyVersion: string;
  policyHash: Hex;
  responsibleSigner: Address;
  reasonCode: string;
  recordId: string;
  /** Set when the institution knows the flow (originator side); always `recordIdFor(flowId) === recordId`. */
  flowId: string | null;
  /** Hash of the exact terms the institution decided on (draft, or vendor-signed order plus parties). */
  termsHash: Hex | null;
  /** Hash of the institution's own evidence (screening report, vendor order digest), when there is one. */
  evidenceHash: Hex | null;
  basis: DecisionBasis;
  decidedAt: string;
  nonce: Hex;
  /** EIP-191 signature by `responsibleSigner` over `decisionDigest(decision)`. */
  signature: Hex;
};

export type UnsignedDecision = Omit<InstitutionDecision, "signature" | "nonce" | "v" | "protocol"> & {
  nonce?: Hex;
};

/** The digest the institution signs and anchors as the ledger record's `evidenceHash`. */
export function decisionDigest(d: Omit<InstitutionDecision, "signature"> | InstitutionDecision): Hex {
  const { signature: _signature, ...body } = d as InstitutionDecision;
  return canonicalHash(body);
}

export async function signDecision(
  account: { address: Address; signMessage: (a: { message: { raw: Hex } }) => Promise<Hex> },
  d: UnsignedDecision,
): Promise<InstitutionDecision> {
  if (!sameAddress(account.address, d.responsibleSigner)) throw new Error("decision signer mismatch");
  if (d.flowId !== null && recordIdFor(d.flowId).toLowerCase() !== d.recordId.toLowerCase())
    throw new Error("decision record id is not derived from its flow");
  const body: Omit<InstitutionDecision, "signature"> = {
    v: 2,
    protocol: DECISION_PROTOCOL,
    ...d,
    nonce: d.nonce ?? toHex(randomBytes(32)),
  };
  return { ...body, signature: await account.signMessage({ message: { raw: decisionDigest(body) } }) };
}

export type ProvenanceKind = "institutional-refusal" | "regulator-intervention" | "coordinator-cancellation";

export function decisionKind(
  d: Pick<InstitutionDecision, "basis">,
): Exclude<ProvenanceKind, "coordinator-cancellation"> {
  return d.basis.startsWith("regulator:") ? "regulator-intervention" : "institutional-refusal";
}

/** What a flow records about who decided a refusal or cancellation. */
export type RefusalProvenance =
  | {
      kind: "institutional-refusal" | "regulator-intervention";
      institution: string;
      /** The institution's own signed decision; null only when a counterparty reply carried none (unverified). */
      decision: InstitutionDecision | null;
      /** Anchored by the deciding institution itself as a ledger refusal. */
      anchored: boolean;
      /** A receiving-institution veto of the exact payment (consent refused under its own policy). */
      veto?: boolean;
    }
  | {
      kind: "coordinator-cancellation";
      actor: "coordinator";
      reasonCode: string;
      institutionAttributed: false;
      anchoredAsRefusal: false;
      /** Why no institution attributed it (e.g. the institution could not independently verify the reason). */
      note?: string;
      /** The originator institution executed a ledger void for the coordinator-reported reason (not its decision). */
      voidExecutedBy?: string;
    };

export function coordinatorCancellation(
  reasonCode: string,
  note?: string,
  voidExecutedBy?: string,
): Extract<RefusalProvenance, { kind: "coordinator-cancellation" }> {
  return {
    kind: "coordinator-cancellation",
    actor: "coordinator",
    reasonCode,
    institutionAttributed: false,
    anchoredAsRefusal: false,
    ...(note ? { note } : {}),
    ...(voidExecutedBy ? { voidExecutedBy } : {}),
  };
}

/**
 * The audit-trail actor for a refusal: never an institution for a coordinator cancellation; the regulator for a
 * regulator action an institution enforced (the enforcing institution is in the decision and the title).
 */
export function provenanceActor(p: RefusalProvenance): Actor {
  if (p.kind === "coordinator-cancellation") return "coordinator";
  if (p.kind === "regulator-intervention") return "regulator";
  return p.institution as Actor;
}

/**
 * The refusal an institution can confirm from the registry alone, or null when the agent is active. Same precedence as
 * the coordinator's terms check, so an honest coordinator and the institution derive the same code.
 */
export function registryRefusal(
  agent: Pick<AgentView, "status" | "denyReason" | "active">,
  institutionStatus: string | null,
  regulatorHold: boolean,
): { code: string; basis: DecisionBasis } | null {
  if (agent.active) return null;
  if (agent.status === "None") return { code: "AGENT_NOT_REGISTERED", basis: "registry:agent-status" };
  if (agent.denyReason) return { code: "DENYLIST_BENEFICIARY", basis: "regulator:deny-list" };
  if (agent.status !== "Active")
    return { code: "AGENT_FROZEN", basis: regulatorHold ? "regulator:hold" : "registry:agent-status" };
  if (institutionStatus !== "Active") return { code: "INSTITUTION_INACTIVE", basis: "registry:institution-status" };
  return { code: "AGENT_FROZEN", basis: "registry:agent-status" };
}

export type DecisionCheck = { label: string; ok: boolean };

/**
 * Offline/online verification of an institution's decision: protocol, ledger scope, record and flow binding,
 * institution, reason, the registered signer's signature, and (when anchored) that the ledger record commits to it.
 */
export async function verifyInstitutionDecision(
  d: InstitutionDecision,
  expected: {
    chainId: number;
    ledger: string;
    recordId: string;
    flowId?: string;
    institution?: string;
    reasonCode?: string;
    /** The institution's registered signer, read from the registry by the verifier. */
    registeredSigner: Address;
    /** The anchored ledger record, when the decision claims to be anchored. */
    record?: { status: string; closedBy: string; reasonCode: string; evidenceHash: Hex };
  },
): Promise<{ ok: boolean; checks: DecisionCheck[] }> {
  const checks: DecisionCheck[] = [];
  const add = (label: string, ok: boolean) => checks.push({ label, ok });
  add("decision protocol v2", d?.v === 2 && d.protocol === DECISION_PROTOCOL);
  add(
    "scoped to this ledger deployment",
    d.chainId === expected.chainId && d.ledger.toLowerCase() === expected.ledger.toLowerCase(),
  );
  add("bound to this record", d.recordId.toLowerCase() === expected.recordId.toLowerCase());
  if (d.flowId !== null || expected.flowId !== undefined)
    add(
      "bound to this flow",
      d.flowId !== null &&
        recordIdFor(d.flowId).toLowerCase() === d.recordId.toLowerCase() &&
        (expected.flowId === undefined || d.flowId === expected.flowId),
    );
  if (expected.institution) add(`decided by ${expected.institution}`, d.institution === expected.institution);
  if (expected.reasonCode) add(`reason ${expected.reasonCode}`, d.reasonCode === expected.reasonCode);
  let signer: Address | null = null;
  try {
    signer = await recoverMessageAddress({ message: { raw: decisionDigest(d) }, signature: d.signature });
  } catch {
    signer = null;
  }
  add(
    "signed by the institution's registered signer",
    !!signer && sameAddress(signer, expected.registeredSigner) && sameAddress(signer, d.responsibleSigner),
  );
  if (expected.record) {
    const r = expected.record;
    add(
      "ledger refusal anchored by the deciding institution with this reason",
      r.status === "Refused" && r.closedBy === d.institution && r.reasonCode === d.reasonCode,
    );
    add("ledger evidence hash commits to this signed decision", r.evidenceHash.toLowerCase() === decisionDigest(d));
  }
  return { ok: checks.every((c) => c.ok), checks };
}

/**
 * Who ended a flow, re-verified independently of the coordinator's labels: an institutional or regulator decision must
 * verify against the registry's current signer for that institution, the flow's record and, when anchored, the ledger
 * record (closed by that institution, with that reason, committing to the decision digest). A coordinator cancellation
 * is reported as such and must not be anchored as an institution's refusal.
 */
export async function verifyFlowProvenance(
  deps: {
    chainId: number;
    ledger: string;
    signerOf: (institution: string) => Promise<Address | null>;
    getRecord: (recordId: Hex) => Promise<{ status: string; closedBy: string; reasonCode: string; evidenceHash: Hex }>;
  },
  flow: { id: string; recordId: Hex; provenance: RefusalProvenance | null },
): Promise<{ kind: ProvenanceKind | "none"; ok: boolean; checks: DecisionCheck[] }> {
  const p = flow.provenance;
  if (!p) return { kind: "none", ok: true, checks: [] };
  const record = await deps.getRecord(flow.recordId);
  if (p.kind === "coordinator-cancellation") {
    const checks = [
      { label: "not attributed to any institution", ok: p.institutionAttributed === false },
      { label: "not anchored as an institutional refusal", ok: record.status !== "Refused" },
    ];
    return { kind: p.kind, ok: checks.every((c) => c.ok), checks };
  }
  if (!p.decision)
    return { kind: p.kind, ok: false, checks: [{ label: `${p.institution} supplied a signed decision`, ok: false }] };
  const signer = await deps.signerOf(p.institution);
  if (!signer) return { kind: p.kind, ok: false, checks: [{ label: `${p.institution} is registered`, ok: false }] };
  const result = await verifyInstitutionDecision(p.decision, {
    chainId: deps.chainId,
    ledger: deps.ledger,
    recordId: flow.recordId,
    ...(p.decision.flowId !== null ? { flowId: flow.id } : {}),
    institution: p.institution,
    registeredSigner: signer,
    ...(p.anchored ? { record } : {}),
  });
  result.checks.push({ label: "label matches the decision basis", ok: p.kind === decisionKind(p.decision) });
  return { kind: p.kind, ok: result.checks.every((c) => c.ok), checks: result.checks };
}

/** The provenance recorded on a flow's terminal refusal/void event, if any. */
export function flowProvenance(events: { state: string; data?: unknown }[]): RefusalProvenance | null {
  const last = [...events].reverse().find((e) => e.state === "REFUSED" || e.state === "VOIDED");
  return ((last?.data as { provenance?: RefusalProvenance } | undefined)?.provenance ??
    null) as RefusalProvenance | null;
}
