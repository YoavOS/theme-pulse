import { describe, expect, it } from "vitest";
import { highlight, newsTone } from "./newsTone";

describe("news tone", () => {
  const cases: [string, string][] = [
    ["NVIDIA beats estimates and raises full-year guidance as data center sales hit a record", "Bullish"],
    ["Wolverine World Wide upgraded to Buy at Jefferies, price target raised to $28", "Bullish"],
    ["Acme to be acquired by Globex for $45 per share in cash", "Bullish"],
    ["Rocket Lab wins $515M contract from the Space Development Agency", "Slightly bullish"],
    ["Shares climb after company announces new product launch", "Slightly bullish"],
    ["Sandisk to report third-quarter results on February 5", "Neutral"],
    ["What to expect from Palantir's investor day", "Neutral"],
    ["Kohl's misses estimates and cuts guidance; shares tumble", "Bearish"],
    ["Rivian announces $1.5 billion convertible notes offering", "Slightly bearish"],
    ["Company faces SEC investigation and a securities fraud class action", "Bearish"],
    ["Short seller Hindenburg targets XYZ, alleging accounting irregularities", "Bearish"],
    ["Analyst downgrades Zoom to Neutral on slowing growth", "Bearish"],
  ];
  for (const [h, want] of cases) it(`${want}: ${h}`, () => expect(newsTone(h, null, { symbol: "RKLB", company: "Rocket Lab Corp" }).label).toBe(want));

  it("softens negated news and opinion questions", () => {
    expect(newsTone("Company denies fraud allegations").level).toBeGreaterThan(-2);
    expect(Math.abs(newsTone("Is NVIDIA stock a buy after it soars 10%?").score)).toBeLessThan(1);
  });
  it("summary counts at half weight", () => {
    expect(newsTone("Company update", "The company beat estimates.").label).toBe("Slightly bullish");
  });
  it("highlights tone words, numbers, the stock itself and event words without overlaps", () => {
    const t = "NVIDIA beats estimates; revenue up 62% to $57B, guidance raised";
    const sp = highlight(t, { symbol: "NVDA", company: "NVIDIA Corporation" });
    const kinds = Object.fromEntries(sp.map((s) => [s.text, s.kind]));
    expect(kinds["NVIDIA"]).toBe("self");
    expect(kinds["beats estimates"]).toBe("bull");
    expect(highlight("Rocket Lab rockets higher", { symbol: "RKLB", company: "Rocket Lab Corp" })[0]).toMatchObject({ text: "Rocket Lab", kind: "self" });
    expect(kinds["62%"]).toBe("num");
    expect(kinds["$57B"]).toBe("num");
    for (let i = 1; i < sp.length; i++) expect(sp[i].start).toBeGreaterThanOrEqual(sp[i - 1].end);
  });
});
