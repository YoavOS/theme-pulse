import { describe, expect, it } from "vitest";
import { datesIn, futureEvents, lockupEvent } from "../../supabase/functions/_shared/futureEvents";

const item = (title: string, text: string, published = "2026-11-20") => ({ title, text, source: "Business Wire", url: "https://x.test/a", published });

describe("upcoming events from the company's words", () => {
  it("reads exact dates, quarters, halves and 'late 2027'", () => {
    expect(datesIn("PDUFA target action date of March 15, 2027", "2026-11-20")).toEqual([{ date: "2027-03-15", exact: true }]);
    expect(datesIn("topline data expected in the first half of 2027", "2026-11-20")).toEqual([{ date: "2027-01-01", end: "2027-06-30", exact: false }]);
    expect(datesIn("readout in Q2 2027", "2026-11-20")).toEqual([{ date: "2027-04-01", end: "2027-06-30", exact: false }]);
    expect(datesIn("expected to close in late 2027", "2026-11-20")).toEqual([{ date: "2027-09-01", end: "2027-12-31", exact: false }]);
    expect(datesIn("on January 12", "2026-11-20")).toEqual([{ date: "2027-01-12", exact: true }]);
  });
  it("finds FDA, trial, earnings and vote dates and skips the past", () => {
    const ev = futureEvents([
      item("Acme Announces FDA Acceptance of BLA for Zorvex", "The FDA assigned a Prescription Drug User Fee Act (PDUFA) target action date of March 15, 2027. Topline data from the Phase 3 STAR trial are expected in the second half of 2027."),
      item("Acme to Report Fourth Quarter 2026 Financial Results on February 24, 2027", ""),
      item("Acme Announces Special Meeting", "The special meeting of stockholders will be held on December 18, 2026 to vote on the merger."),
      item("Acme reports Q3", "The company reported third quarter results on November 5, 2026."),
    ], "2026-12-05");
    expect(ev.map((e) => [e.kind, e.date, e.end ?? null])).toEqual([
      ["Shareholder vote", "2026-12-18", null],
      ["Earnings", "2027-02-24", null],
      ["FDA decision", "2027-03-15", null],
      ["Trial data", "2027-07-01", "2027-12-31"],
    ]);
    expect(ev.find((e) => e.kind === "FDA decision")?.title).toBe("FDA decision on Zorvex");
  });
  it("estimates the IPO lock-up", () => {
    expect(lockupEvent("2026-09-01", "2026-12-05")?.date).toBe("2027-02-28");
    expect(lockupEvent("2026-01-01", "2026-12-05")).toBeNull();
  });
});
