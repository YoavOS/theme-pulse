import { describe, expect, it } from "vitest";
import { smartAlerts } from "./smartAlerts";
const part = <T,>(data: T) => ({ data, fetchedAt: "" });
describe("portfolio alerts from who's behind it", () => {
  it("unplanned insider selling, insider buying, short jump, funds leaving, an announcement", () => {
    const s = { ok: true, symbol: "X", sponsorship: null, shortLatest: null, parts: {
      insiders: part({ trades: [{ date: "2026-11-20", name: "A", role: "CEO", side: "sell", shares: 1, value: 2e6, price: 1, plan: false }, { date: "2026-11-25", name: "B", role: "Dir", side: "buy", shares: 1, value: 3e5, price: 1, plan: false }], proposed: [], buyValue90: 3e5, sellValue90: 2e6, buyers90: 1, sellers90: 1 }),
      shorts: part({ history: [{ date: "2026-10-31", shares: 1e6, daysToCover: 2, avgVolume: null }, { date: "2026-11-14", shares: 1.5e6, daysToCover: 3, avgVolume: null }], float: 3e7, floatPct: 90, pctFloat: 5, changePct: 50 }),
      owners: part({ quarters: [{ date: "2026-06-30", funds: 400, changePct: null }, { date: "2026-09-30", funds: 360, changePct: null }], reportDate: null, buyers: [], sellers: [], totalBuyers: null, totalSellers: null, instPct: null, insiderPct: null }),
      events: part([{ date: "2026-12-01", category: "corporate_governance", detail: "officer_departure", text: null, url: null }]),
    } };
    const a = smartAlerts("X", s as never, "2026-12-03");
    expect(a.map((x) => x.level)).toEqual(["medium", "good", "medium", "low", "low"]);
    expect(a[4].text).toBe("Company announcement this week: officer departure");
  });
});
