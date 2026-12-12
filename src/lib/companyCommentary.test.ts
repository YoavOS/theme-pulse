import { describe, expect, it } from "vitest";
import { releaseCommentary } from "../../supabase/functions/_shared/companyCommentary";
import { resultsFacts } from "@/components/lens/ResultsChat";

describe("releaseCommentary", () => {
  it("keeps outlook and driver passages and drops boilerplate and big tables", () => {
    const html = `<p>Acme Corp Reports Third-Quarter 2026 Financial Results</p>
      <p>Third-quarter revenue was $16.5 billion, up 21% year over year, driven by strong data center demand and higher pricing.</p>
      <p>"We delivered a solid quarter while navigating supply constraints," said Jane Doe, CEO of Acme.</p>
      <table><tr><td>Revenue</td><td>16,513</td></tr>${"<tr><td>Line item number</td><td>1,000</td></tr>".repeat(80)}</table>
      <p>Business Outlook</p>
      <p>For the fourth quarter, the company expects revenue of $15.3 billion to $16.3 billion, reflecting seasonal declines in client computing.</p>
      <p>Forward-Looking Statements: actual results may differ materially from those in this release for many reasons listed here.</p>`;
    const text = releaseCommentary(html);
    expect(text).toContain("expects revenue of $15.3 billion");
    expect(text).toContain("driven by strong data center demand");
    expect(text).toContain("said Jane Doe");
    expect(text).not.toContain("Forward-Looking");
    expect(text).not.toContain("Line item number");
  });
});

describe("resultsFacts next quarter", () => {
  it("compares the next quarter estimate with the last quarter and the same quarter a year earlier", () => {
    const ends = ["2025-09-27", "2025-12-27", "2026-03-28", "2026-06-27", "2026-09-26"];
    const revs = [13.65e9, 13.674e9, 13.577e9, 16.128e9, 16.513e9];
    const periods = ends.map((end, i) => ({ id: "q" + i, end, kind: "quarter", revenue: revs[i] })) as never;
    const reports = [{ date: "2027-01-20", consensus: { source: "Finnhub consensus", eps: { estimate: 0.2541, actual: null }, revenue: { estimate: 15847129407, actual: null } } }] as never;
    const facts = resultsFacts(periods, reports);
    expect(facts).toContain("Latest REPORTED quarter: 2026-09-26");
    expect(facts).toMatch(/NEXT QUARTER .*−4\.0% \(DOWN\) vs the last reported quarter .*\+15\.9% \(UP\) vs the same quarter a year earlier \(2025-12-27/);
  });
});

describe("resultsFacts metric lines", () => {
  it("gives each metric its own line with the right growth, and says operating profit has no forecast", () => {
    const ends = ["2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
    const op = [27.8e6, 31.7e6, 27.7e6, 23.9e6, 27.2e6, 39.8e6], net = [25e6, 26e6, 24e6, 22e6, 23.3e6, 42.8e6];
    const periods = ends.map((end, i) => ({ id: "q" + i, end, kind: "quarter", revenue: 100e6 + i, operating: op[i], net: net[i] })) as never;
    const facts = resultsFacts(periods, []);
    expect(facts).toContain("Operating profit (quarters oldest → newest): 2025-06 $27.8M");
    expect(facts).toMatch(/Operating profit .*Latest 2026-09-30: \+46\.3% \(UP\) vs previous quarter, \+25\.6% \(UP\) vs a year earlier\. Next quarter: no analyst estimate exists/);
    expect(facts).toMatch(/Net profit .*\+83\.7% \(UP\) vs previous quarter/);
  });
});
