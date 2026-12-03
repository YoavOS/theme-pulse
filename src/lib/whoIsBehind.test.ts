import { describe, expect, it } from "vitest";
import { parseAnalysts, parseBrief, parseDarkLevels, parseEvents, parseInsiders, parseOwners, parseShorts, parseVolatility } from "../../supabase/functions/_shared/smartParse";
import { findings, headline, type SmartStock } from "./whoIsBehind";
import own from "./__fixtures__/smart/eq-inst-ownership.json";
import act from "./__fixtures__/smart/eq-inst-activity.json";
import tx from "./__fixtures__/smart/eq-insider-tx.json";
import prop from "./__fixtures__/smart/eq-proposed-sales.json";
import msFloat from "./__fixtures__/smart/ms-float.json";
import vol from "./__fixtures__/smart/td-volatility.json";
import dl from "./__fixtures__/smart/td-darkpool-levels.json";
import an from "./__fixtures__/smart/td-analysts.json";
import br from "./__fixtures__/smart/eq-earnings-briefs.json";
import ci from "./__fixtures__/smart/eq-call-insights.json";
import k8 from "./__fixtures__/smart/ms-8k.json";

const at = "2026-12-03T00:00:00Z";
const part = <T,>(data: T) => ({ data, fetchedAt: at });
const full: SmartStock = {
  ok: true, symbol: "NVDA", sponsorship: null, shortLatest: null,
  parts: {
    owners: part(parseOwners(own, act)), insiders: part(parseInsiders(tx, prop, "2026-12-03")),
    shorts: part(parseShorts({ results: [{ settlement_date: "2026-10-31", short_interest: 200e6, days_to_cover: 1.1 }, { settlement_date: "2026-11-14", short_interest: 230e6, days_to_cover: 1.3 }] }, msFloat)),
    options: part({ vol: parseVolatility(vol), dark: parseDarkLevels(dl) }), analysts: part(parseAnalysts(an)), brief: part(parseBrief(br, ci)), events: part(parseEvents(k8)),
  },
};

describe("who's behind it — sentences", () => {
  it("says something for every part, with no broken numbers", () => {
    const f = findings(full, 140, "2026-12-03");
    expect(f.map((x) => x.area)).toEqual(["funds", "insiders", "shorts", "options", "dark", "analysts", "call", "events"]);
    for (const x of f) { expect(x.text).not.toMatch(/NaN|undefined|null|Infinity/); expect(x.short.length).toBeGreaterThan(3); }
    const fu = f.find((x) => x.area === "funds")!;
    // NVDA, Sep 30 2026: 9 more funds, but together they held 2.1% fewer shares — ownership fell
    expect(fu.text).toMatch(/^Funds together held 2\.1% fewer shares/);
    expect(fu.text).toMatch(/number of funds holding it: 6,078 \(\+0\.1%\)/);
    expect(fu.tone).toBe("down");
    expect(f.find((x) => x.area === "shorts")!.text).toMatch(/\+15% since/);
    expect(f.find((x) => x.area === "dark")!.text).toMatch(/152\.54 — 9\.0% above/);
    expect(f.find((x) => x.area === "analysts")!.text).toMatch(/35 analysts: 28 positive, 7 neutral, 0 negative/);
    expect(headline(f)).toMatch(/^[A-Z].*\.$/);
  });
  it("falls back to the weekly fund row and the market-wide short table", () => {
    const f = findings({ ok: true, symbol: "X", parts: {}, shortLatest: { settlement_date: "2026-11-14", short_interest: 5e6, days_to_cover: 3 },
      sponsorship: { symbol: "X", filer_count: 420, filer_delta: 40, inst_own_pct: 70, short_pct: null, days_to_cover: null, insider_score: null, net_insider_buy: null, quarter_end: "2026-09-30", short_date: null } }, 10, "2026-12-03");
    expect(f.map((x) => x.area)).toEqual(["funds", "shorts"]);
    expect(f[0]).toMatchObject({ tone: "up" });
    expect(f[0].text).toMatch(/\+40 vs the quarter before \(\+10\.5%\)/);
  });
  it("insider buying counts more than planned selling", () => {
    const ins = { trades: [{ date: "2026-11-20", name: "A", role: "CEO", side: "buy" as const, shares: 1000, value: 500000, price: 500, plan: false },
      { date: "2026-11-10", name: "B", role: "CFO", side: "sell" as const, shares: 2000, value: 2e6, price: 1000, plan: true }], proposed: [], buyValue90: 500000, sellValue90: 2e6, buyers90: 1, sellers90: 1 };
    const f = findings({ ok: true, symbol: "X", parts: { insiders: part(ins) }, sponsorship: null, shortLatest: null }, null, "2026-12-03");
    expect(f[0]).toMatchObject({ area: "insiders", tone: "up", short: "an insider is buying" });
  });
  it("judges a sale by how much of the seller's holding it was", () => {
    const mk = (pct: number, plan: boolean) => ({ trades: [{ date: "2026-11-10", name: "B", role: "CFO", side: "sell" as const, shares: 2000, value: 2e6, price: 1000, plan }], proposed: [], buyValue90: 0, sellValue90: 2e6, buyers90: 0, sellers90: 1,
      people90: [{ name: "B", role: "CFO", side: "sell" as const, shares: 2000, value: 2e6, plannedShare: plan ? 1 : 0, heldAfter: 1, pctOfHolding: pct, last: "2026-11-10" }] });
    const one = (pct: number, plan: boolean) => findings({ ok: true, symbol: "X", parts: { insiders: part(mk(pct, plan)) }, sponsorship: null, shortLatest: null }, null, "2026-12-03")[0];
    expect(one(2, false)).toMatchObject({ tone: "flat" });
    expect(one(2, false).text).toMatch(/2% of their shares.*routine selling/);
    expect(one(35, false)).toMatchObject({ tone: "down", short: "an insider sold a big part" });
    expect(one(35, true)).toMatchObject({ tone: "flat" });
    expect(one(35, true).text).toMatch(/planned months ahead/);
  });
  it("nothing to say → empty", () => {
    expect(findings(null, null)).toEqual([]);
    expect(headline([])).toBeNull();
  });
});
