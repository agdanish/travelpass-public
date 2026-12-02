import { BeneficiaryPartSchema, OriginatorPartSchema } from "@travelpass/core";
import type { z } from "zod";

/** Field paths of the implemented Travel Rule envelope, derived from the live zod schemas (never hand-maintained). */
type Row = { path: string; type: string; required: boolean };
type Def = {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  values?: unknown;
  options?: unknown[];
};
const def = (s: z.ZodType) => (s as unknown as { _zod: { def: Def } })._zod.def;

function walk(schema: z.ZodType, path: string, required: boolean, out: Row[], stop: Set<string>) {
  const d = def(schema);
  if (d.type === "optional" || d.type === "nullable") return walk(d.innerType as z.ZodType, path, false, out, stop);
  if (stop.has(path)) return out.push({ path, type: "TravelPass authority (not IVMS101)", required });
  if (d.type === "object" && d.shape) {
    for (const [k, v] of Object.entries(d.shape)) walk(v, path ? `${path}.${k}` : k, required, out, stop);
    return;
  }
  if (d.type === "array" && d.element) return walk(d.element, `${path}[]`, required, out, stop);
  const literal =
    d.type === "literal" ? `literal ${JSON.stringify((d as { values?: unknown[] }).values?.[0])}` : undefined;
  const enumValues =
    d.type === "enum"
      ? `enum ${Object.values((d as { entries?: Record<string, string> }).entries ?? {}).join(" / ")}`
      : undefined;
  out.push({ path, type: literal ?? enumValues ?? d.type, required });
}

export function ivms101FieldRows(): { part: string; rows: Row[] }[] {
  const stop = new Set(["authority", "stepUp"]);
  return [
    { part: "Originator part", rows: [] as Row[] },
    { part: "Beneficiary part", rows: [] as Row[] },
  ].map((p, i) => {
    walk(i === 0 ? OriginatorPartSchema : BeneficiaryPartSchema, "", true, p.rows, stop);
    return p;
  });
}

const origin = (path: string) =>
  path.startsWith("krProfile")
    ? "TravelPass Korean profile extension"
    : path.startsWith("transfer")
      ? "TravelPass transfer context (not IVMS101)"
      : path === "authority" || path === "stepUp"
        ? "TravelPass delegated authority (not IVMS101)"
        : "IVMS101-named field (subset)";

export function ivms101MarkdownTable(): string {
  const lines: string[] = [];
  for (const { part, rows } of ivms101FieldRows()) {
    lines.push(`### ${part}`, "", "| Field path | Type | Required | Origin |", "|---|---|---|---|");
    for (const r of rows)
      lines.push(`| \`${r.path}\` | ${r.type} | ${r.required ? "yes" : "no"} | ${origin(r.path)} |`);
    lines.push("");
  }
  return lines.join("\n");
}
