import { describe, expect, it } from "vitest";
import { catalystTheme, cleanHeadline, marketHeadlines } from "./weekendNews";

describe("weekend news", () => {
  it("gives each potential catalyst a theme", () => {
    expect(catalystTheme("Trump scheduled to sign Vietnam trade deal and meet Xi at G20").label).toBe("Trade & policy");
    expect(catalystTheme("Yemen's Houthis claim attacks on Saudi oil pipeline and Jeddah port", ["Energy"]).label).toBe("Energy");
    expect(catalystTheme("Fed poised to hike rates").label).toBe("Rates & Fed");
    expect(catalystTheme("Something else", ["Industrials"]).label).toBe("Market news");
  });
  it("strips the source suffix", () => {
    expect(cleanHeadline("U.S. Stocks Up Ahead of Fed Decision - WSJ", "WSJ")).toBe("U.S. Stocks Up Ahead of Fed Decision");
  });
  it("keeps market news and drops listicles, world news and used links", () => {
    const a = (title: string, source = "Reuters", url = title) => ({ title, source, url, time: "" });
    const kept = marketHeadlines([
      a("U.S. Stocks Up Ahead of Fed Decision - WSJ", "WSJ"),
      a("3 AI Stocks With Revenue Growth Up To 40% To Watch - Yahoo Finance", "Yahoo Finance"),
      a("Projected Neocloud Spending Was Just Slashed by 40%. These 3 AI Stocks Are the Biggest Winners. - Yahoo Finance", "Yahoo Finance"),
      a("Catalan separatist Puigdemont returns from exile, vows to revive independence drive - Reuters"),
      a("Egypt gains access to $2.3 billion after IMF completes final reviews - Reuters"),
      a("Trump to host Xi for dinner at end of G20 summit - Reuters", "Reuters", "used"),
    ], new Set(["used"])).map((x) => x.title);
    expect(kept).toEqual(["U.S. Stocks Up Ahead of Fed Decision - WSJ", "Egypt gains access to $2.3 billion after IMF completes final reviews - Reuters"]);
  });
});
