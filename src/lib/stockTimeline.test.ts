import { describe, expect, it } from "vitest";
import { buildTimeline, sinceDate } from "./stockTimeline";
import { parseInsiders, parseOwners, parseEvents } from "../../supabase/functions/_shared/smartParse";
import own from "./__fixtures__/smart/eq-inst-ownership.json";
import act from "./__fixtures__/smart/eq-inst-activity.json";
import tx from "./__fixtures__/smart/eq-insider-tx.json";
import prop from "./__fixtures__/smart/eq-proposed-sales.json";
import k8 from "./__fixtures__/smart/ms-8k.json";
const bars = { d: ["2026-06-01", "2026-09-30", "2026-11-19", "2026-12-03"], o: [1, 1, 1, 1], h: [1, 1, 1, 1], l: [1, 1, 1, 1], c: [100, 110, 120, 132], v: [1, 1, 1, 1] };
describe("stock timeline", () => {
  it("since a date", () => {
    expect(sinceDate(bars, "2026-09-30")).toBeCloseTo(20, 6);
    expect(sinceDate(bars, "2026-11-18")).toBeCloseTo(10, 6);
    expect(sinceDate(null, "2026-01-01")).toBeNull();
  });
  it("merges every kind of event, newest first, no broken text", () => {
    const at = "2026-12-03T00:00:00Z", part = <T,>(data: T) => ({ data, fetchedAt: at });
    const s = { ok: true, symbol: "NVDA", sponsorship: null, shortLatest: null, parts: { owners: part(parseOwners(own, act)), insiders: part(parseInsiders(tx, prop, "2026-12-03")), events: part(parseEvents(k8)) } };
    const reports = [{ date: "2026-11-19", hour: "amc", epsActual: 1, epsEstimate: 0.9, revenueActual: 1, revenueEstimate: 1, epsSurprisePct: 11, revSurprisePct: 2, gapPct: 4.8, dayPct: 3.2, reactionDate: "2026-11-20" }] as never[];
    const t = buildTimeline(s as never, reports, bars, "2026-12-03");
    expect(new Set(t.map((e) => e.kind))).toEqual(new Set(["earnings", "insider", "funds", "filing"]));
    expect(t.map((e) => e.date)).toEqual([...t.map((e) => e.date)].sort().reverse());
    expect(t.find((e) => e.kind === "earnings")!.title).toBe("Earnings: EPS beat by 11%, sales beat by 2.0%");
    for (const e of t) expect(`${e.title} ${e.detail ?? ""}`).not.toMatch(/NaN|undefined|null/);
  });
});
