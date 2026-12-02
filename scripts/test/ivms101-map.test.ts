import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ivms101FieldRows, ivms101MarkdownTable } from "../lib/ivms101-map";

describe("IVMS101 field map stays in sync with the schema", () => {
  it("the published table equals the table generated from the live schemas", () => {
    const doc = readFileSync(join(__dirname, "..", "..", "docs", "release", "IVMS101_FIELD_MAP.md"), "utf8");
    const a = doc.indexOf("<!-- generated:ivms101-fields:start -->");
    const b = doc.indexOf("<!-- generated:ivms101-fields:end -->");
    expect(doc.slice(a, b)).toContain(ivms101MarkdownTable());
  });
  it("covers the completeness-rule fields and labels TravelPass extensions", () => {
    const paths = ivms101FieldRows().flatMap((p) => p.rows.map((r) => r.path));
    for (const required of [
      "originator.originatorPersons[].legalPerson.name.nameIdentifier[].legalPersonName",
      "originator.originatorPersons[].legalPerson.countryOfRegistration",
      "originator.accountNumber[]",
      "beneficiary.beneficiaryPersons[].legalPerson.name.nameIdentifier[].legalPersonName",
      "krProfile.representativeName",
    ])
      expect(paths).toContain(required);
    expect(ivms101MarkdownTable()).toContain("TravelPass transfer context (not IVMS101)");
  });
});
