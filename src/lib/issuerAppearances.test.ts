import { describe, expect, it } from "vitest";
import { eventReleaseExhibit, extractIssuerAppearances, mergeAppearances, releaseWebcastLink } from "../../supabase/functions/_shared/issuerAppearances";

const source = {source:"SEC-filed issuer release",url:"https://www.sec.gov/example"};
const text = "The CEO will deliver a company presentation at the Jefferies Global Healthcare Conference in London, UK, on Monday, November 16, 2026, at 12:30 p.m. GMT / 7:30 a.m. EST, and participate in a fireside chat at the Evercore ISI 9 th Annual Healthcare Conference on Monday, November 30, 2026, at 3:50 p.m. EST; webcasts will be available.";

describe("issuer webcast and presentation dates", () => {
  it("separates dated appearances in an issuer's release", () => {
    const events = extractIssuerAppearances(text,source,"2026-11-12");
    expect(events.map(event => [event.date,event.title])).toEqual([
      ["2026-11-16","Jefferies Global Healthcare Conference"],
      ["2026-11-30","Evercore ISI 9th Annual Healthcare Conference"],
    ]);
    expect(events[1].quote).toContain("3:50 p.m. EST");
    expect(events[1].recorded).toBeUndefined();
  });

  it("supports labelled agenda dates and sessions timed before the date", () => {
    const scheduled = "•9th Annual Evercore Healthcare Conference Format: Fireside Chat Date: November 30, 2026 Time: 3:25 p.m. ET •Stifel 2026 Healthcare Conference: Management will participate in a fireside chat at 10:40 a.m. ET on December 1.";
    const events = extractIssuerAppearances(scheduled,source,"2026-11-12");
    expect(events.map(event => [event.date,event.title])).toEqual([
      ["2026-11-30","9th Annual Evercore Healthcare Conference"], ["2026-12-01","Stifel 2026 Healthcare Conference"],
    ]);
    expect(events[0].quote).toContain("3:25 p.m. ET");
  });

  it("recognizes a 6-K news exhibit and keeps an unambiguous webcast link", () => {
    expect(eventReleaseExhibit('<a href="ex99-1.htm">News Announcement, dated November 30, 2026</a>')).toBe("ex99-1.htm");
    expect(eventReleaseExhibit('<a href="unrelated.htm">News Announcement</a>')).toBeNull();
    const webcast = '<a href="https://events.example.com/one">Piper Live Fireside Chat</a>';
    expect(releaseWebcastLink(webcast)).toBe("https://events.example.com/one");
    expect(releaseWebcastLink(webcast + '<a href="https://events.example.com/two">Other webcast</a>')).toBeUndefined();
  });

  it("uses the announced conference name while taking the date from the company's own session", () => {
    const release = "OKYO Pharma to Participate in the Piper Sandler 38th Annual Healthcare Conference. The conference runs December 1-3, 2026. The CEO will participate in a fireside chat from 1:30-1:55 p.m. ET on Thursday, December 3, 2026.";
    expect(extractIssuerAppearances(release,source,"2026-11-30")).toMatchObject([
      {date:"2026-12-03",title:"Piper Sandler 38th Annual Healthcare Conference"},
    ]);
  });

  it("avoids conference ranges, vague recaps and quarter-end dates", () => {
    expect(extractIssuerAppearances("An investor presentation at the Medical Conference on November 30 – December 2, 2026 described results for the quarter ended September 30, 2026.",source,"2026-10-16")).toEqual([]);
  });

  it("prefers the official recording over the SEC schedule for the same event", () => {
    const [first,event] = extractIssuerAppearances(text,source,"2026-11-12");
    const recorded = {...event,recorded:true,source:"Issuer event archive",url:"https://investors.example.com/event"};
    expect(mergeAppearances([recorded],[event,first])).toEqual([first,recorded]);
  });
});
