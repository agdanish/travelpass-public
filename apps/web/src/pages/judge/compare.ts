import report from "../../../../../docs/release/BASELINE_COMPARISON.json";

/**
 * The paired-experiment report, imported at build time from docs/release/BASELINE_COMPARISON.json: the reviewer path renders
 * its rows and capability classes and never restates them by hand, so a new report changes the page with no copy edit.
 */
export type ArmResult = { outcome: string; stage?: string; detail?: string; applicability?: string };
export type ComparisonRow = {
  scenario: string;
  baseline: ArmResult;
  baselineCareful: ArmResult;
  travelpass: ArmResult;
};
export type Capability = { capability: string; evidenceRow: string };
export type Report = {
  experiment: string;
  generatedAt: string;
  environment: string;
  rows: ComparisonRow[];
  capabilityClassification: {
    sharedByAllArms: Capability[];
    sharedByCarefulBaselineAndTravelPass: Capability[];
    uniquelyDemonstratedByTravelPass: Capability[];
  };
  limitations: string[];
};

export const REPORT = report as unknown as Report;

/** A refusal: the arm stopped the payment (before or after signing). */
export const refused = (a: ArmResult) => a.outcome.startsWith("refused");

/**
 * The row's category, computed from the observed outcomes: `only` when TravelPass refused and neither baseline did, `careful`
 * when the careful baseline refused as well, `all` when every arm refused. A row without a TravelPass refusal is `evidence`
 * when the report's own classification lists it as uniquely demonstrated by TravelPass (an evidence record, not a refusal),
 * else `none`.
 */
export type Category = "only" | "careful" | "all" | "evidence" | "none";
export function categoryOf(r: ComparisonRow): Category {
  if (!refused(r.travelpass))
    return REPORT.capabilityClassification.uniquelyDemonstratedByTravelPass.some((c) => c.evidenceRow === r.scenario)
      ? "evidence"
      : "none";
  const minimal = refused(r.baseline);
  const careful = refused(r.baselineCareful);
  if (!minimal && !careful) return "only";
  if (careful && !minimal) return "careful";
  return "all";
}
