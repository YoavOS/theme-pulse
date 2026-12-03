import { describe, expect, it } from "vitest";
import { anchoredVwap, distToSegment, indexOfDate, measure, niceTicks, pointAt, pointIndex, rayEnd, rsLine, toWeekly } from "./proChart";
const b = { d: ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-09", "2026-11-10"], o: [10, 11, 12, 13, 14], h: [11, 12, 13, 14, 15], l: [9, 10, 11, 12, 13], c: [11, 12, 13, 14, 15], v: [100, 100, 200, 100, 300] };
describe("chart helpers", () => {
  it("weekly bars are dated by the week's first day", () => {
    const w = toWeekly(b);
    expect(w.d).toEqual(["2026-11-02", "2026-11-09"]);
    expect(w).toMatchObject({ o: [10, 13], h: [13, 15], l: [9, 12], c: [13, 15], v: [400, 400] });
  });
  it("points by date survive daily/weekly switches and run past the last bar", () => {
    expect(indexOfDate(b.d, "2026-11-05")).toBe(2);
    expect(indexOfDate(b.d, "2026-10-01")).toBe(-1);
    const pt = pointAt(b.d, 7, 20);
    expect(pt).toEqual({ t: "2026-11-10", off: 3, p: 20 });
    expect(pointIndex(b.d, pt)).toBe(7);
    expect(pointIndex(toWeekly(b).d, { t: "2026-11-04", p: 1 })).toBe(0);
  });
  it("anchored VWAP", () => {
    const v = anchoredVwap(b, 3);
    expect(v.slice(0, 3)).toEqual([null, null, null]);
    expect(v[3]).toBeCloseTo((14 + 12 + 14) / 3, 6);
    expect(v[4]).toBeCloseTo(((40 / 3) * 100 + ((15 + 13 + 15) / 3) * 300) / 400, 6);
  });
  it("geometry, ticks, measure, RS line", () => {
    expect(distToSegment(5, 5, 0, 0, 10, 0)).toBe(5);
    expect(distToSegment(20, 0, 0, 0, 10, 0)).toBe(10);
    expect(distToSegment(20, 0, 0, 0, 10, 0, true)).toBe(0);
    expect(rayEnd(0, 0, 10, 10, 100, 50)).toEqual({ x: 50, y: 50 });
    expect(niceTicks(101, 149, 5)).toEqual([110, 120, 130, 140]);
    expect(measure({ i: 1, p: 100 }, { i: 11, p: 110 })).toEqual({ diff: 10, pct: 10, bars: 10 });
    expect(rsLine(b, { ...b, c: [11, 11, 11, 11, 11] })[4]).toBeCloseTo((15 / 11) / (11 / 11) * 100, 6);
  });
});
