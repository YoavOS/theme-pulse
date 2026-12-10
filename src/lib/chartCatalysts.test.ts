import { describe, expect, it } from "vitest";
import { catalystAnchors, catalystLabel, catalystPriceTarget, catalystRank, chartCatalysts, groupCatalystPositions, isChartCatalyst } from "./chartCatalysts";
import type { EarnRow } from "@/lib/portfolio/engine";
import { newsCatalyst } from "../../supabase/functions/_shared/chartNewsSignals";

const article = (headline: string, date: string, slug: string) => ({ headline, summary:null, source:"Feed", url:`https://example.com/${slug}`, time:Date.parse(`${date}T15:00:00Z`) / 1000 });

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

describe("catalyst scan results on the chart", () => {
  const earn = [{ date: "2025-08-05", hour: "amc", quarter: 2, year: 2025, epsActual: 1, epsEstimate: 0.9, revenueActual: 1e9, revenueEstimate: 9e8 }] as EarnRow[];
  const release = { date: "2025-08-05", category: "earnings_and_performance", detail: null, text: "Company reports second quarter 2025 results", url: "https://www.sec.gov/x.htm", form: "8-K" as const };
  it("joins a report's figures and its SEC release into one note, even when the release came twice", () => {
    const events = chartCatalysts([], [release, { ...release }], earn).filter(isChartCatalyst);
    expect(events).toHaveLength(1);
    expect(events[0].title).toContain("EPS 1.00 vs 0.90 est.");
    expect(events[0].url).toBe(release.url);
  });
  it("reads foreign issuers' 6-K results releases", () => {
    const sixK = ["Third Quarter 2026 Results", "Press release: Q3 2026 financial results", "Report on unaudited results for the first half 2026"]
      .map((text, i) => ({ date: `2026-0${i + 1}-12`, category: "issuer_filing", detail: null, text, url: `https://www.sec.gov/${i}.htm`, form: "6-K" as const }));
    expect(chartCatalysts([], sixK, []).filter(isChartCatalyst).map((e) => e.kind)).toEqual(["Earnings", "Earnings", "Earnings"]);
  });
  it("doesn't take meeting or trial results for earnings", () => {
    const other = [{ date: "2026-05-01", category: "issuer_filing", detail: null, text: "Results of annual general meeting voting", url: null, form: "6-K" as const }];
    expect(chartCatalysts([], other, []).filter(isChartCatalyst)).toEqual([]);
  });

  it("keeps a single earnings note with the filing, reported figures and each source", () => {
    const date = release.date;
    const notes = chartCatalysts([
      article("Acme Reports Second Quarter Results",date,"wire"),
      article("Acme Posts Q2 2025 Earnings",date,"publisher"),
      article("Acme Reports Second Quarter 2025 Financial Results - Feed", "2025-08-08", "repost"),
    ],[release,{...release,category:"material_agreements",text:"Acme signed a new contract"}],earn);
    expect(notes).toHaveLength(1);
    expect(notes[0].related?.map(x => x.kind)).toEqual(["Contract / partnership","Earnings","Earnings","Earnings"]);
  });

  it("ignores a name prefix and retains independent contracts in the same week", () => {
    const notes = chartCatalysts([
      article("Cartersville announces new aerospace supply contract", "2026-11-10", "wrong"),
      article("Carter signs aerospace supply contract with Acme", "2026-11-10", "acme"),
      article("Carter wins aerospace supply contract with Uniroyal", "2026-11-13", "uniroyal"),
    ],[],[],{symbol:"CARE",company:"Carter Bankshares, Inc."});
    expect(notes.map(x => x.url)).toEqual(["https://example.com/acme","https://example.com/uniroyal"]);
  });

  it("keeps a cash-only Item 2.02 as context on a single filing note without an earnings event", () => {
    const date = "2026-07-27";
    const base = "https://www.sec.gov/Archives/edgar/data/1390478/";
    const url = base + "0001104659-26-087110.txt";
    const notes = chartCatalysts([],[
      {date,url,category:"legal_proceedings",detail:null,text:"An arbitrator dismissed the company's claims"},
      {date,url,category:"earnings_and_performance",detail:null,text:"The company estimates its cash and cash equivalents were $138.3 million."},
      {date,url:base + "000110465926087110/current.htm",category:"earnings_and_performance",detail:null,text:null},
    ],[]);
    expect(notes.map(x => x.kind)).toEqual(["Legal"]);
    expect(notes[0].related?.some(x => x.kind === "Cash update")).toBe(true);
  });

  it("consolidates analyst reposts and distinguishes the rating target from other stocks mentioned", () => {
    const notes = chartCatalysts([
      article("Goldman Sachs upgrades Palantir stock to Buy from Neutral", "2026-10-08", "one"),
      article("Goldman Sachs upgrades Palantir to Buy on sovereign AI demand", "2026-10-09", "two"),
      article("Another Bank downgrades Palantir to Hold", "2026-10-09", "three"),
      article("Salesforce advances after a double upgrade to Buy, Palantir holds steady", "2026-10-09", "unrelated"),
      article("Bank of America Upgrades Salesforce to Buy; Palantir Holds Steady", "2026-10-09", "unrelated-target"),
    ],[],[],{symbol:"PLTR",company:"Palantir Technologies"});
    expect(notes.map(catalystLabel)).toEqual(["Analyst upgrade","Analyst downgrade"]);
    expect(notes[0].date).toBe("2026-10-08");
    expect(notes[0].related?.[0].url).toBe("https://example.com/two");
    const coverage = {...notes[0],title:"A broker initiates coverage on Palantir"};
    expect(catalystRank(notes[1])).toBeGreaterThan(catalystRank(coverage));
  });

  it("matches shorter issuer names and excludes news for an identically named foreign ticker", () => {
    const notes = chartCatalysts([
      article("Senseonics and Beta Bionics Launch Eversense® 365 and iLet® Bionic Pancreas Integration", "2026-11-16", "launch"),
      article("BBNX & SENS Launch Eversense 365 Integration With iLet Bionic Pancreas", "2026-11-17", "launch-followup"),
      article("Senseonics, Beta Bionics Launch Eversense 365 and iLet Bionic Pancreas Integration - MD+DI", "2026-11-18", "launch-reprint"),
      article("Sensirion (SWX:SENS) Unveils New Sensor Platform", "2026-12-08", "foreign"),
      article("Stifel Upgrades SENS to Buy", "2026-11-10", "domestic"),
    ],[],[],{symbol:"SENS",company:"Senseonics Holdings Inc."});
    expect(notes.map(note => [note.date,note.kind])).toEqual([
      ["2026-11-10","Analyst"],["2026-11-16","Product"],
    ]);
  });

  it("keeps current earnings headlines while rejecting recirculated quarterly results", () => {
    const reports = [{date:"2026-08-10",hour:"amc",quarter:2,year:2026,epsActual:-0.4,epsEstimate:null,revenueActual:14.5e6,revenueEstimate:null}];
    const notes = chartCatalysts([
      article("Senseonics Q2 results: $14.5M revenue, raised guidance - scanx.trade", "2026-12-08", "repost"),
      article("Senseonics Reports Second Quarter 2026 Financial Results", "2026-08-10", "release"),
      article("Senseonics Reports Fourth Quarter 2026 Financial Results", "2027-03-01", "new-report"),
    ],[],reports,{symbol:"SENS",company:"Senseonics Holdings Inc."});
    expect(notes.map(note => note.date)).toEqual(["2026-08-10","2027-03-01"]);
  });

  it("plots coverage initiations and price target changes while leaving price recaps out", () => {
    const notes = chartCatalysts([
      article("Canaccord Genuity Initiates Parabilis Medicines at Buy With $39 Price Target - MarketScreener", "2026-11-09", "coverage"),
      article("H.C. Wainwright Raises Parabilis Medicines Price Target to $45 From $40", "2026-12-04", "target"),
      article("BofA Cuts Salesforce Price Target to $200 as Parabilis Medicines Rallies", "2026-12-04", "wrong-stock"),
      article("Parabilis Medicines Reaches Analyst Target Price - Nasdaq", "2026-12-08", "recap"),
    ],[],[],{symbol:"PBLS",company:"Parabilis Medicines"});
    expect(notes.map(catalystLabel)).toEqual(["Analyst coverage","Analyst price target"]);
  });
});

describe("headline categories found missing in the live audit", () => {
  it.each([
    ["Senseonics and Beta Bionics Launch Eversense® 365 and iLet® Bionic Pancreas Integration", "Product"],
    ["Senseonics Holdings Begins First Human Study of Transmitter-Free Freedom CGM", "Clinical / regulatory"],
    ["Example and Partner Launch Their Joint Payments Integration", "Product"],
    ["Stifel Upgrades Staar Surgical to Buy, Raises Price Target to $31", "Analyst"],
    ["Raymond James Downgrades Carter Bankshares to Market Perform", "Analyst"],
    ["Wells Fargo Initiates Coverage On Denali Therapeutics with Overweight Rating", "Analyst"],
    ["Parabilis Medicines Presents Updated Clinical Data at ESMO Congress", "Clinical / regulatory"],
    ["Biotech Reports Late-Breaking Results at ASH", "Clinical / regulatory"],
    ["Grindr pays £26m to settle UK lawsuit over allegedly sharing users' HIV status", "Legal"],
    ["Acme Inc. set to join S&P 500", "Index"],
    ["Hindenburg Research discloses short position in Acme, alleges accounting issues", "Short report"],
    ["Acme shares plunge after short-seller report from Muddy Waters", "Short report"],
    ["BKV Corporation Prices Upsized $500 Million Convertible Senior Notes Offering", "Financing"],
    ["Denali Therapeutics Reports Second Quarter 2026 Financial Results and Business Highlights", "Earnings"],
    ["Example Reports Third Quarter Financial Results and Announces Conference Call", "Earnings"],
  ])("%s → %s", (title, kind) => {
    expect(newsCatalyst(title)?.label).toBe(kind);
  });
  it.each([
    "Denali Therapeutics to Report Second Quarter 2026 Financial Results on August 6, 2026",
    "Rosen Law Firm Encourages Acme Investors to Secure Counsel Before Important Deadline in Securities Class Action",
    "Update: Market Chatter: Nu in Talks to Acquire Monzo",
    "Proto Labs: Improved Margins, But Durability Of Growth Is A Concern (Upgrade)",
    "Palantir's Earnings Gamble: Nine Straight Beats Set High Bar for Q3 Results",
    "Palantir Reports Earnings Soon; This Options Trade Capitalizes On The High Volatility",
    "Palantir and AMD Just Reported Earnings. History Says This Will Happen to Both Stocks Next",
    "Nu Holdings Announces Results of Annual General Meeting Held on August 06, 2026",
    "Example downgrades its legacy software platform",
    "Example says it has no plans to pursue a lawsuit",
    "Example forecasts that it could raise guidance next year",
  ])("not a catalyst: %s", (title) => {
    expect(newsCatalyst(title)).toBeNull();
  });
});


it("keeps both reports accessible when zoom puts adjacent catalyst candles under one marker", () => {
  const events = chartCatalysts([
    article("Acme Reports Third Quarter 2026 Financial Results", "2026-11-05", "result"),
    article("Acme receives FDA approval for a new drug", "2026-11-06", "fda"),
  ],[],[],{symbol:"ACME",company:"Acme"});
  expect(events).toHaveLength(2);
  const anchors = events.map((event,index) => ({index,x:20 + index * 3,events:[event]}));
  const groups = groupCatalystPositions(anchors,13);
  expect(groups).toEqual([{x:20,indices:[0,1],events}]);
});

describe("analyst price targets in chart events", () => {
  const event = (title: string, detail?: string) => ({ kind:"Analyst", date:"2026-11-09", title, detail, color:"#fff", source:"News", priority:3 });

  it("reads the full PBLS initiation headline", () => {
    expect(catalystPriceTarget(event("Canaccord Genuity Initiates Coverage On Parabilis Medicines with Buy Rating, Announces Price Target of $39"))?.current).toBe("$39");
  });

  it("distinguishes new and prior targets in both reported orders", () => {
    expect(catalystPriceTarget(event("Raises price target to $42.50 from $39"))).toEqual({current:"$42.50",previous:"$39"});
    expect(catalystPriceTarget(event("Raises price target from C$39 to C$45"))).toEqual({current:"C$45",previous:"C$39"});
  });

  it("can use a target quoted in the article summary and skips percentages", () => {
    expect(catalystPriceTarget(event("Broker initiates coverage","Sets a €42 price target."))?.current).toBe("€42");
    expect(catalystPriceTarget(event("Broker upgrades the stock","Price target 15% higher."))).toBeNull();
    expect(catalystPriceTarget(event("Broker sets 2026 price target", "Coverage began today."))).toBeNull();
  });
});
