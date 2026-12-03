import { describe, expect, it } from "vitest";
import { fundView, groupFunds, sponsorPhrases, sponsorScores, type Sponsor } from "./sponsorship";
const row = (symbol: string, filer_count: number, filer_delta: number, short_pct: number | null = 2): Sponsor =>
  ({ symbol, filer_count, filer_delta, inst_own_pct: 60, short_pct, days_to_cover: 3, quarter_end: "2026-09-30", short_date: "2026-11-13" });

describe("fund sponsorship", () => {
  it("reads the quarter's change, and treats newly owned stocks apart", () => {
    expect(fundView(row("PLTR", 3252, 375))).toMatchObject({ trend: "adding" });
    expect(fundView(row("PLTR", 3252, 375))!.pct).toBeCloseTo(13.03, 1);
    expect(fundView(row("AAPL", 6172, -26))!.trend).toBe("steady");
    expect(fundView(row("SKHY", 742, 741))).toMatchObject({ trend: "new", pct: null });
    expect(fundView(null)).toBeNull();
  });
  it("phrases", () => {
    expect(sponsorPhrases(row("PLTR", 3252, 375))).toEqual(["funds +13% in Q3 (3,252 hold)"]);
    expect(sponsorPhrases(row("X", 200, -20, 14))).toEqual(["funds −9.1% in Q3 (200 hold)", "short 14% of shares, 3.0 days to cover"]);
  });
  it("scores rank the change; groups summarize", () => {
    const rows = [row("A", 100, -10), row("B", 100, 0), row("C", 110, 10), row("N", 50, 49)];
    const s = sponsorScores(rows);
    expect([s.get("A"), s.get("B"), s.get("C"), s.get("N")]).toEqual([0, 33, 67, 100]);
    const g = groupFunds(["A", "B", "C", "N", "Z"], new Map(rows.map((r) => [r.symbol, r])));
    expect(g).toMatchObject({ counted: 3, up: 1 });
    expect(g!.text).toBe("1 of 3 gained funds last quarter (median 0.0%)");
  });
});
