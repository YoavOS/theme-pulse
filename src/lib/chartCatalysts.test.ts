import { describe, expect, it } from "vitest";
import { catalystAnchors, chartCatalysts, isChartCatalyst } from "./chartCatalysts";

describe("candle catalyst notes", () => {
  it("uses the Eastern announcement date and marks releases after an early close", () => {
    const events = chartCatalysts(
      [{ headline:"Acme awarded a new contract", summary:null, source:"Acme", url:"https://example.com/release",
        time:Date.parse("2026-11-27T18:15:00Z") / 1000 }],[],[],
    );
    expect(events[0]).toMatchObject({ date:"2026-11-27", kind:"Contract / partnership", timing:"After the close" });
    expect(catalystAnchors(events,["2026-11-27","2026-11-30"],["2026-11-27","2026-11-30"])[0]?.index).toBe(0);
  });

  it("maps a weekend release to the next candle and groups a week's reports", () => {
    const events = chartCatalysts([],[
      { date:"2026-11-28", category:"material_agreements", detail:"contract_award", text:"Acme won a supply contract", url:null },
      { date:"2026-12-02", category:"guidance_and_outlook", detail:null, text:"Acme increased its forecast", url:null },
      { date:"2026-12-03", category:"executive_leadership", detail:null, text:"Acme appointed a new CFO", url:null },
    ],[]);
    const daily = ["2026-11-27","2026-11-30","2026-12-02","2026-12-04"];
    const notes = catalystAnchors(events,daily,["2026-11-27","2026-11-30"]);
    expect(notes).toHaveLength(1);
    expect(notes[0].index).toBe(1);
    expect(notes[0].events.map(e => e.kind)).toEqual(["Contract / partnership","Guidance"]);
  });

  it("drops stock recaps and rumored transactions but keeps disclosed business and clinical events", () => {
    const rumor = "SLS Stock Snaps 3-Quarter Winning Streak — Retail Traders Speculate On Buyout, Eye Lease Through 2027";
    const stories = [
      rumor,
      "SLS Stock Tracks Best Month Since June After Leukemia Vaccine Win",
      "Sellas acquisition chatter returns ahead of clinical trial",
      "SELLAS Discusses Positive Phase III REGAL Trial Results — Prepared Remarks Transcript",
      "Acme considers a potential acquisition of Example",
      "Acme announces the acquisition of Example",
      "SELLAS announces positive topline results from pivotal Phase 3 REGAL trial",
      "Acme raises its annual outlook",
    ].map(headline => ({ headline, summary:null, source:"Feed", url:"https://example.com", time:Date.parse("2026-11-17T15:00:00Z") / 1000 }));
    const events = chartCatalysts(stories,[],[]);
    expect(events.map(event => event.kind)).toEqual(["Deal","Clinical / regulatory","Guidance"]);
    expect(isChartCatalyst({ ...events[0],title:rumor })).toBe(false);
  });

  it("preserves distinct same-day announcements and attaches earnings figures to the filing", () => {
    const events = chartCatalysts([],[
      { date:"2026-12-03", category:"material_agreements", detail:null, text:"Supply agreement A", url:null },
      { date:"2026-12-03", category:"material_agreements", detail:null, text:"Supply agreement B", url:null },
      { date:"2026-12-03", category:"earnings_and_performance", detail:null, text:"Reported quarterly results", url:"https://www.sec.gov/filing" },
      { date:"2026-12-03", category:"issuer_filing", form:"6-K", detail:null, text:null, url:"https://www.sec.gov/foreign" },
    ],[{ date:"2026-12-03",hour:"amc",quarter:3,year:2026,epsActual:2,epsEstimate:1.9,revenueActual:null,revenueEstimate:null }]);
    expect(events.filter(e => e.kind === "Contract / partnership")).toHaveLength(2);
    expect(events.filter(e => e.kind === "Earnings")).toEqual([expect.objectContaining({
      title:"EPS 2.00 vs 1.90 est.", url:"https://www.sec.gov/filing", timing:"After the close",
    })]);
    expect(events.find(e => e.kind === "Issuer filing")?.source).toBe("SEC 6-K filing");
  });
});
