import { describe, expect, it } from "vitest";
import { allSessions, catalystParts } from "./moversCatalysts";
import { sessionMoves } from "../../supabase/functions/_shared/moversLogic";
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
