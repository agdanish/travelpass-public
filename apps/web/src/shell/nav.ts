import type { Key } from "../i18n";
import { ROUTES } from "../router";

/**
 * Navigation map of the shared shell, in the order a judge walks the product. The top bar shows as many items from the top
 * as fit (priority-plus: it measures its width), the rest sit in "More" (desktop) and in the full-screen menu (phone), where
 * every page is listed under three questions: can I run it (Operate), can I check it (Evidence), can I understand it (Learn).
 * Items whose route is not built yet (or not available in the static build) are simply not shown.
 */
export type NavGroup = "operate" | "evidence" | "learn";

export type NavItem = { path: string; label: Key; group: NavGroup };

export const NAV: NavItem[] = [
  { path: "/judge", label: "judge", group: "evidence" },
  { path: "/app", label: "controlRoom", group: "operate" },
  { path: "/how-it-works", label: "howItWorks", group: "learn" },
  { path: "/proof", label: "proof", group: "evidence" },
  { path: "/verify", label: "verify", group: "evidence" },
  { path: "/approvals", label: "approvals", group: "operate" },
  { path: "/compliance", label: "compliance", group: "operate" },
  { path: "/agents", label: "agentRegistry", group: "operate" },
  { path: "/trust", label: "trust", group: "evidence" },
  { path: "/about", label: "about", group: "learn" },
  { path: "/institutions", label: "institutions", group: "operate" },
  { path: "/mandates", label: "mandates", group: "operate" },
  { path: "/audit", label: "audit", group: "evidence" },
  { path: "/regulation", label: "regulation", group: "evidence" },
  { path: "/use-cases", label: "useCases", group: "learn" },
  { path: "/developers", label: "developers", group: "learn" },
  { path: "/faq", label: "faq", group: "learn" },
  { path: "/legal", label: "legal", group: "learn" },
];

/** Single-file pages that ship next to the app (apps/web/pages -> public/): opened as normal documents. */
export const STANDALONE: { file: string; label: Key; group: NavGroup }[] = [];

export const GROUPS: { id: NavGroup; label: Key }[] = [
  { id: "operate", label: "groupOperate" },
  { id: "evidence", label: "groupEvidence" },
  { id: "learn", label: "groupLearn" },
];

/** Nav items whose route exists in this build (static builds drop the live-only ones). */
export function availableNav(isStatic: boolean): NavItem[] {
  return NAV.filter((n) => {
    const def = ROUTES.find((r) => r.path === n.path);
    return def && !(isStatic && def.liveOnly);
  });
}
