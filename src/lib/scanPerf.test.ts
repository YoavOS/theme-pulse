import { describe, expect, it } from "vitest";
import { complete, daysAfter, monthsBefore, nyDate, nyOpenTs, targetSession, toYBars, weeklyFromDaily, type DayBar } from "../../supabase/functions/_shared/localBars";
import { perfFromBars } from "../../supabase/functions/_shared/scanPerf";
import { statsFromBars } from "../../supabase/functions/_shared/universeStats";

const bar = (d: string, c: number, extra: Partial<DayBar> = {}): DayBar => ({ d, o: c, h: c * 1.02, l: c * 0.98, c, v: 1000, ...extra });

describe("saved prices look exactly like Yahoo's", () => {
  it("timestamps are 09:30 New York time (winter and summer)", () => {
    expect(nyOpenTs("2025-11-28")).toBe(1764340200); // values from Yahoo's own answers
    expect(nyOpenTs("2026-11-27")).toBe(1795789800);
    expect(nyOpenTs("2026-04-24")).toBe(1777037400);
    expect(nyDate(1777037400)).toBe("2026-04-24");
  });
  it("Yahoo's range start: the same date months earlier (end-of-month safe)", () => {
    expect(monthsBefore("2026-11-30", 6)).toBe("2026-05-30");
    expect(monthsBefore("2026-08-31", 6)).toBe("2026-02-28");
    expect(monthsBefore("2026-01-15", 12)).toBe("2025-01-15");
    expect(monthsBefore("2026-12-01", 60)).toBe("2021-12-01");
  });
  it("the session a fresh history must reach", () => {
    expect(targetSession(new Date("2026-12-01T13:00:00Z"))).toBe("2026-11-30"); // 08:00 New York, before the open
    expect(targetSession(new Date("2026-12-01T15:00:00Z"))).toBe("2026-12-01"); // 10:00, market open
    expect(targetSession(new Date("2026-11-29T15:00:00Z"))).toBe("2026-11-27"); // Sunday
  });
  it("days to add on top of the saved prices skip weekends and holidays", () => {
    expect(daysAfter("2026-11-25", "2026-11-30")).toEqual(["2026-11-27", "2026-11-30"]);
    expect(daysAfter("2026-11-30", "2026-11-30")).toEqual([]);
  });
  it("a gap in recent days sends the stock back to Yahoo", () => {
    const days = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-27", "2026-11-30"].map((d) => bar(d, 10));
    expect(complete(days, "2026-11-23", "2026-11-30")).toBe(true); // 26th = Thanksgiving
    expect(complete(days.filter((b) => b.d !== "2026-11-25"), "2026-11-23", "2026-11-30")).toBe(false);
  });
  it("weekly bars: Monday-keyed, high/low/close of the week, volume summed", () => {
    const w = weeklyFromDaily([bar("2026-11-23", 10, { h: 11, l: 9, v: 100 }), bar("2026-11-24", 12, { h: 13, l: 10, v: 200 }), bar("2026-11-27", 11, { h: 12, l: 8, v: 50 }), bar("2026-11-30", 14, { v: 70 })]);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ o: 10, h: 13, l: 8, c: 11, v: 350, t: nyOpenTs("2026-11-23") });
    expect(w[1]).toMatchObject({ o: 14, c: 14, v: 70 });
    expect(toYBars([bar("2026-11-30", 5)])[0]).toMatchObject({ ts: nyOpenTs("2026-11-30"), close: 5 });
  });
});

describe("Full Scan returns", () => {
  const now = Date.parse("2026-12-01T21:00:00Z") / 1000;
  const series = [
    { ts: nyOpenTs("2025-12-31"), close: 100 },
    { ts: nyOpenTs("2026-01-02"), close: 102 },
    { ts: nyOpenTs("2026-09-01"), close: 150 },
    { ts: nyOpenTs("2026-10-30"), close: 160 },
    { ts: nyOpenTs("2026-11-23"), close: 170 },
    { ts: nyOpenTs("2026-11-30"), close: 180 },
    { ts: nyOpenTs("2026-12-01"), close: 198 },
  ];
  it("year to date starts at last year's final close", () => {
    const p = perfFromBars(series, now)!;
    expect(p.perf_ytd).toBe(98);
    expect(p.perf_1d).toBe(10);
    expect(p.price).toBe(198);
    expect(p.perf_1w).toBe(16.47); // vs Nov 23 (the last close at least 7 days back)
    expect(p.perf_1m).toBe(23.75); // vs Oct 30
    expect(p.perf_3m).toBe(32);    // vs Sep 1
  });
  it("a company listed this year starts at its first close", () => {
    expect(perfFromBars(series.slice(1), now)!.perf_ytd).toBe(94.12);
    expect(perfFromBars(series.slice(-1), now)).toBeNull();
  });
});

describe("universe filter numbers", () => {
  it("ADR over 14 bars, average volume over 10, price = last close", () => {
    const bars = Array.from({ length: 20 }, (_, i) => ({ h: 11, l: 9, c: 10, v: i < 10 ? 1 : 1000 }));
    expect(statsFromBars(bars)).toEqual({ price: 10, adrPct: 20, avgVolume10d: 1000 });
    expect(statsFromBars(bars.slice(0, 4))!.adrPct).toBeNull();
  });
});
