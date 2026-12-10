import { regularTwoHour } from "../../supabase/functions/_shared/twoHourCandles";
import { describe, expect, it } from "vitest";
import { anchoredVwap, distToSegment, indexOfDate, measure, niceTicks, pointAt, pointIndex, projectedSessions, rayEnd, rsLine, toWeekly } from "./proChart";
const b = { d: ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-09", "2026-11-10"], o: [10, 11, 12, 13, 14], h: [11, 12, 13, 14, 15], l: [9, 10, 11, 12, 13], c: [11, 12, 13, 14, 15], v: [100, 100, 200, 100, 300] };
describe("chart helpers", () => {
  it("projects upcoming earnings onto trading sessions in daily and weekly views", () => {
    expect(projectedSessions("2026-12-23","2026-12-28",false)).toEqual(["2026-12-24","2026-12-28"]);
    expect(projectedSessions("2026-12-23","2026-12-28",true)).toEqual(["2026-12-28"]);
    expect(projectedSessions("2026-12-23","2026-12-24",true)).toEqual([]);
  });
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

describe("two-hour market session candles", () => {
  const sample = (t: string,p: number) => ({ t:Date.parse(t),o:p,h:p+3,l:p-2,c:p+1,v:5 });
  it("anchors to the NY open, keeps the short end bar, and excludes extended hours and duplicate data", () => {
    const bars = regularTwoHour([
      sample("2026-12-04T14:00:00Z",50),
      sample("2026-12-04T14:30:00Z",100), sample("2026-12-04T15:00:00Z",110),
      sample("2026-12-04T15:00:00Z",110), sample("2026-12-04T16:00:00Z",95),
      sample("2026-12-04T16:30:00Z",93), sample("2026-12-04T20:30:00Z",92),
      sample("2026-12-04T21:00:00Z",51),
    ]);
    expect(bars.d).toEqual(["2026-12-04T14:30:00.000Z","2026-12-04T16:30:00.000Z","2026-12-04T20:30:00.000Z"]);
    expect([bars.o[0],bars.h[0],bars.l[0],bars.c[0],bars.v[0]]).toEqual([100,113,93,96,15]);
  });
  it("handles daylight saving, early closing and weekends", () => {
    const bars = regularTwoHour([
      sample("2026-10-30T13:30:00Z",100),sample("2026-11-02T14:30:00Z",105),
      sample("2026-11-27T17:30:00Z",111),sample("2026-11-27T18:00:00Z",117),
      sample("2026-11-28T14:30:00Z",120),
    ]);
    expect(bars.d).toEqual(["2026-10-30T13:30:00.000Z","2026-11-02T14:30:00.000Z","2026-11-27T16:30:00.000Z"]);
  });
});
