import { describe, expect, it, vi } from "vitest";
import { earningsSummaries, historicalEarningsSummary } from "./earningsSummary";
import { parseReleaseQuarter, releaseDateline } from "../../supabase/functions/_shared/earningsRelease";
import { chartQuarters, listedQuarterEstimate } from "./quarterConsensus";
import type { StatementPeriod } from "../../supabase/functions/_shared/financialStatements";

vi.mock("@/integrations/supabase/client", () => ({}));

const row = (date: string, quarter: number, year: number, epsA: number, epsE: number, revA: number, revE: number) =>
  ({ date, hour: "amc", quarter, year, epsActual: epsA, epsEstimate: epsE, revenueActual: revA, revenueEstimate: revE });

describe("earnings summaries for the chart markers", () => {
  it("recognizes a numeric press release date before the wire dateline", () => {
    expect(releaseDateline("<p>Company Announces Quarterly Results</p><p>11/2/2026</p><p>MIAMI — (BUSINESS WIRE) — Results for the third quarter ended September 30.</p>")).toBe("2026-11-02");
  });
  it("reads a release statement's diluted earnings line separated by an em dash", () => {
    const statement = `<p>Consolidated Statements of Operations (in thousands)</p><table>
      <tr><td></td><td>Three Months Ended</td></tr>
      <tr><td></td><td>September 30, 2026</td><td>September 30, 2025</td></tr>
      <tr><td>Revenue</td><td>$75,834</td><td>$60,082</td></tr>
      <tr><td>Net income</td><td>$2,300</td><td>$700</td></tr>
      <tr><td>Net income (loss) per common share &mdash; diluted</td><td>$0.04</td><td>$0.01</td></tr>
      </table>`;
    expect(parseReleaseQuarter(statement,null,"2026-10-28")).toMatchObject({dilutedEPS:0.04,priorDilutedEPS:0.01});
  });
  it("shows results vs expected, growth vs a year before and the reaction", () => {
    const rows = [row("2025-10-28", 3, 2025, 1, 1, 1e9, 1e9), row("2026-10-27", 3, 2026, 1.2, 1, 1.25e9, 1.2e9)];
    const bars = { d: ["2026-10-27", "2026-10-28"], o: [10, 10.5], h: [10, 11.2], l: [10, 10.4], c: [10, 11], v: [1, 1] };
    const s = earningsSummaries(rows, bars, new Date("2026-11-10T12:00:00Z")).get("2026-10-27")!;
    expect(s.title).toBe("Q3 2026 results");
    expect(s.when).toContain("after the close");
    expect(s.lines.map((l) => l.label)).toEqual(["Earnings per share", "Revenue", "Revenue growth", "Stock reaction"]);
    expect(s.lines[0].value).toBe("1.20 vs 1.00 expected (+20.0%)");
    expect(s.lines[2].value).toBe("+25.0% vs a year before");
    expect(s.lines[3]).toEqual({ label: "Stock reaction", value: "opened +5.0%, closed the day +10.0%", tone: "up" });
  });
  it("shows price reaction before enrichment and then adds exact-date historical results", () => {
    const date = "2025-10-28";
    const bars = {d:["2025-10-27",date],o:[40,44],h:[40,52],l:[39,44],c:[40,50],v:[1,1]};
    expect(historicalEarningsSummary(date,"bmo",bars)?.lines.map(x => x.label)).toEqual(["Stock reaction"]);
    const summary = historicalEarningsSummary(date,"bmo",bars,{
      row:{...row(date,3,2025,0.2,0.1,60e6,58e6),hour:null},
      verified:{end:"2025-09-30",reportDate:date,url:"https://www.sec.gov/release",revenue:60e6,priorRevenue:50e6,dilutedEPS:0.2},
      highlights:["The company raised full-year sales guidance."],
    });
    expect(summary?.lines.find(x => x.label === "Reported revenue growth")?.value).toBe("+20.0% vs a year before");
    expect(summary?.lines.find(x => x.label === "Stock reaction")?.value).toBe("opened +10.0%, closed the day +25.0%");
    expect(summary?.highlights).toHaveLength(1);
  });
  it("shows dated snapshots separately from reported numbers and ignores estimates captured on report day", () => {
    const date = "2025-10-28", end = "2025-09-30";
    const bars = {d:[],o:[],h:[],l:[],c:[],v:[]};
    const summary = historicalEarningsSummary(date,"bmo",bars,{
      row:{...row(date,3,2025,0.2,0.1,60e6,58e6),revenueEstimate:null},verified:null,highlights:[],
      forecasts:[{source:"Equibles",end,observedOn:date,values:{revenue:123}},{source:"Equibles",end,observedOn:"2025-10-27",values:{revenue:58e6}}],
    });
    expect(summary?.lines.find(x => x.label === "Revenue")?.value).toBe("$60.0M");
    expect(summary?.lines.find(x => x.label === "Analyst revenue estimate")?.value).toBe("$58.0M · Equibles");
  });

  it("shows a next-quarter estimate more than two weeks before the report", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-06T15:00:00Z"));
      const periods = [{id:"q3",kind:"quarter",end:"2026-09-30",filed:"2026-10-25"}] as StatementPeriod[];
      const upcoming = {date:"2027-02-15",periodEnd:"2026-12-31",consensus:{source:"test",eps:{actual:null,estimate:0.2},revenue:{actual:null,estimate:null}}};
      const forecast = {date:"forecast",fiscalOnly:true,forecast:{source:"Equibles" as const,end:"2026-12-31",observedOn:"2026-12-04",values:{revenue:9e6}}};
      const quarter = chartQuarters(periods,[upcoming,forecast]).at(-1)!;
      expect(quarter.report?.date).toBe(upcoming.date);
      expect(listedQuarterEstimate("revenue",quarter)?.estimate).toBe(9e6);
      expect(chartQuarters(periods,[forecast]).at(-1)?.end).toBe("2026-12-31");
    } finally { vi.useRealTimers(); }
  });
});
