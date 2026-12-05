import { describe, expect, it } from "vitest";
import { peSeries, splitRatio, ttmEps, usualPe } from "./peHistory";

const q = (end: string, eps: number, shares = 100, filed?: string) => ({ end, filed: filed ?? null, dilutedEPS: eps, net: eps * shares, shares });

describe("P/E history", () => {
  it("sums four quarters and dates them by the filing", () => {
    const pts = ttmEps([q("2025-03-31", 1), q("2025-06-30", 1), q("2025-09-30", 1), q("2025-12-31", 2, 100, "2026-02-10"), q("2026-03-31", 1)]);
    expect(pts.map((p) => [p.from, p.eps])).toEqual([["2026-02-10", 5], ["2026-05-15", 5]]);
  });
  it("puts quarters before a split in today's share terms", () => {
    expect(splitRatio(100, 1000)).toBe(10);
    expect(splitRatio(100, 103)).toBe(1);
    const pts = ttmEps([q("2025-03-31", 4, 100), q("2025-06-30", 4, 100), q("2025-09-30", 1, 400), q("2025-12-31", 1, 400)]);
    expect(pts[0].eps).toBeCloseTo(4);
  });
  it("skips gaps and losses", () => {
    expect(ttmEps([q("2024-03-31", 1), q("2024-06-30", 1), q("2025-09-30", 1), q("2025-12-31", 1)])).toEqual([]);
    const pe = peSeries(["2026-01-01", "2026-03-01", "2026-06-01"], [50, 60, 70], [{ from: "2026-02-01", eps: 3, end: "" }, { from: "2026-05-20", eps: -1, end: "" }]);
    expect(pe).toEqual([null, 20, null]);
  });
  it("the usual P/E needs half a year of line", () => {
    const d = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10));
    expect(usualPe(d, d.map((_, i) => (i < 100 ? null : 20 + (i % 3))))).toBe(21);
    expect(usualPe(d, d.map((_, i) => (i < 250 ? null : 20)))).toBeNull();
  });
});
