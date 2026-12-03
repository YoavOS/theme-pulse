import { describe, expect, it } from "vitest";
import {
  parseAnalysts, parseBrief, parseClusters, parseDarkDaily, parseDarkLevels, parseEvents, parseFlowLeaders, parseFundList, parseGamma,
  parseInsiders, parseOwners, parseScreener, parseSectorFlows, parseShorts, parseSqueeze, parseUnusual, parseVolatility,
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
    // share of the company held, per quarter, and the change in shares held (not just the number of funds)
    expect(o.quarters.at(-1)!.pctOut).toBeCloseTo(68.17, 1);
    expect(o.sharesChangePct).toBeCloseTo(-2.07, 1);
    clean(o);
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
