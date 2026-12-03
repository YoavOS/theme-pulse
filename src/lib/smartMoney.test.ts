import { describe, expect, it } from "vitest";
import { parseClusters, parseFlowLeaders, parseFundList, parseGamma, parseSqueeze, parseUnusual } from "../../supabase/functions/_shared/smartParse";
import { backedLeaders, marketLines, signalsBySymbol, type SmartLists } from "./smartMoney";
import fl from "./__fixtures__/smart/td-flow-leaders.json";
import flb from "./__fixtures__/smart/td-flow-leaders-bear.json";
import un from "./__fixtures__/smart/td-unusual.json";
import mh from "./__fixtures__/smart/eq-13f-most-held-delta.json";
import cl from "./__fixtures__/smart/eq-insider-scores-cluster.json";
import sq from "./__fixtures__/smart/eq-squeeze.json";
import gx from "./__fixtures__/smart/td-exposure-spy.json";

const L = <T,>(data: T) => ({ data, asOf: "2026-12-02", fetchedAt: "2026-12-03T08:00:00Z" });
const lists: SmartLists = {
  "flow-bullish": L(parseFlowLeaders(fl)), "flow-bearish": L(parseFlowLeaders(flb)), "options-unusual": L(parseUnusual(un)),
  "funds-most-new-holders": L(parseFundList(mh)), "insider-clusters": L(parseClusters(cl)), squeeze: L(parseSqueeze(sq)), "gamma-spy": L(parseGamma(gx)),
  breadth: L({ up: 1158, down: 860, total: 2019, strongUp: 165, strongDown: 106, equalWeight: 0.15, capWeight: -0.37 }),
};

describe("smart money page", () => {
  const sig = signalsBySymbol(lists, new Map([["ZZZ", { symbol: "ZZZ", filer_count: 220, filer_delta: 40, inst_own_pct: 50, short_pct: 2, days_to_cover: 1, quarter_end: "2026-09-30", short_date: null }]]));
  it("collects signals per stock, in words, without broken numbers", () => {
    expect(sig.get("MU")?.find((s) => s.kind === "options")?.tone).toBe("up");
    expect(sig.get("ZZZ")?.[0]).toMatchObject({ kind: "funds", tone: "up", text: "22% more funds holding it last quarter" });
    for (const arr of sig.values()) for (const s of arr) expect(s.text).not.toMatch(/NaN|undefined|null|Infinity/);
  });
  it("keeps only strong stocks, best-backed first", () => {
    const rs = new Map([["MU", { rating: 95, company: "Micron", industry: "Semis" }], ["ZZZ", { rating: 60, company: null, industry: null }]]);
    const b = backedLeaders(sig, rs, 80);
    expect(b.map((x) => x.symbol)).toEqual(["MU"]);
    expect(backedLeaders(sig, rs, 50).map((x) => x.symbol)).toContain("ZZZ");
  });
  it("market sentences", () => {
    const m = marketLines(lists);
    expect(m.find((x) => x.key === "gamma")).toMatchObject({ tone: "up" });
    expect(m.find((x) => x.key === "breadth")!.text).toMatch(/^1,158 stocks rose/);
    expect(m.find((x) => x.key === "flow")).toBeTruthy();
  });
});
