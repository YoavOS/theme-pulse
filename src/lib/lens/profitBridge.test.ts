import { describe, expect, it } from "vitest";
import { profitBridge, profitBridgeText } from "./profitBridge";
describe("net profit above operating profit", () => {
  it("PANW's Oct-2026 quarter: a tax benefit explains it", () => {
    const q = { revenue: 3445e6, operating: 96e6, pretax: 25e6, tax: -457e6, net: 482e6 };
    expect(profitBridge(q)).toMatchObject({ other: -71e6, taxBenefit: 457e6, unexplained: null });
    expect(profitBridgeText(q, false, { en: "This quarter", he: "" })).toContain("a tax benefit of $457M");
  });
  it("nothing to explain when net is below operating profit", () => {
    expect(profitBridge({ revenue: 12451e6, operating: 482e6, net: 455e6, pretax: 300e6, tax: -155e6 })).toBeNull();
  });
  it("other income", () => expect(profitBridgeText({ operating: 100, net: 130, pretax: 160, tax: 30 }, false, { en: "Over the year", he: "" })).toMatch(/\$60 of other income/));
});
