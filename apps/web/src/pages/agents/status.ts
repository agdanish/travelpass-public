import type { AgentInfo } from "../../api";
import type { Tone } from "../../ui";

export type AgentStatusKey = "active" | "frozen" | "denied" | "other";

/**
 * One status for the badge, from what the registry says: a deny-list reason wins, then a freeze, then active. Anything
 * else is "not active" and shows the registry's own word beside it.
 */
export function agentStatus(a: AgentInfo): { key: AgentStatusKey; tone: Tone } {
  if (a.onchain.denyReason) return { key: "denied", tone: "refused" };
  if (a.onchain.status === "Frozen") return { key: "frozen", tone: "frozen" };
  if (a.onchain.active) return { key: "active", tone: "cleared" };
  return { key: "other", tone: "neutral" };
}

/** A search matches the name, role, institution (id or name), principal and address, ignoring case. */
export function matches(a: AgentInfo, institutionName: string, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [a.name, a.role, a.institutionId, institutionName, a.principal.legalName, a.address]
    .join("\n")
    .toLowerCase()
    .includes(needle);
}
