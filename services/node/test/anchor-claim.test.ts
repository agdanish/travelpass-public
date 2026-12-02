import { describe, expect, it } from "vitest";
import { Store } from "../src/store";

const R = `0x${"ab".repeat(32)}`;
describe("anchor-recovery claim fencing", () => {
  it("a late loser cannot free a newer holder's claim, and failed never overwrites anchored", () => {
    const s = new Store(":memory:");
    const a = s.claimAnchorRecovery(R, "flow", 1_000, 60_000);
    expect(a).toBe(1_000);
    expect(s.claimAnchorRecovery(R, "flow", 2_000, 60_000)).toBe("busy");
    const b = s.claimAnchorRecovery(R, "flow", 100_000, 60_000); // A's lease expired: B takes over
    expect(b).toBe(100_000);
    s.finishAnchorRecovery(R, "flow", "failed", null, a as number); // A finishes late
    expect(s.anchorRecovery(R)?.status).toBe("in-progress");
    expect(s.claimAnchorRecovery(R, "flow", 100_500, 60_000)).toBe("busy"); // B still protected
    s.finishAnchorRecovery(R, "flow", "anchored", "0xsettle", b as number);
    s.finishAnchorRecovery(R, "flow", "failed", null, b as number);
    expect(s.anchorRecovery(R)?.status).toBe("anchored");
    expect(s.claimAnchorRecovery(R, "flow", 999_999, 60_000)).toBe("anchored");
  });
});
