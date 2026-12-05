import { describe, expect, it } from "vitest";
import {
  parseAnalysts, parseBrief, parseClusters, parseDarkDaily, parseDarkLevels, parseEvents, parseFlowLeaders, parseFundList, parseGamma,
  fundOwnership, parseInsiders, parseOwners, parseScreener, parseSectorFlows, parseShorts, parseSqueeze, parseUnusual, parseVolatility, submissionEvents,
} from "../../supabase/functions/_shared/smartParse";
// Real answers saved on Dec 3 2026 (lists cut to 8 rows).
import own from "./__fixtures__/smart/eq-inst-ownership.json";
import act from "./__fixtures__/smart/eq-inst-activity.json";
import summ from "./__fixtures__/smart/eq-ownership-summary.json";
import tx from "./__fixtures__/smart/eq-insider-tx.json";
import prop from "./__fixtures__/smart/eq-proposed-sales.json";
import msShort from "./__fixtures__/smart/ms-short-interest.json";
import msFloat from "./__fixtures__/smart/ms-float.json";
import vol from "./__fixtures__/smart/td-volatility.json";
import dl from "./__fixtures__/smart/td-darkpool-levels.json";
import dd from "./__fixtures__/smart/td-darkpool-daily.json";
import fl from "./__fixtures__/smart/td-flow-leaders.json";
import fls from "./__fixtures__/smart/td-flow-leaders-sector.json";
import un from "./__fixtures__/smart/td-unusual.json";
import gx from "./__fixtures__/smart/td-exposure-spy.json";
import an from "./__fixtures__/smart/td-analysts.json";
import br from "./__fixtures__/smart/eq-earnings-briefs.json";
import ci from "./__fixtures__/smart/eq-call-insights.json";
import sc from "./__fixtures__/smart/eq-screener-tickers.json";
import tb from "./__fixtures__/smart/eq-13f-top-buys.json";
import mh from "./__fixtures__/smart/eq-13f-most-held-delta.json";
import cl from "./__fixtures__/smart/eq-insider-scores-cluster.json";
import sq from "./__fixtures__/smart/eq-squeeze.json";
import sf from "./__fixtures__/smart/eq-13f-flows-sector.json";
import k8 from "./__fixtures__/smart/ms-8k.json";

const clean = (v: unknown) => expect(JSON.stringify(v)).not.toMatch(/NaN|Infinity/);

describe("who's behind it — parsing real answers", () => {
  it("funds: quarters oldest first, buyers and sellers, ownership share", () => {
    const o = parseOwners(own, act, summ);
    expect(o.quarters.map((q) => q.date)).toEqual(["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]);
    expect(o.quarters.at(-1)!.funds).toBe(6078);
    expect(o.reportDate).toBe("2026-09-30");
    expect(o.buyers.length).toBeGreaterThan(0);
    expect(o.totalBuyers).toBe(3172);
    expect(o.instPct).toBeCloseTo(68.17, 1);
    expect(o.quarters.every(q => q.pctOut == null)).toBe(true);
    expect(o.sharesChangePct).toBeCloseTo(-2.07, 1);
    clean(o);
  });
  it("keeps reported shares when the ownership ratio is inconsistent or from another date", () => {
    const invalid = parseOwners(own,act,{ ...summ, institutional:{ percentOutstanding:115.1067 } });
    expect(invalid).toMatchObject({ instPct:null, ownershipUnavailable:"inconsistent" });
    expect(invalid.quarters.at(-1)?.shares).toBeGreaterThan(0);
    const mismatched = parseOwners(own,{ ...act, reportDate:"2026-06-30" },{ ...summ, reportDate:"2026-06-30" });
    expect(mismatched).toMatchObject({ instPct:null, reportDate:"2026-09-30", totalBuyers:null });
    expect(fundOwnership({ ...invalid, instPct:115, v:2 },75)).toBeNull();
  });
  it("excludes filings from other issuers even when the request returns them", () => {
    expect(parseEvents(k8,{ symbol:"TFX",cik:96943 })).toEqual([]);
    const base = { filing_date:"2026-12-04", secondary_category:"material_agreements" };
    const response = { results:[{ ...base,cik:"0000096943",tickers:["TFX"] },{ ...base,cik:"0001323885",tickers:["ATRC"] }] };
    expect(parseEvents(response,{ symbol:"TFX",cik:96943 })).toHaveLength(1);
    expect(parseEvents(response,{ symbol:"ATRC",cik:null })).toHaveLength(1);
  });
  it("keeps dated 6-K and 8-K submissions distinct and does not guess what a generic form contains", () => {
    const events = submissionEvents(123,{
      form:["6-K","8-K","4"], filingDate:["2026-12-04","2026-12-03","2026-12-02"],
      accessionNumber:["0000000123-26-000004","0000000123-26-000003","0000000123-26-000002"],
      primaryDocument:["foreign.htm","domestic.htm","trade.htm"], primaryDocDescription:["6-K","8-K",""],
      items:["","2.02,9.01",""],
    },"2026-12-05");
    expect(events).toMatchObject([
      {form:"6-K",category:"issuer_filing",text:null,url:"https://www.sec.gov/Archives/edgar/data/123/000000012326000004/foreign.htm"},
      {form:"8-K",category:"earnings_and_performance"},
    ]);
  });
  it("does not turn duplicate or skipped filings into a quarterly change", () => {
    const q = (reportDate:string,totalShares:number) => ({ reportDate, totalShares, institutions:10 });
    const history = parseOwners({data:[q("2026-03-31",100),q("2026-09-30",120),q("2026-09-30",125)]},null);
    expect(history.quarters.map(row => row.shares)).toEqual([100,125]);
    expect(history.sharesChangePct).toBeNull();
  });
  it("insiders: only open-market buys and sells, 90-day totals", () => {
    const i = parseInsiders(tx, prop, "2026-12-03");
    expect(i.trades.every((t) => t.side === "buy" || t.side === "sell")).toBe(true);
    expect(i.trades[0]).toMatchObject({ date: "2026-11-19", side: "sell", plan: true });
    expect(i.sellValue90).toBeGreaterThan(0);
    expect(i.proposed.length).toBeGreaterThan(0);
    // each trade against what the insider held: 1,434 shares sold of 2,687,660 held before
    expect(i.trades[0].posPct).toBeCloseTo(0.05, 2);
    const p = i.people90!.find((x) => x.side === "sell")!;
    expect(p.pctOfHolding).not.toBeNull();
    expect(p.pctOfHolding!).toBeLessThan(5);
    clean(i);
  });
  it("short interest and float", () => {
    const s = parseShorts({ results: [{ settlement_date: "2026-10-31", short_interest: 100, days_to_cover: 2, avg_daily_volume: 50 }, ...msShort.results.filter((r: { ticker: string }) => r.ticker === msShort.results[0].ticker)] }, msFloat);
    expect(s.history[0].date).toBe("2026-10-31");
    expect(s.float).toBeGreaterThan(0);
    clean(s);
  });
  it("options, dark pool, gamma", () => {
    const v = parseVolatility(vol);
    expect(v.expectedMovePct).toBe(6.11);
    expect(v.ivRank).toBeCloseTo(44.91, 1);
    expect(parseDarkLevels(dl).levels[0].price).toBe(152.54);
    expect(parseDarkDaily(dd).rows[0].symbol).toBe("VOO");
    const f = parseFlowLeaders(fl);
    expect(f.date).toBe("2026-12-02");
    expect(f.rows[0]).toMatchObject({ symbol: "MU", net: 44808840 });
    expect(parseFlowLeaders(fls).rows[0]).toMatchObject({ symbol: null, sector: "Technology" });
    expect(parseUnusual(un).rows[0]).toMatchObject({ symbol: "SPX", type: "call", strike: 7420 });
    expect(parseGamma(gx)).toMatchObject({ spot: 738.847, total: -720373000, flip: 720.273 });
  });
  it("analysts and the earnings call brief", () => {
    const a = parseAnalysts(an);
    expect(a.buy + a.hold + a.sell).toBeGreaterThan(0);
    const b = parseBrief(br, ci)!;
    expect(b.fiscalYear).toBe(2027);
    expect(b.tldr).toMatch(/record/);
    expect(b.bullish.length).toBeGreaterThan(0);
    expect(b.guidance.find((g) => g.metric === "Revenue")?.low).toBe(130000000000);
    expect(b.tone).not.toBeNull();
    clean(b);
  });
  it("screener rows and whole-market lists", () => {
    const s = parseScreener(sc);
    expect(s.rows.find((r) => r.symbol === "AAPL")).toMatchObject({ filer_count: 6172, filer_delta: -26, quarter_end: "2026-09-30", short_date: "2026-11-13" });
    expect(parseFundList(tb).rows.length).toBeGreaterThan(0);
    expect(parseFundList(mh).rows[0].deltaFilers).not.toBeNull();
    expect(parseClusters(cl).rows[0].cluster).toBe(true);
    expect(parseSqueeze(sq).date).toBe("2026-11-13");
    const flows = parseSectorFlows(sf);
    expect(flows.rows.length).toBeGreaterThan(3);
    expect(flows.rows[0].net).toBeGreaterThanOrEqual(flows.rows.at(-1)!.net);
    expect(parseEvents(k8)[0].category).toBe("earnings_and_performance");
  });
});
