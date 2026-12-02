import { describe, expect, it } from "vitest";
import { isLabel, titleCase } from "../../e2e/support/titlecase";

describe("titleCase (docs/design/COPY_STYLE.md)", () => {
  it("capitalizes the first and last word and the words in between, lowercases short function words", () => {
    expect(titleCase("Skip to content")).toBe("Skip to Content");
    expect(titleCase("What is real and what is simulated")).toBe("What Is Real and What Is Simulated");
    expect(titleCase("Eight steps from mandate to receipt")).toBe("Eight Steps from Mandate to Receipt");
    expect(titleCase("Nothing is claimed beyond its evidence")).toBe("Nothing Is Claimed Beyond Its Evidence");
    expect(titleCase("Sign in")).toBe("Sign In");
  });

  it("capitalizes the word after a colon, a bracket or a dash mark", () => {
    expect(titleCase("Eight tools, one rule: do not guess")).toBe("Eight Tools, One Rule: Do Not Guess");
    expect(titleCase("LEI (demo value)")).toBe("LEI (Demo Value)");
    expect(titleCase("Deploy block · commit")).toBe("Deploy Block · Commit");
  });

  it("capitalizes hyphenated compounds part by part and keeps a short trailing particle lowercase", () => {
    expect(titleCase("On-chain check")).toBe("On-Chain Check");
    expect(titleCase("The six know-your-agent questions")).toBe("The Six Know-Your-Agent Questions");
    expect(titleCase("Side-by-side")).toBe("Side-by-Side");
    expect(titleCase("Step-up")).toBe("Step-up");
    expect(titleCase("Co-signed attestation")).toBe("Co-Signed Attestation");
  });

  it("never touches acronyms, identifiers, digits or brand names, and writes id and url in capitals", () => {
    expect(titleCase("hsp:smoke receipts")).toBe("hsp:smoke Receipts");
    expect(titleCase("HSP payments and EIP-712 checks")).toBe("HSP Payments and EIP-712 Checks");
    expect(titleCase("What checkAuthority checks")).toBe("What checkAuthority Checks");
    expect(titleCase("TravelPass on one page")).toBe("TravelPass on One Page");
    expect(titleCase("Payment S5b recorded")).toBe("Payment S5b Recorded");
    expect(titleCase("pnpm demo")).toBe("pnpm Demo");
    expect(titleCase("Mandate id")).toBe("Mandate ID");
    expect(titleCase("No flow with this Id")).toBe("No Flow with This ID");
  });

  it("is idempotent", () => {
    for (const s of ["Know-your-agent before it pays", "A human approves, twice", "On the chain, one record each"]) {
      expect(titleCase(titleCase(s))).toBe(titleCase(s));
    }
  });
});

describe("isLabel", () => {
  it("accepts short phrases", () => {
    for (const s of ["Event log", "Run the sandbox", "How TravelPass works: six questions every agent must answer"])
      expect(isLabel(s)).toBe(true);
  });

  it("leaves sentences, questions, long text, capitals, code and machine states alone", () => {
    for (const s of [
      "How does a payment get approved?",
      "The sandbox never moves real money.",
      "Why a payment can be refused before anything is signed or sent today",
      "RUN THE SANDBOX",
      "payment-safe",
      "/proof#ledger",
      "https://example.org/a",
      "hsp_payment",
      "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    ]) {
      expect(isLabel(s)).toBe(false);
    }
  });
});
