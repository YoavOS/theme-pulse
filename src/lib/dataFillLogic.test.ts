import { describe, expect, it } from "vitest";
import { lastFinishedSession, lastFromSecFilings, mayTryAgain, pickLastDate, pickNextDate, planTasks, recentSessions, type Gaps } from "../../supabase/functions/_shared/fillLogic";
import { describeResult, TASK_GAP } from "./dataFiller";

const today = "2026-12-01";

describe("which earnings date to trust", () => {
  it("prefers a confirmed date, then Finnhub, then an unconfirmed Tradytics date", () => {
    expect(pickNextDate(today, [{ date: "2027-01-28", source: "Tradytics" }, { date: "2027-01-26", source: "Finnhub" }], null)).toBe("2027-01-26");
    expect(pickNextDate(today, [{ date: "2027-01-28", source: "Tradytics", confirmed: true }, { date: "2027-01-26", source: "Finnhub" }], null)).toBe("2027-01-28");
    expect(pickNextDate(today, [{ date: "2027-02-03", source: "Tradytics" }], null)).toBe("2027-02-03");
  });
  it("rejects past dates, far-away dates and the quarter just reported", () => {
    expect(pickNextDate(today, [{ date: "2026-11-30", source: "Finnhub" }], null)).toBeNull();
    expect(pickNextDate(today, [{ date: "2027-06-30", source: "Finnhub" }], null)).toBeNull();
    expect(pickNextDate(today, [{ date: "2026-12-10", source: "Finnhub" }], "2026-11-25")).toBeNull();
    expect(pickNextDate(today, [{ date: "bad", source: "Finnhub" }], null)).toBeNull();
  });
  it("last report = newest past date that came with results", () => {
    expect(pickLastDate(today, [{ date: "2026-10-28", hasActual: true }, { date: "2026-11-20", hasActual: false }, { date: "2026-07-29", hasActual: true }])).toBe("2026-10-28");
    expect(pickLastDate(today, [{ date: "2026-12-05", hasActual: true }])).toBeNull();
  });
});

describe("last report date from SEC filings", () => {
  it("takes the newest 8-K with item 2.02 in the last 200 days", () => {
    const recent = { form: ["8-K", "10-Q", "8-K", "8-K", "8-K"], filingDate: ["2026-11-20", "2026-11-05", "2026-10-28", "2026-07-29", "2025-01-30"],
      items: ["5.02,9.01", "", "2.02,9.01", "2.02", "2.02"] };
    expect(lastFromSecFilings(today, recent)).toBe("2026-10-28");
    expect(lastFromSecFilings(today, { form: ["8-K"], filingDate: ["2025-01-30"], items: ["2.02"] })).toBeNull();
    expect(lastFromSecFilings(today, undefined)).toBeNull();
  });
});

describe("asking again", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("waits 1, 3, 7, then 14 days after attempts that found nothing", () => {
    expect(mayTryAgain(undefined, now)).toBe(true);
    expect(mayTryAgain({ tries: 1, last_try: "2026-12-09T13:00:00Z" }, now)).toBe(false);
    expect(mayTryAgain({ tries: 1, last_try: "2026-12-09T11:00:00Z" }, now)).toBe(true);
    expect(mayTryAgain({ tries: 3, last_try: "2026-12-05T12:00:00Z" }, now)).toBe(false);
    expect(mayTryAgain({ tries: 9, last_try: "2026-11-25T12:00:00Z" }, now)).toBe(true);
  });
});

describe("market sessions", () => {
  it("today's bar counts only 30 minutes after the close", () => {
    expect(lastFinishedSession(new Date("2026-12-01T20:00:00Z"))).toBe("2026-11-30"); // 15:00 New York
    expect(lastFinishedSession(new Date("2026-12-01T21:40:00Z"))).toBe("2026-12-01"); // 16:40 New York
    expect(lastFinishedSession(new Date("2026-11-29T15:00:00Z"))).toBe("2026-11-27"); // Sunday → Friday (half day)
  });
  it("lists trading days only, newest first", () => {
    const s = recentSessions(new Date("2026-12-01T20:00:00Z"), 10);
    expect(s[0]).toBe("2026-11-30");
    expect(s).not.toContain("2026-11-26"); // Thanksgiving
    expect(s).not.toContain("2026-11-29"); // Sunday
  });
});

describe("what to do next", () => {
  const g: Gaps = { universe: 1616, nextEarnings: 770, nextEarningsReady: 700, lastEarnings: 600, lastEarningsReady: 250, industry: 68, industryReady: 64, stage: 74,
    stageReady: ["A", "VEEV"], longRecord: 34, longRecordReady: 34, noAnnualFilings: 60, prices: 3, pricesReady: ["X"], marketSessions: ["2026-11-30"],
    smartLists: 5, sponsorship: 2, sponsorshipReady: ["A", "B"], shortInterest: 1 };
  const all = { bulkFresh: false, skip: [], finnhub: true, tradytics: true, massive: true, equibles: true };
  it("reads the whole calendar first, then company by company, then the rest", () => {
    expect(planTasks(g, all).map((t) => t.id)).toEqual(["earnings-bulk", "earnings-each", "last-sec", "sessions", "prices", "industry", "stages", "smart-lists", "short-interest", "sponsorship", "long-record"]);
  });
  it("skips what was just done or has no key, and stops when nothing is left", () => {
    expect(planTasks(g, { ...all, bulkFresh: true, skip: ["industry"], massive: false }).map((t) => t.id)).toEqual(["earnings-each", "last-sec", "prices", "stages", "smart-lists", "sponsorship", "long-record"]);
    const none: Gaps = { ...g, nextEarnings: 0, nextEarningsReady: 0, lastEarnings: 0, lastEarningsReady: 0, industryReady: 0, stageReady: [], longRecordReady: 0, pricesReady: [], marketSessions: [], smartLists: 0, sponsorshipReady: [], shortInterest: 0 };
    expect(planTasks(none, all)).toEqual([]);
  });
  it("every step has a count to watch and a readable result", () => {
    for (const t of planTasks(g, all)) {
      expect(TASK_GAP[t.id]).toBeTruthy();
      expect(describeResult(t.id, {})).not.toMatch(/undefined|NaN/);
    }
  });
});
