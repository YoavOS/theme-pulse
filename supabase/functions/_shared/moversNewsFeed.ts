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

/** Opinion, explainers, lists and "what someone is buying" columns: no news event, so neutral. */
const OPINION_START = /^(?:why|how|what|should|is it|is now|here'?s|here are|\d+ (?:top |best |cheap |great )?(?:stocks?|reasons|things|ways)|the (?:best|top) \d*|top \d+|billionaire|could|can |will |forget|buy|sell|this (?:is|stock))\b/i;
const OPINION_ANY = /\?|\b(?:stocks? to (?:buy|watch|own|avoid)|we'?re (?:making|buying|selling)|i'?m (?:buying|selling)|my (?:top|favorite)|(?:still )?a (?:buy|sell)\b|(?:buy|sell) (?:now|today|before)|price prediction|fair value|undervalued|overvalued|explained|what investors? (?:need|should)|in focus|narrative|valuation|dogs of the dow)\b/i;
const OPINION_SOURCE = /\b(?:motley fool|fool\.com|24\/7 wall st|investorplace|zacks|simply wall st|seeking alpha|gurufocus|benzinga pro insights|tipranks)\b/i;
/** Hard news even from an opinion-heavy source: results, deals, FDA, guidance, analyst actions. */
const EVENT = /\b(?:reports?|posts?|beats?|misses?|acquir\w*|merger|to buy|agrees?|fda|approv\w*|guidance|outlook|upgrad\w*|downgrad\w*|initiat\w*|files?|sues?|settles?|announces?|launch\w*|raises?|cuts?|lowers?)\b/i;
export function isOpinionHeadline(title: string, source: string | null): boolean {
  const t = title.replace(/ - [^-]{2,40}$/, "").trim();
  if (OPINION_START.test(t) || OPINION_ANY.test(t)) return true;
  return !!source && OPINION_SOURCE.test(source) && !EVENT.test(t);
}
