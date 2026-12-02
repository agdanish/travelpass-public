/** Fictional sample deliverables (clearly labelled). Shared by the vendor storefront and the vendor signing desk. */
export const DELIVERABLES: Record<string, unknown> = {
  "ev-battery-q4-2026": {
    title: "Asia EV battery supply-chain dataset (Q4 2026) - FICTIONAL SAMPLE",
    rows: [
      { supplier: "Fictional Cathode Co.", country: "KR", component: "cathode", shareOfSupply: "18%" },
      { supplier: "Imaginary Anode Ltd.", country: "CN", component: "anode", shareOfSupply: "22%" },
      { supplier: "Demo Separator Works", country: "JP", component: "separator", shareOfSupply: "11%" },
    ],
  },
  "busan-congestion-monthly": {
    title: "Busan port congestion feed (monthly) - FICTIONAL SAMPLE",
    // Canonical JSON forbids floating-point numbers; decimal measurements are encoded exactly as strings.
    rows: [{ terminal: "Demo Terminal 1", avgWaitHours: "7.5" }],
  },
  "busan-congestion-slice": {
    title: "Busan port congestion - hourly slice - FICTIONAL SAMPLE",
    rows: [{ terminal: "Demo Terminal 1", hour: "09:00", berthOccupancy: "82%" }],
  },
  "ev-battery-q4-2026-kr": {
    title: "Korea-sourced EV battery supply-chain dataset (Q4 2026) - FICTIONAL SAMPLE",
    rows: [{ supplier: "Fictional Cathode Co.", country: "KR", component: "cathode", shareOfSupply: "18%" }],
  },
};
