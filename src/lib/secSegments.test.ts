import { describe, expect, it } from "vitest";
import { memberLabel, parseSegmentFacts, pickFilings, quarterlySources, tidyLabel } from "../../supabase/functions/_shared/secSegments";

const ctx = (id: string, start: string, end: string, dims: [string, string][]) =>
  `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">1</xbrli:identifier>` +
  (dims.length ? `<xbrli:segment>${dims.map(([d, m]) => `<xbrldi:explicitMember dimension="${d}">${m}</xbrldi:explicitMember>`).join("")}</xbrli:segment>` : "") +
  `</xbrli:entity><xbrli:period><xbrli:startDate>${start}</xbrli:startDate><xbrli:endDate>${end}</xbrli:endDate></xbrli:period></xbrli:context>`;
const fact = (c: string, v: string, extra = "") => `<ix:nonFraction name="us-gaap:Revenues" contextRef="${c}" unitRef="usd" decimals="-6" scale="6" format="ixt:num-dot-decimal"${extra}>${v}</ix:nonFraction>`;
const SEG = "us-gaap:StatementBusinessSegmentsAxis";

describe("parseSegmentFacts", () => {
  it("reads single-axis revenue facts with scale, and skips multi-axis and undimensioned ones", () => {
    const html = ctx("a", "2026-06-28", "2026-09-26", [[SEG, "x:ClientMember"]])
      + ctx("b", "2026-06-28", "2026-09-26", [[SEG, "x:ClientMember"], ["srt:ProductOrServiceAxis", "x:DesktopMember"]])
      + ctx("c", "2026-06-28", "2026-09-26", [])
      + ctx("d", "2026-06-28", "2026-09-26", [[SEG, "x:DataMember"], ["srt:ConsolidationItemsAxis", "us-gaap:OperatingSegmentsMember"]])
      + fact("a", "8,412") + fact("b", "4,000") + fact("c", "16,513") + `<span>${fact("d", "7,3<b>00</b>")}</span>`;
    const facts = parseSegmentFacts(html);
    expect(facts).toEqual([
      { axis: "segment", member: "x:ClientMember", concept: "us-gaap:Revenues", start: "2026-06-28", end: "2026-09-26", value: 8412e6 },
      { axis: "segment", member: "x:DataMember", concept: "us-gaap:Revenues", start: "2026-06-28", end: "2026-09-26", value: 7300e6 },
    ]);
  });
});

describe("quarterlySources", () => {
  it("derives Q4 from year minus nine months and drops subtotal members", () => {
    const f = (member: string, start: string, end: string, value: number) => ({ axis: "segment" as const, member, concept: "us-gaap:Revenues", start, end, value });
    const facts = [
      f("x:AMember", "2025-01-01", "2025-09-30", 90), f("x:AMember", "2025-01-01", "2025-12-31", 130), f("x:AMember", "2026-07-01", "2026-09-30", 35),
      f("x:BMember", "2025-01-01", "2025-09-30", 60), f("x:BMember", "2025-01-01", "2025-12-31", 80), f("x:BMember", "2026-07-01", "2026-09-30", 25),
      f("x:ProductsMember", "2026-07-01", "2026-09-30", 60),
    ];
    const r = quarterlySources(facts);
    expect(r.quarters).toEqual(["2025-12-31", "2026-09-30"]);
    expect(r.axes.segment?.map((s) => [s.label, s.values])).toEqual([["A", [40, 35]], ["B", [20, 25]]]);
  });
  it("labels members readably", () => {
    expect(memberLabel("intc:ClientComputingGroupMember")).toBe("Client Computing Group");
    expect(memberLabel("country:US")).toBe("United States");
    expect(memberLabel("aapl:IPhoneMember")).toBe("iPhone");
    expect(memberLabel("aapl:AmericasSegmentMember")).toBe("Americas");
  });
  it("picks the 10-Qs since the last 10-K, the 10-K and the 10-Q before it", () => {
    const forms = ["8-K", "10-Q", "10-Q", "10-K", "10-Q", "10-Q"];
    expect(pickFilings({ form: forms, filingDate: forms.map(() => ""), accessionNumber: forms.map(() => ""), primaryDocument: forms.map(() => "") })).toEqual([1, 2, 3, 4]);
    const k = ["10-K", "10-Q", "10-Q", "10-Q", "10-Q"];
    expect(pickFilings({ form: k, filingDate: k.map(() => ""), accessionNumber: k.map(() => ""), primaryDocument: k.map(() => "") })).toEqual([0, 1, 2, 3]);
  });
});

describe("renamed segments and eliminations", () => {
  it("merges an old segment name into the new one and keeps the eliminations line", () => {
    const f = (member: string, start: string, end: string, value: number) => ({ axis: "segment" as const, member, concept: "us-gaap:Revenues", start, end, value });
    const facts = [
      f("x:OldClientMember", "2025-10-01", "2025-12-31", 82), f("x:OldClientMember", "2026-01-01", "2026-03-31", 80),
      f("x:NewClientMember", "2026-04-01", "2026-06-30", 88), f("x:NewClientMember", "2026-07-01", "2026-09-30", 81),
      f("x:DataMember", "2025-10-01", "2025-12-31", 47), f("x:DataMember", "2026-01-01", "2026-03-31", 50), f("x:DataMember", "2026-04-01", "2026-06-30", 62), f("x:DataMember", "2026-07-01", "2026-09-30", 73),
      f("us-gaap:IntersegmentEliminationMember", "2026-07-01", "2026-09-30", -40),
    ];
    const r = quarterlySources(facts);
    expect(r.axes.segment?.map((s) => [s.label, s.values])).toEqual([
      ["New Client", [82, 80, 88, 81]], ["Data", [47, 50, 62, 73]], ["Sales between the company's own units (removed)", [null, null, null, -40]],
    ]);
  });
  it("parses an eliminations-only context", () => {
    const html = ctx("e", "2026-06-28", "2026-09-26", [["srt:ConsolidationItemsAxis", "us-gaap:IntersegmentEliminationMember"]]) + fact("e", "6,200", ' sign="-"');
    expect(parseSegmentFacts(html)[0]).toMatchObject({ axis: "segment", member: "us-gaap:IntersegmentEliminationMember", value: -6200e6 });
  });
});

describe("tidyLabel", () => {
  it("cleans provider labels", () => {
    expect(tidyLabel("IPhone")).toBe("iPhone");
    expect(tidyLabel("Americas Segment")).toBe("Americas");
    expect(tidyLabel("Intel Foundry")).toBe("Intel Foundry");
  });
});
