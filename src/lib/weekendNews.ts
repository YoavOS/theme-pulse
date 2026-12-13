// Weekend recap helpers: a theme (and color) for each potential catalyst, and a cleaner news list.
import { isOpinionHeadline } from "../../supabase/functions/_shared/moversNewsFeed";

export type Theme = { label: string; color: string };
const THEMES: [RegExp, Theme][] = [
  [/\b(?:fed|fomc|rate (?:hike|cut)|interest rates?|powell|ecb|boj|central bank|treasur(?:y|ies)|yields?|inflation|cpi|jobs report|payrolls)\b/i, { label: "Rates & Fed", color: "hsl(190 80% 62%)" }],
  [/\b(?:trade (?:deal|war|talks)|tariffs?|export (?:ban|controls?|curbs?)|sanctions?|g20|g7|summit|xi\b|beijing)\b/i, { label: "Trade & policy", color: "hsl(222 90% 76%)" }],
  [/\b(?:oil|crude|opec|pipeline|refiner\w*|natural gas|lng|energy)\b/i, { label: "Energy", color: "hsl(28 92% 62%)" }],
  [/\b(?:war|attacks?|strikes?|missiles?|military|houthis?|iran|israel|russia|ukraine|ceasefire|troops)\b/i, { label: "Geopolitics", color: "hsl(0 78% 66%)" }],
  [/\b(?:acquir\w*|merger|takeover|buyout|deal to buy)\b/i, { label: "Deal", color: "hsl(270 90% 80%)" }],
  [/\b(?:earnings|results|guidance|revenue|profit)\b/i, { label: "Earnings", color: "hsl(43 96% 56%)" }],
  [/\b(?:fda|approval|drug|trial|biotech)\b/i, { label: "FDA / biotech", color: "hsl(330 80% 72%)" }],
  [/\b(?:ai|chips?|semiconductor\w*|nvidia|data cent(?:er|re)s?)\b/i, { label: "AI & chips", color: "hsl(172 66% 60%)" }],
];
const OTHER: Theme = { label: "Market news", color: "hsl(220 12% 66%)" };

/** The first matching theme for a potential catalyst (title first, then the affected sectors). Pure. */
export function catalystTheme(title: string, affected: string[] = []): Theme {
  for (const text of [title, affected.join(" ")]) for (const [re, theme] of THEMES) if (re.test(text)) return theme;
  return OTHER;
}

/** "Headline - Reuters" → "Headline" (the source is shown separately). Pure. */
export const cleanHeadline = (title: string, source?: string | null) =>
  source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)).trim() : title.replace(/ - [^-]{2,40}$/, "").trim();

const MARKET = /\b(?:stocks?|shares?|market|wall street|s&p|nasdaq|dow|fed|rates?|yields?|inflation|economy|tariffs?|trade|oil|crude|opec|earnings|revenue|guidance|deal|acquir\w*|merger|ipo|bank|treasur\w*|dollar|currenc\w*|ai|chips?|semiconductor\w*|crypto|bitcoin|imf|gdp|jobs|sanctions?|exports?|imports?|g20|summit|investors?|fund|bonds?|pipeline|port|shipping|supply)\b/i;
const LISTICLE = /^(?:\d+|three|four|five|top \d+)\s+(?:\w+\s+){0,4}(?:stocks?|picks|etfs|ways|reasons)\b|\b(?:to buy|to watch|best .* stocks?|buy right now|these \d+ \w+(?: \w+)? stocks?)\b/i;

/** Weekend headlines worth a trader's glance: market-related, not listicles or opinion, not already in a catalyst card. Pure. */
export function marketHeadlines<A extends { title: string; source: string | null; url: string }>(articles: A[], used: Set<string>): A[] {
  return articles.filter((a) => !used.has(a.url) && MARKET.test(a.title) && !LISTICLE.test(cleanHeadline(a.title, a.source)) && !isOpinionHeadline(a.title, a.source));
}
