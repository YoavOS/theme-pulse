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

import { fundAgreement, ipoLab, squeezeWatch } from "./smartMoney";
import { parseFamousFunds, parseIpos } from "../../supabase/functions/_shared/smartParse";
import funds from "./__fixtures__/smart/td-funds.json";
describe("squeeze watch, IPO lab, fund tracker", () => {
  it("squeeze watch keeps strong stocks and explains them", () => {
    const rs = new Map([["AAA", { rating: 90, company: "A", industry: null }], ["BBB", { rating: 40, company: "B", industry: null }]]);
    const v = squeezeWatch([{ symbol: "AAA", score: 80, shortPct: 0.22, daysToCover: 6.5, siChangePct: -0.12 }, { symbol: "BBB", score: 95, shortPct: 0.3, daysToCover: 9, siChangePct: 0.1 }], rs, 70);
    expect(v.map((x) => x.symbol)).toEqual(["AAA"]);
    expect(v[0].why).toBe("22% of shares sold short · 6.5 days to cover · shorts already covering");
  });
  it("IPOs: listed common stock only, lock-up and return since the IPO price", () => {
    const rows = parseIpos({ results: [
      { ticker: "NEWX", listing_date: "2026-07-01", security_type: "CS", ipo_status: "history", final_issue_price: 20, issuer_name: "New X" },
      { ticker: "SPAU", listing_date: "2026-07-01", security_type: "SP", ipo_status: "history" },
      { ticker: "PEND", listing_date: null, security_type: "CS", ipo_status: "pending" },
    ] });
    expect(rows.map((r) => r.symbol)).toEqual(["NEWX"]);
    const v = ipoLab(rows, new Map([["NEWX", { rating: 95, company: "New X", industry: null, price: 30 }]]), "2026-12-04");
    expect(v[0]).toMatchObject({ days: 156, lockup: "2026-12-28", lockupIn: 24, vsIpo: 50 });
  });
  it("fund tracker finds where funds agree", () => {
    const f = parseFamousFunds(funds);
    expect(f.length).toBeGreaterThan(3);
    expect(f[0].top[0].symbol).toBe("PSX");
    const a = fundAgreement(f, new Map());
    for (const x of a) expect(new Set([...x.funds, ...x.buying]).size).toBeGreaterThanOrEqual(2);
  });
});
