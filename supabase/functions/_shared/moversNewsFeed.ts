// The Brief panel's News view: today's market news, each headline rated for what it means for stocks.

export type NewsSentiment = "bullish" | "bearish" | "mixed" | "neutral";
export type NewsType = "MACRO" | "EARNINGS" | "GUIDANCE" | "DEAL" | "ANALYST" | "FDA" | "PRODUCT" | "OFFERING" | "INDEX" | "SECTOR" | "LEGAL" | "OTHER";
export const NEWS_TYPES: NewsType[] = ["MACRO", "EARNINGS", "GUIDANCE", "DEAL", "ANALYST", "FDA", "PRODUCT", "OFFERING", "INDEX", "SECTOR", "LEGAL", "OTHER"];
export interface FeedItem {
  id: string; title: string; url: string; source: string | null; time: string; summary: string;
  /** null until the AI has read it */
  sentiment: NewsSentiment | null; type: NewsType | null;
  tickers: string[]; affects: string[];
  /** one line: what it means for stocks */
  why: string | null;
}
export interface NewsFeed { date: string; at: string; items: FeedItem[] }

/** Same story from two feeds: compare the headline without its " - Source" tail. */
export const feedId = (title: string) => title.replace(/ - [^-]{2,40}$/, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);

/** Read the AI's ratings ({"items":[{"i":1,...}]}) onto the numbered batch; anything malformed stays unrated. */
export function applyRatings(batch: FeedItem[], raw: unknown): FeedItem[] {
  const list = (raw as { items?: unknown[] } | null)?.items;
  const byIndex = new Map<number, Record<string, unknown>>();
  for (const x of Array.isArray(list) ? list : []) {
    const r = x as Record<string, unknown>;
    const i = Number(r?.i);
    if (Number.isInteger(i) && i >= 1 && i <= batch.length) byIndex.set(i, r);
  }
  return batch.map((item, k) => {
    const r = byIndex.get(k + 1);
    if (!r) return item;
    const sentiment = ["bullish", "bearish", "mixed", "neutral"].includes(String(r.sentiment)) ? r.sentiment as NewsSentiment : null;
    const type = NEWS_TYPES.includes(String(r.type).toUpperCase() as NewsType) ? String(r.type).toUpperCase() as NewsType : "OTHER";
    const tickers = (Array.isArray(r.tickers) ? r.tickers : []).map((t) => String(t).toUpperCase().trim()).filter((t) => /^[A-Z][A-Z.]{0,5}$/.test(t)).slice(0, 5);
    const affects = (Array.isArray(r.affects) ? r.affects : []).map((t) => String(t).trim()).filter((t) => t && t.length <= 32).slice(0, 3);
    const why = typeof r.why === "string" && r.why.trim() ? r.why.trim().slice(0, 200) : null;
    return { ...item, sentiment, type, tickers, affects, why };
  });
}
