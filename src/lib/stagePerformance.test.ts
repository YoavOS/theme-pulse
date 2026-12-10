import { describe, expect, it } from "vitest";
import {
  closeChange, stageForSession, stageGroup, stagePerformanceSession,
} from "../../supabase/functions/_shared/stagePerformance";

describe("stage performance sessions", () => {
  it("uses the previous Friday's stages during Friday and in the weekend recap", () => {
    for (const time of ["2026-12-04T16:00:00Z", "2026-12-05T19:00:00Z", "2026-12-07T14:00:00Z"]) {
      expect(stagePerformanceSession(new Date(time))).toMatchObject({ session: "2026-12-04", previous: "2026-12-03", stageWeek: "2026-11-27" });
    }
  });

  it("switches to the last completed week at Monday's open", () => {
    expect(stagePerformanceSession(new Date("2026-12-07T14:30:00Z"))).toEqual({
      session: "2026-12-07", previous: "2026-12-04", stageWeek: "2026-12-04", live: true,
    });
  });

  it("handles holidays and the shortened regular session", () => {
    expect(stagePerformanceSession(new Date("2026-11-26T16:00:00Z"))).toMatchObject({ session: "2026-11-25", live: false });
    expect(stagePerformanceSession(new Date("2026-11-27T18:00:00Z"))).toEqual({
      session: "2026-11-27", previous: "2026-11-25", stageWeek: "2026-11-20", live: false,
    });
  });

  it("retains the same Friday cohort even when the current week's scan finishes", () => {
    const week = "2026-11-27";
    expect(stageForSession({ as_of: week, stage: 1, history: "1" }, week)).toBe(1);
    expect(stageForSession({ as_of: "2026-12-04", stage: 2, history: "12" }, week)).toBe(1);
    expect(stageForSession({ as_of: "2026-12-04", stage: 2, history: "T2" }, week)).toBe(0);
    expect(stageForSession({ as_of: "2026-12-04", stage: 2, history: "2" }, week)).toBeNull();
    expect(stageForSession({ as_of: "2026-11-20", stage: 1, history: "1" }, week)).toBeNull();
  });
});

describe("stage performance returns", () => {
  it("excludes missing prices and counts flat stocks in coverage", () => {
    const stocks = [[20, "A"], [2, "B"], [null, "C"], [-10, "D"], [0, "E"]] as const;
    const group = stageGroup(2, stocks.map(([change, symbol]) => ({ change, symbol, name: null })));
    expect(group).toMatchObject({ median: 1, priced: 4, up: 2, down: 1 });
    expect(group.stocks.map(stock => stock.symbol)).toEqual(["A", "B", "E", "D", "C"]);
    expect(stageGroup(3, []).median).toBeNull();
  });

  it("requires two valid closes", () => {
    expect(closeChange(11, 10)).toBe(10);
    expect(closeChange(10, 10)).toBe(0);
    expect(closeChange(null, 10)).toBeNull();
    expect(closeChange(11, 0)).toBeNull();
  });
});
