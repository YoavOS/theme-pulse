import { describe, expect, it } from "vitest";
import { allSessions, catalystParts, sessionRows } from "./moversCatalysts";
import { afterHoursContext, sessionMoves } from "../../supabase/functions/_shared/moversLogic";
describe("movers & catalysts", () => {
  it("colors the marked figures", () => {
    expect(catalystParts("EPS of {+$0.24} and outlook to {-$22 billion}.")).toEqual([
      { text: "EPS of ", tone: null }, { text: "$0.24", tone: "pos" }, { text: " and outlook to ", tone: null }, { text: "$22 billion", tone: "neg" }, { text: ".", tone: null }]);
  });
  it("moves per session from a quote", () => {
    expect(sessionMoves({ session: "premarket", change_pct: 27.18 })).toEqual({ pre: 27.18 });
    expect(sessionMoves({ session: "regular", change_pct: 5, gap_pct: 8 })).toEqual({ pre: 8, regular: 5 });
    const post = sessionMoves({ session: "after_hours", price: 90, previous_close: 100, regular_close: 100, gap_pct: 1 });
    expect(post.pre).toBe(1); expect(post.regular).toBe(0); expect(post.post).toBeCloseTo(-10);
  });
  it("All keeps each stock once, from its latest session", () => {
    const r = (symbol: string, chg: number) => ({ symbol, chg, name: null, price: null, marketCap: null, sector: null, sentiment: "Bullish" as const, catalyst: null, sources: [], at: "" });
    const a = allSessions({ date: "2026-12-02", updatedAt: null, sessions: { pre: [r("A", 5), r("B", 4)], regular: [r("A", 9)], post: [] } });
    expect(a.find((x) => x.symbol === "A")).toMatchObject({ chg: 9, session: "regular" }); expect(a).toHaveLength(2);
  });
});
import { shownMove } from "./moversCatalysts";
describe("the move as it is now", () => {
  const row = { symbol: "RBRK", name: null, chg: 10, price: 135, marketCap: null, sector: null, sentiment: "Bullish" as const, catalyst: null, sources: [], at: "",
    hist: [{ d: "2026-12-02", c: 100 }, { d: "2026-12-03", c: 130 }], prevClose: 130 };
  it("uses the live move of the running session", () => {
    const s = shownMove(row, "pre", { pre: 3.1, regular: null, post: null, state: "pre", price: 134, prevClose: 130, rvol: null });
    expect(s.chg).toBe(3.1); expect(s.live).toBe(true); expect(s.label).toBe("now · pre-market");
  });
  it("says when it's a 2-day move", () => {
    expect(shownMove(row, "pre", { pre: 3.1, regular: null, post: null, state: "pre", price: 134, prevClose: 130, rvol: null }).multi).toBe("+34% in 2 days");
  });
  it("keeps the saved move without a live quote", () => expect(shownMove({ ...row, hist: [] }, "regular").chg).toBe(10));
  it("shows an archived after-hours rebound in the context of the matching regular session", () => {
    const day = {date:"2026-12-07",updatedAt:null,sessions:{pre:[],regular:[{...row,chg:-35.77}],post:[{...row,chg:5.16}]}};
    const [post] = sessionRows(day,"post");
    expect(post.chg).toBe(5.16);
    expect(post.shown.postContext).toMatchObject({regular:-35.77,label:"Partial rebound"});
    expect(post.shown.postContext?.net).toBeCloseTo(-32.46,2);
    expect(post.shown.postContext?.offsetPct).toBeCloseTo(9.27,2);
    expect(sessionRows(day,"regular")[0].shown.postContext).toBeNull();
    expect(shownMove({...row,regularChg:-35.77},"post",{pre:null,regular:-10,post:12,state:"post",price:null,prevClose:null,rvol:null})
      .postContext?.label).toBe("Reversed up");
  });
  it("distinguishes a fading rally, a full reversal and missing context", () => {
    expect(afterHoursContext(25,-5)?.label).toBe("Rally fades");
    expect(afterHoursContext(25,-25)?.label).toBe("Reversed down");
    expect(afterHoursContext(25,-20)?.label).toBe("Back near flat");
    expect(afterHoursContext(-25,-5)?.label).toBe("Extends loss");
    expect(afterHoursContext(null,5)).toBeNull();
  });
});
