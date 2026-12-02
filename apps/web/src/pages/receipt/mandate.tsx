import type { ReactNode } from "react";
import { Chip, Hash, Unavailable } from "../../ui";

/** A row of a summary list: a missing value is "unavailable", never a guess. */
export function Row({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? <Unavailable />}</dd>
    </>
  );
}

/** The mandate's fields in reading order (known ones first), without the version tag. Empty means unavailable. */
const MANDATE_ORDER = [
  "mandateId",
  "purposes",
  "maxPerPaymentUsd",
  "dailyBudgetUsd",
  "allowedJurisdictions",
  "humanPresence",
  "validFrom",
  "expiresAt",
  "assets",
  "agent",
  "principalSigner",
  "principalRef",
  "signature",
];
export function mandateEntries(m: Record<string, unknown>): [string, unknown][] {
  const rank = (k: string) => (MANDATE_ORDER.includes(k) ? MANDATE_ORDER.indexOf(k) : MANDATE_ORDER.length);
  return Object.entries(m)
    .filter(([k]) => k !== "v")
    .sort((a, b) => rank(a[0]) - rank(b[0]));
}

/** One mandate field: hashes get copy, limits say USD, assets show chain and token, anything else stays compact JSON. */
export function MandateValue({ k, v }: { k: string; v: unknown }) {
  if (k === "assets" && Array.isArray(v))
    return (
      <ul className="space-y-1">
        {v.map((a) => {
          const x = a as { chainId?: number; token?: string };
          return (
            <li key={`${x.chainId}-${x.token}`} className="flex flex-wrap items-center gap-2">
              {x.chainId !== undefined && <Chip>chain {x.chainId}</Chip>}
              {x.token && <Hash value={x.token} n={8} />}
            </li>
          );
        })}
      </ul>
    );
  if ((k === "maxPerPaymentUsd" || k === "dailyBudgetUsd") && typeof v === "string")
    return <span className="tp-num">{v} USD</span>;
  if (typeof v === "string") return /^0x[0-9a-fA-F]{16,}$/.test(v) ? <Hash value={v} n={10} /> : <span>{v}</span>;
  if (Array.isArray(v)) return <span>{v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ")}</span>;
  if (v && typeof v === "object") return <code className="break-all font-mono text-code">{JSON.stringify(v)}</code>;
  return <span className="tp-num">{String(v)}</span>;
}
