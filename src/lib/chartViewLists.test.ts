import { describe, expect, it } from "vitest";
import { DEFAULTS, activeChips, applySettings, ratingsFor, type ViewStock } from "./chartViewLists";
const v = (symbol: string, rs: number, extra: Partial<ViewStock> = {}): ViewStock => ({ symbol, company: symbol, industry: extra.industry ?? "A", price: 50, dollarVol: 5e7, change1d: rs / 10,
  rs: { overall: rs, "1w": -rs }, rsNh20: false, rsNh6m: false, nhDays: null, stage: 2, fromHigh: -5, ema21Pct: 2, nextReport: null, fundsAdding: false, ...extra });
const list = [v("A1", 10), v("A2", 50, { industry: "B" }), v("A3", 90, { nextReport: "2026-12-05" }), v("A4", 70, { industry: "B", stage: 3 }), v("A5", 30, { fundsAdding: true })];
const by = new Map(list.map((x) => [x.symbol, x]));
describe("chart view lists", () => {
  it("ratings by period", () => {
    expect(ratingsFor(list, "overall").get("A3")).toBe(99);
    expect(ratingsFor(list, "1w").get("A1")).toBe(99);
  });
  it("filters and sorts with industry sections", () => {
    const r = ratingsFor(list, "overall");
    const rows = applySettings(list.map((x) => x.symbol), by, { ...DEFAULTS.rs, minRs: 41 }, r, "2026-12-03");
    expect(rows.map((x) => x.symbol)).toEqual(["A3", "A4", "A2"]);
    const rows2 = applySettings(list.map((x) => x.symbol), by, { ...DEFAULTS.rs, minRs: 41, stage2: true, hideReportingDays: 5 }, r, "2026-12-03");
    expect(rows2.map((x) => x.symbol)).toEqual(["A2"]);
    expect(applySettings(["A5", "A1", "ZZ"], by, { ...DEFAULTS.leaders, fundsAdding: true }, r, "2026-12-03").map((x) => x.symbol)).toEqual(["A5"]);
    expect(applySettings(["A5", "A1"], by, DEFAULTS.leaders, r, "2026-12-03").map((x) => x.order)).toEqual([0, 1]);
  });
  it("chips", () => {
    expect(activeChips({ ...DEFAULTS.rs, stage2: true }, DEFAULTS.rs).map((c) => c.label)).toEqual(["RS ≥ 75", "Stage 2"]);
  });
});
