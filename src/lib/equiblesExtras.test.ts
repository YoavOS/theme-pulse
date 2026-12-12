import { describe, expect, it } from "vitest";
import { dealsFor, dealTerms } from "../../supabase/functions/_shared/equiblesText";
import { companyExtrasText, relevantTurns } from "../../supabase/functions/_shared/equiblesText";
import { multipleContext } from "@/components/lens/EquiblesValuation";

describe("deals", () => {
  const market = { data: [
    { acquirer: { name: "Big Co", ticker: "BIG" }, target: { name: "Small Inc", ticker: "SML" }, cashPerShare: 42.5, totalValue: 3.2e9, totalValueCurrency: "USD", expectedClosingBy: "2027-06-30" },
    { acquirer: { name: "Private Fund", ticker: null }, target: { name: "Other", ticker: "OTH" } },
  ] };
  it("finds the stock as target or buyer", () => {
    expect(dealsFor(market, "SML").map((d) => d.role)).toEqual(["target"]);
    expect(dealsFor(market, "BIG").map((d) => d.role)).toEqual(["acquirer"]);
    expect(dealsFor(market, "XYZ")).toEqual([]);
  });
  it("describes the terms", () => {
    expect(dealTerms(market.data[0])).toBe("$42.5 cash per share, deal value $3.2B");
  });
});

describe("multipleContext", () => {
  it("compares the latest multiple with its 5-year median", () => {
    const points = Array.from({ length: 24 }, (_, i) => ({ label: "", asOf: `20${20 + Math.floor(i / 4)}-0${(i % 4) * 3 + 1}-01`, priceToSales: i < 23 ? 4 : 8 }));
    const c = multipleContext(points, "priceToSales")!;
    expect(c.median).toBe(4);
    expect(c.last.v).toBe(8);
    expect(c.rank).toBe(0.95);
  });
});

describe("companyExtrasText", () => {
  it("lists quarterly KPIs, questions and press releases", () => {
    const text = companyExtrasText(
      { data: [{ name: "Cash from operations", yoYPercent: 12.5, points: [{ periodLabel: "Q2 2026", valueFormatted: "$7B", value: 7 }, { periodLabel: "Q3 2026", valueFormatted: "$5.1B", value: 5.1 }] }] },
      { data: [{ firm: { name: "UBS" }, question: "What about   PC demand?" }] },
      { data: [{ publishedAt: "2026-11-12T20:30:00Z", title: "Intel and RadixArk collaborate" }] });
    expect(text).toContain("- Cash from operations: Q2 2026 $7B; Q3 2026 $5.1B; +12.5% y/y");
    expect(text).toContain("- UBS: What about PC demand?");
    expect(text).toContain("- 2026-11-12 Intel and RadixArk collaborate");
  });
});

describe("relevantTurns", () => {
  it("picks management's passages about the asked topic", () => {
    const transcript = { data: [
      { speakerName: "Operator", speakerRole: "Operator", text: "Welcome to the call. Today we will discuss results and the outlook for the business going forward." },
      { speakerName: "Jane", speakerRole: "CFO", text: "For the fourth quarter we expect operating expenses to rise as we invest in R&D, so operating margin will be lower than in the third quarter." },
      { speakerName: "Sam", speakerRole: "CEO", text: "Our customers in Asia continue to adopt the new inspection platform and we are proud of the team and the culture we built." },
    ] };
    const text = relevantTurns(transcript, "why is the operating profit estimate expected to shrink?");
    expect(text).toContain("Jane (CFO)");
    expect(text.indexOf("Jane")).toBeGreaterThanOrEqual(0);
    expect(text).not.toContain("Operator");
  });
});
