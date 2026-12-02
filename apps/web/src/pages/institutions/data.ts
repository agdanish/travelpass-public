import { useMemo } from "react";
import { STATIC, useJson, type World } from "../../api";

export type Customer = { id: string; name: string; role: string; principal: string; status: string | null };

/** One line of the directory: an institution of the demo world, or its regulator. */
export type InstRow = {
  /** The anchor of its card, and the key of its role text. */
  id: string;
  slug: string;
  kind: "institution" | "regulator";
  /** As the node serves it, with its "(fictional)". */
  name: string;
  /** The same without the trailing parenthesis: what the big headline shows. */
  display: string;
  jurisdiction: string | null;
  town: string | null;
  legalName: string | null;
  lei: string | null;
  riskTier: string | null;
  /** The registry's status; null when it could not be read. */
  status: string | null;
  signer: string | null;
  customers: Customer[];
  /** Regulator only: the records it has opened, from the access log; null when it could not be read. */
  openings: number | null;
  lastOpening: string | null;
};

type Opening = { recordId: string; at: string; who: string };

/**
 * The names of the demo world (services/node/src/world.ts, SDD 1.4), used until the node answers and on the static site, which
 * has no node. Everything else on a card comes from `/api/world` and `/api/regulator/log`, or is unavailable.
 */
const BASE = [
  { id: "HANGANG-KR", name: "Hangang Custody (Fictional)", jurisdiction: "KR", town: "Seoul" },
  { id: "HARBOUR-HK", name: "Harbourline Securities (Fictional)", jurisdiction: "HK", town: "Hong Kong" },
];
export const REGULATOR_NAME = "Demo Supervisory Authority (Fictional)";

export const displayName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, "");

function build(world: World | null, log: Opening[] | null): InstRow[] {
  const source: { id: string; name: string; jurisdiction: string; town?: string }[] = world?.institutions ?? BASE;
  const institutions = source.map((b): InstRow => {
    const w = world?.institutions.find((i) => i.id === b.id);
    return {
      id: b.id,
      slug: b.id.toLowerCase(),
      kind: "institution",
      name: b.name,
      display: displayName(b.name),
      jurisdiction: b.jurisdiction,
      town: b.town ?? null,
      legalName: w?.legalName ?? null,
      lei: w?.lei ?? null,
      riskTier: w?.riskTier ?? null,
      status: w?.onchain?.status ?? null,
      signer: w?.onchain?.signer ?? null,
      customers: (world?.agents ?? [])
        .filter((a) => a.institutionId === b.id)
        .map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          principal: a.principal.legalName,
          status: a.onchain?.status ?? null,
        })),
      openings: null,
      lastOpening: null,
    };
  });
  const regulator: InstRow = {
    id: "REGULATOR",
    slug: "regulator",
    kind: "regulator",
    name: REGULATOR_NAME,
    display: displayName(REGULATOR_NAME),
    jurisdiction: null,
    town: null,
    legalName: null,
    lei: null,
    riskTier: null,
    status: null,
    signer: null,
    customers: [],
    openings: log ? log.length : null,
    lastOpening: log?.[0]?.at ?? null,
  };
  return [...institutions, regulator];
}

/** The directory: live from the node, or (static site, node unreachable) the demo world's names with everything else unavailable. */
export function useInstitutions() {
  const world = useJson<World>(STATIC ? null : "/api/world", 10_000);
  const log = useJson<Opening[]>(STATIC ? null : "/api/regulator/log", 10_000);
  const rows = useMemo(() => build(world.data, log.data), [world.data, log.data]);
  return {
    rows,
    recorded: STATIC,
    loading: !STATIC && !world.data && !world.error,
    error: STATIC ? null : world.error,
  };
}
export type Institutions = ReturnType<typeof useInstitutions>;
