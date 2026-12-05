import { describe, expect, it } from "vitest";
import { DEFAULTS, activeChips, applySettings, ratingsFor, sectionRows, type ViewStock } from "./chartViewLists";
import { normalizeChartSections } from "./chartLists";
const v = (symbol: string, rs: number, extra: Partial<ViewStock> = {}): ViewStock => ({ symbol, company: symbol, industry: extra.industry ?? "A", price: 50, dollarVol: 5e7, change1d: rs / 10,
  rs: { overall: rs, "1w": -rs }, rsNh20: false, rsNh6m: false, nhDays: null, stage: 2, fromHigh: -5, ema21Pct: 2, nextReport: null, fundsAdding: false, ...extra });
const list = [v("A1", 10), v("A2", 50, { industry: "B" }), v("A3", 90, { nextReport: "2026-12-05" }), v("A4", 70, { industry: "B", stage: 3 }), v("A5", 30, { fundsAdding: true })];
const by = new Map(list.map((x) => [x.symbol, x]));
describe("chart view lists", () => {
  it("keeps the builder's section and symbol order when moving a list onto the chart", () => {
    expect(normalizeChartSections([
      {name:"First",symbols:["NASDAQ:NVDA","TSM","!!!"]},
      {name:"Second",symbols:["nvda","NYSE:BRK.B","COHU"]},
    ])).toEqual([{name:"First",symbols:["NVDA","TSM"]},{name:"Second",symbols:["BRK.B","COHU"]}]);
  });
  it("ratings by period", () => {
    expect(ratingsFor(list, "overall").get("A3")).toBe(99);
    expect(ratingsFor(list, "1w").get("A1")).toBe(99);
  });
  it("filters and sorts the selected stock list", () => {
    const r = ratingsFor(list, "overall");
    const rows = applySettings(list.map((x) => x.symbol), by, { ...DEFAULTS.rs, minRs: 41 }, r);
    expect(rows.map((x) => x.symbol)).toEqual(["A3", "A4", "A2"]);
    const rows2 = applySettings(list.map((x) => x.symbol), by, { ...DEFAULTS.rs, minRs: 41, stage2: true }, r);
    expect(rows2.map((x) => x.symbol)).toEqual(["A3", "A2"]);
    expect(applySettings(["A5", "A1", "ZZ"], by, { ...DEFAULTS.leaders, fundsAdding: true }, r).map((x) => x.symbol)).toEqual(["A5"]);
    expect(applySettings(["A5", "A1"], by, DEFAULTS.leaders, r).map((x) => x.order)).toEqual([0, 1]);
  });
  it("accepts an exact RS cutoff and ignores saved values from retired chart filters", () => {
    const legacySettings = { ...DEFAULTS.rs, minRs:73, minPrice:999, minDollarVolM:999, near21:1, hideReportingDays:14 };
    const rows = applySettings(["A1","A2","A3","A4"], by, legacySettings,
      new Map([["A1",72],["A2",73],["A3",74],["A4",75]]));
    expect(rows.map(row => row.symbol)).toEqual(["A4","A3","A2"]);
  });
  it("groups by the trading list taxonomy and ranking, or preserves the saved sections", () => {
    const samples = [v("NVDA",90,{industry:"Semiconductors"}),v("AMD",40,{industry:"Semiconductors"}),
      v("AAPL",75,{industry:"Technology Hardware, Storage & Peripherals"}),v("JPM",80,{industry:"Diversified Banks"})];
    const rows = samples.map((stock,order) => ({...stock,order,rating:stock.rs.overall ?? null,group:"Saved"}));
    const themes = new Map([["NVDA","AI"],["AMD","AI"],["AAPL","Hardware"]]);
    const industry = sectionRows(rows,"industry","overall",themes);
    expect(industry.map(row => row.symbol)).toEqual(["JPM","AAPL","NVDA","AMD"]);
    expect(industry[2].group).toBe("Semiconductors & Semiconductor Equipment");
    expect(sectionRows(rows,"subIndustry","overall",themes).find(row => row.symbol === "NVDA")?.group).toBe("Semiconductors");
    expect(sectionRows(rows,"sector","overall",themes).map(row => row.group)).toEqual(["Financials","Information Technology","Information Technology","Information Technology"]);
    expect(sectionRows(rows,"theme","overall",themes).map(row => row.group)).toEqual(["No theme","Hardware","AI","AI"]);
    expect(sectionRows(rows,"original","overall",themes)).toBe(rows);
    expect(sectionRows(rows,"none","overall",themes).every(row => !row.group)).toBe(true);
  });
  it("chips", () => {
    expect(activeChips({ ...DEFAULTS.rs, stage2: true }, DEFAULTS.rs).map((c) => c.label)).toEqual(["RS ≥ 75", "Stage 2"]);
  });
});
