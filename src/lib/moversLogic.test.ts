import { describe, expect, it } from "vitest";
import { pathFrom, peerEvidence, reactionIndex } from "../../supabase/functions/_shared/moversLogic";
const bars = (closes: number[]) => closes.map((c, i) => ({ d: `2026-01-${String(i + 1).padStart(2, "0")}`, c }));
describe("ripple evidence", () => {
  const main = bars([100, 100, 100, 120, 121, 122, 100, 100, 90, 91]);
  it("reaction day follows the report timing", () => {
    expect(reactionIndex(main, { date: "2026-01-04", hour: "BMO" })).toBe(3);
    expect(reactionIndex(main, { date: "2026-01-03", hour: "AMC" })).toBe(3);
    expect(reactionIndex(main, { date: "2026-01-03", hour: null })).toBe(3); // bigger move the next day
  });
  it("peers measured in the reporting stock's direction", () => {
    const peer = bars([50, 50, 50, 51, 51, 51, 51, 51, 50, 50]);
    const e = peerEvidence(main, peer, [{ date: "2026-01-04", hour: "BMO" }, { date: "2026-01-09", hour: "BMO" }]);
    expect(e.reports).toBe(2); expect(e.sameWay).toBe(2); expect(e.dots).toEqual(["+", "+"]);
    expect(e.avgSameWay).toBeCloseTo((2 + 1.9608) / 2, 1);
  });
  it("path from the close before", () => { expect(pathFrom(main, "2026-01-04", 2)!.map(Math.round)).toEqual([20, 21, 22]); });
});
