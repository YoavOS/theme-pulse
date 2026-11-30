/**
 * News tone and highlights for the Portfolio news feed — fixed rules, no AI (instant, free, repeatable).
 * A headline counts fully and its summary at half weight. Words that set the tone are returned as spans so
 * the feed can colour them: green = good for the stock, red = bad, amber = numbers, blue = what happened.
 * It reads words, not context — a hint for scanning, not a verdict.
 */

export type ToneLabel = "Bullish" | "Slightly bullish" | "Neutral" | "Slightly bearish" | "Bearish";
export type SpanKind = "bull" | "bear" | "num" | "event" | "self";
export interface Span { start: number; end: number; kind: SpanKind; text: string }
export interface Tone { label: ToneLabel; score: number; level: -2 | -1 | 0 | 1 | 2; reasons: string[] }

type Rule = [RegExp, number];
const B = "\\b";
const r = (src: string): RegExp => new RegExp(src, "gi");

// weights: ±3 decisive news, ±2 clearly good/bad, ±1 mild
const BULL: Rule[] = [
  [r(`${B}(beats?|beat|tops?|topped|exceeds?|exceeded|surpass(es|ed)?|crush(es|ed)?)${B}[^.]{0,40}?${B}(estimates?|expectations?|forecasts?|views?|consensus)${B}`), 3],
  [r(`${B}(raises?|raised|raising|lifts?|lifted|boosts?|boosted|hikes?|hiked|ups)${B}[^.]{0,30}?${B}(guidance|outlook|forecasts?|targets?|full-year|fy)${B}`), 3],
  [r(`${B}beat[- ]and[- ]raise${B}`), 3],
  [r(`${B}upgraded?${B}|${B}upgrades?${B}`), 2],
  [r(`${B}(price target|pt)${B}[^.]{0,20}?${B}(raised|lifted|boosted|increased|hiked)${B}|${B}(raises?|lifts?|boosts?|hikes?)${B}[^.]{0,25}?${B}price target${B}`), 2],
  [r(`${B}record${B}[^.]{0,20}?${B}(revenue|sales|quarter|profit|earnings|results|year|bookings|orders|backlog)${B}|${B}all-time high${B}|${B}record high${B}`), 2],
  [r(`${B}fda${B}[^.]{0,25}?${B}(approv(al|es|ed)|clears?|cleared|grants?|granted)${B}|${B}(approv(al|es|ed))${B}[^.]{0,15}?${B}by (the )?fda${B}`), 3],
  [r(`${B}(wins?|won|awarded|secures?|secured|lands?|landed)${B}[^.]{0,40}?${B}(contract|deal|order|award)s?${B}`), 2],
  [r(`${B}(buyback|share repurchase|repurchase program|buy back)s?${B}`), 2],
  [r(`${B}(raises?|increases?|hikes?|boosts?)${B}[^.]{0,15}?${B}dividend${B}|${B}special dividend${B}`), 2],
  [r(`${B}(to be acquired|agrees? to be (acquired|bought)|takeover (offer|bid)|buyout (offer|bid)|acquisition offer)${B}`), 3],
  [r(`${B}(joins?|join|added to|to join|inclusion in)${B}[^.]{0,10}?${B}s&p ?(500|400|600)${B}`), 3],
  [r(`${B}(surges?|surged|soars?|soared|jumps?|jumped|rall(y|ies|ied)|skyrockets?|rockets?|spikes?|climbs?|climbed|gains?|gained|pops?|popped|rises?|rose)${B}`), 1],
  [r(`${B}(strong|robust|accelerat(ing|es|ed)|solid|stellar|blowout|impressive|better[- ]than[- ]expected)${B}[^.]{0,25}?${B}(demand|growth|results|quarter|sales|revenue|earnings|guidance|bookings)${B}`), 2],
  [r(`${B}(outperform|overweight|strong buy|buy rating|top pick|initiat(es|ed) (at|with) (buy|outperform|overweight))${B}`), 2],
  [r(`${B}(partnership|partners with|collaboration|strategic alliance)${B}`), 1],
  [r(`${B}(profitab(le|ility)|turns? (a )?profit|swings? to (a )?profit|breaks? even)${B}`), 1],
  [r(`${B}(expands?|expansion|launch(es|ed)?|unveils?|unveiled)${B}`), 1],
];
const BEAR: Rule[] = [
  [r(`${B}(miss(es|ed)?|falls? short of|fell short of|trails?|trailed|lags?|lagged)${B}[^.]{0,40}?${B}(estimates?|expectations?|forecasts?|views?|consensus)${B}`), -3],
  [r(`${B}(cuts?|cutting|lowers?|lowered|lowering|slash(es|ed)?|reduces?|reduced|trims?|trimmed|withdraws?|withdrew|pulls?)${B}[^.]{0,30}?${B}(guidance|outlook|forecasts?|full-year|fy)${B}`), -3],
  [r(`${B}downgraded?${B}|${B}downgrades?${B}`), -2],
  [r(`${B}(price target|pt)${B}[^.]{0,20}?${B}(cut|lowered|reduced|slashed|trimmed)${B}|${B}(cuts?|lowers?|slashes|trims?)${B}[^.]{0,25}?${B}price target${B}`), -2],
  [r(`${B}(underperform|underweight|sell rating|strong sell|initiat(es|ed) (at|with) (sell|underperform|underweight))${B}`), -2],
  [r(`${B}(lawsuit|class action|sued|sues|litigation|securities fraud)${B}`), -2],
  [r(`${B}(investigation|probe|subpoena|doj|ftc|antitrust|fraud|accounting (issue|irregularit))${B}`), -2],
  [r(`${B}(recall(s|ed)?|warning letter|complete response letter|crl|clinical hold|fails?|failed|halt(s|ed)?)${B}`), -2],
  [r(`${B}(public offering|secondary offering|stock offering|share offering|convertible (notes|senior notes|offering)|at-the-market|dilut(ion|ive|es))${B}`), -2],
  [r(`${B}(bankruptcy|chapter 11|insolven(t|cy)|going concern|delist(ed|ing)?|default(s|ed)?)${B}`), -3],
  [r(`${B}(short seller|short report|hindenburg|muddy waters|citron)${B}`), -3],
  [r(`${B}(layoffs?|lays off|job cuts|restructuring|impairment|write[- ]?down)${B}`), -1],
  [r(`${B}(resigns?|resigned|steps down|stepping down|ousted|departure)${B}`), -1],
  [r(`${B}(plunges?|plunged|sinks?|sank|tumbles?|tumbled|plummets?|plummeted|crash(es|ed)?|slumps?|slumped|tanks?|tanked|drops?|dropped|falls?|fell|slides?|slid|declines?|declined|sell-?off)${B}`), -1],
  [r(`${B}(weak|weaker|soft|softer|slowing|slow(s|ed)?|disappointing|worse[- ]than[- ]expected|lower[- ]than[- ]expected)${B}[^.]{0,25}?${B}(demand|growth|results|quarter|sales|revenue|earnings|guidance|outlook|margins?)${B}`), -2],
  [r(`${B}(warns?|warned|warning|headwinds?|tariffs?)${B}`), -1],
  [r(`${B}(loss widens|wider loss|net loss|losses)${B}`), -1],
];
// what happened — coloured blue, no score
const EVENT = r(`${B}(earnings|results|quarter(ly)?|q[1-4]|fy ?20\\d\\d|guidance|outlook|revenue|sales|eps|margins?|fda|contract|acquisition|acquire[sd]?|merger|deal|ipo|split|dividend|analyst|price target|ceo|cfo|insider|investor day|conference|product|launch|ai|data center|backlog|orders?)${B}`);
// amounts — coloured amber
const NUM = /(?:[+\-−]?\$\s?\d[\d,.]*\s?(?:[kmbt]n?|million|billion|trillion)?\b|[+\-−]?\d[\d,.]*\s?(?:%|percent|bps|basis points|x)(?![a-z])|\b\d[\d,.]*\s?(?:million|billion|trillion)\b)/gi;

const NEGATE = /\b(no|not|without|despite|avoid(s|ed)?|denies|denied|rejects?|ends?|dismiss(es|ed)?|dropped)\s+(\w+\s+){0,2}$/i;

function scoreText(text: string, rules: Rule[], weight: number, reasons: string[]) {
  let s = 0;
  for (const [re, w] of rules) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let hit = false;
    while ((m = re.exec(text))) {
      if (hit) break; // each rule counts once per text
      const before = text.slice(Math.max(0, m.index - 30), m.index);
      const sign = NEGATE.test(before) ? -0.5 : 1; // "denies fraud", "no recall" softens / flips
      s += w * weight * sign; hit = true;
      if (reasons.length < 4) reasons.push(m[0].trim());
    }
  }
  return s;
}

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const shortName = (company?: string | null) => (company ?? "").replace(/,?\s+(inc\.?|corp\.?|corporation|ltd\.?|plc|holdings?|co\.?|company|group|technologies)$/i, "").trim();
/** The stock's own ticker and name, so words inside a name ("Rocket Lab", "Snowflake") are never scored. */
function selfPattern(self?: { symbol: string; company?: string | null }) {
  if (!self) return null;
  const name = shortName(self.company);
  return new RegExp(`\\b${esc(self.symbol)}\\b${name.length >= 3 ? `|\\b${esc(name)}\\b` : ""}`, "gi");
}

export function newsTone(headline: string, summary?: string | null, self?: { symbol: string; company?: string | null }): Tone {
  const reasons: string[] = [];
  const me = selfPattern(self);
  const strip = (t: string) => (me ? t.replace(me, (m) => " ".repeat(m.length)) : t);
  const h = strip(headline ?? ""), sm = strip(summary ?? "");
  const score = scoreText(h, BULL, 1, reasons) + scoreText(h, BEAR, 1, reasons) + scoreText(sm, BULL, 0.5, reasons) + scoreText(sm, BEAR, 0.5, reasons);
  // questions and listicles ("Is X a buy?", "3 stocks to buy") are opinions — damp them
  const opinion = /\?\s*$|\b(stocks? to (buy|watch)|should you|is it time|is .{1,30} a buy)\b/i.test(h);
  const s = opinion ? score * 0.5 : score;
  const level = s >= 3 ? 2 : s >= 1 ? 1 : s <= -3 ? -2 : s <= -1 ? -1 : 0;
  const label = (["Bearish", "Slightly bearish", "Neutral", "Slightly bullish", "Bullish"] as const)[level + 2];
  return { label, score: Math.round(s * 10) / 10, level, reasons };
}

/** Coloured spans for a piece of text: tone words first, then the stock's own name, numbers and event words. */
export function highlight(text: string, self: { symbol: string; company?: string | null }): Span[] {
  const spans: Span[] = [];
  const add = (re: RegExp, kind: SpanKind) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0].trim()) { re.lastIndex++; continue; }
      const start = m.index + (m[0].length - m[0].trimStart().length), end = m.index + m[0].trimEnd().length;
      if (!spans.some((s) => start < s.end && end > s.start)) spans.push({ start, end, kind, text: text.slice(start, end) });
    }
  };
  add(selfPattern(self)!, "self"); // the stock's own name first, so its words never read as tone
  for (const [re] of BEAR) add(re, "bear");
  for (const [re] of BULL) add(re, "bull");
  add(NUM, "num");
  add(EVENT, "event");
  return spans.sort((a, b) => a.start - b.start);
}

// ── "New" — which articles you haven't seen (kept in this browser) ─────────────
const SEEN_KEY = "pf-news-seen";
export const newsId = (n: { url: string; headline: string }) => n.url || n.headline;
export function loadSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
export function saveSeen(ids: Iterable<string>) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...ids].slice(-3000))); } catch { /* storage may be blocked — "New" then resets */ }
}
