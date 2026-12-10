import { describe, expect, it } from "vitest";
import { applyRatings, feedId, type FeedItem } from "../../supabase/functions/_shared/moversNewsFeed";

const item = (title: string): FeedItem => ({ id: feedId(title), title, url: "https://x.test", source: "Reuters", time: "2026-12-10T15:00:00Z", summary: "", sentiment: null, type: null, tickers: [], affects: [], why: null });

describe("news feed ratings", () => {
  it("reads the AI's numbered ratings and ignores malformed ones", () => {
    const out = applyRatings([item("A"), item("B"), item("C")], { items: [
      { i: 1, sentiment: "bullish", type: "deal", tickers: ["orcl", "not a ticker"], affects: ["AI trade"], why: "More AI spend." },
      { i: 2, sentiment: "great", type: "WHATEVER" },
      { i: 9, sentiment: "bearish" },
    ] });
    expect(out[0]).toMatchObject({ sentiment: "bullish", type: "DEAL", tickers: ["ORCL"], affects: ["AI trade"], why: "More AI spend." });
    expect(out[1]).toMatchObject({ sentiment: null, type: "OTHER" });
    expect(out[2].sentiment).toBeNull();
  });
  it("treats the same story from two feeds as one", () => {
    expect(feedId("Stocks rally as Fed holds - Reuters")).toBe(feedId("Stocks rally as Fed holds"));
  });
});

import { isOpinionHeadline } from "../../supabase/functions/_shared/moversNewsFeed";
describe("opinion pieces are neutral", () => {
  it.each([
    ["We're making two buys into Thursday's ugly tape — an AI name and a self-help stock", "CNBC"],
    ["Why Nvidia Stock's Jensen Huang Rally Has Faded", "Barron's"],
    ["The Dogs of the Dow Are Crushing the S&P 500 This Year. Can They Do It Again", "Motley Fool"],
    ["3 Stocks to Buy Before 2027", "InvestorPlace"],
    ["Palantir Stock Is Overvalued. Here's What Comes Next", "Motley Fool"],
  ])("%s", (title, source) => expect(isOpinionHeadline(title, source)).toBe(true));
  it.each([
    ["Costco reports Q1 results: sales beat, margins slip", "CNBC"],
    ["Morgan Stanley upgrades Snowflake to overweight", "Barron's"],
    ["Oracle agrees to buy Acme for $5 billion", "Zacks"],
    ["Wall St tumbles almost 3% as AI fears jolt tech", "Reuters"],
  ])("news: %s", (title, source) => expect(isOpinionHeadline(title, source)).toBe(false));
});
