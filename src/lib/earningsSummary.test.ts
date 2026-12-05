import { describe, expect, it } from "vitest";
import { earningsSummaries } from "./earningsSummary";

const row = (date: string, quarter: number, year: number, epsA: number, epsE: number, revA: number, revE: number) =>
  ({ date, hour: "amc", quarter, year, epsActual: epsA, epsEstimate: epsE, revenueActual: revA, revenueEstimate: revE });

describe("earnings summaries for the chart markers", () => {
  it("shows results vs expected, growth vs a year before and the reaction", () => {
    const rows = [row("2025-10-28", 3, 2025, 1, 1, 1e9, 1e9), row("2026-10-27", 3, 2026, 1.2, 1, 1.25e9, 1.2e9)];
    const bars = { d: ["2026-10-27", "2026-10-28"], o: [10, 10.5], h: [10, 11.2], l: [10, 10.4], c: [10, 11], v: [1, 1] };
    const s = earningsSummaries(rows, bars, new Date("2026-11-10T12:00:00Z")).get("2026-10-27")!;
    expect(s.title).toBe("Q3 2026 results");
    expect(s.when).toContain("after the close");
    expect(s.lines.map((l) => l.label)).toEqual(["Earnings per share", "Revenue", "Revenue growth", "Stock reaction"]);
    expect(s.lines[0].value).toBe("1.20 vs 1.00 expected (+20.0%)");
    expect(s.lines[2].value).toBe("+25.0% vs a year before");
    expect(s.lines[3]).toEqual({ label: "Stock reaction", value: "opened +5.0%, closed the day +10.0%", tone: "up" });
  });
});
