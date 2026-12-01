import { describe, expect, it } from "vitest";
import type { LensPayload } from "@/lib/lens/types";
import NVDA from "./__fixtures__/lens-NVDA.json";
import JPM from "./__fixtures__/lens-JPM.json";
import PROVEN from "./__fixtures__/proven-NVDA.json"; // real track-record row (Nov 28 backup)
import { glass } from "./glass";
import { factChart, type YearPoint } from "./glassSeries";

const nvda = NVDA as unknown as LensPayload;
const years = (PROVEN as { series: YearPoint[] }).series, hurdle = (PROVEN as { hurdle: number }).hurdle;

describe("charts behind each glass fact", () => {
  it("every NVDA fact gets a chart from its own history", () => {
    for (const f of glass(nvda).facts) expect(factChart(nvda, f.key, years, hurdle), f.key).not.toBeNull();
  });
  it("growth: quarterly revenue with year-over-year growth from the 5th quarter on", () => {
    const c = factChart(nvda, "growth", null, null)!;
    if (c.kind !== "bars") throw new Error("kind");
    expect(c.points.length).toBe(8);
    expect(c.points.every((x) => x.line != null)).toBe(true);
    expect(c.points.at(-1)!.line!).toBeGreaterThan(0);
  });
  it("returns: ten years of ROIC against the cost of capital", () => {
    const c = factChart(nvda, "returns", years, hurdle)!;
    if (c.kind !== "line") throw new Error("kind");
    expect(c.points.length).toBeGreaterThanOrEqual(8);
    expect(c.ref!.value).toBeCloseTo(10.55, 1);
    expect(c.points[0].label).toBe("Jan 17");
  });
  it("returns needs the yearly track record; reinvestment falls back to quarterly spending", () => {
    expect(factChart(nvda, "returns", null, null)).toBeNull();
    expect(factChart(nvda, "reinvest", null, null)!.kind).toBe("line");
  });
  it("banks: price compares price-to-book with what returns justify", () => {
    const c = factChart({ ...(JPM as unknown as LensPayload), market: { price: 290, marketCap: 800e9, asOf: null } }, "price", null, null);
    if (c) expect(c.kind).toBe("compare");
  });
});
