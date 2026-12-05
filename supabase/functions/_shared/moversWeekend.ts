import { marketCloseMinutes, nextTradingDay, nyNow, prevTradingDay } from "./usMarketDates.ts";
import type { StockNewsBrief } from "./moversStockNews.ts";
import type { DriverBriefSource } from "./moversDriverBrief.ts";

const DAY = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

export function weekendWindow(today: string) {
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  if (dow !== 6 && dow !== 0) return null;
  const friday = shift(today, dow === 6 ? -1 : -2);
  const start = shift(friday, -4);
  const end = prevTradingDay(shift(friday, 1));
  return { start, end, base: prevTradingDay(start), next: nextTradingDay(today) };
}

export type WeekendWindow = NonNullable<ReturnType<typeof weekendWindow>>;
export type WeekendArticle = { title: string; url: string; source: string | null; time: string };
export type WeeklyMove = { symbol: string; name: string | null; chg: number; sector: string | null; lead?: WeeklyCatalyst };
export type WeeklyCatalyst = { symbol: string; date: string; session: string; chg: number; type: string; summary: string };
export type WeeklyMoveNews = { brief: StockNewsBrief; reports: DriverBriefSource[]; strongestDay: { date: string; change: number } | null };

export function weeklyReportTiming(time: string | null, window: WeekendWindow) {
  if (!time || time.length === 10 || !Number.isFinite(Date.parse(time))) return "unknown timing";
  const when = nyNow(new Date(time));
  if (when.date < window.base || (when.date === window.base && when.mins < marketCloseMinutes(window.base))) return "background";
  if (when.date > window.end || (when.date === window.end && when.mins >= marketCloseMinutes(window.end))) return "after cutoff";
  return "before cutoff";
}

export function strongestWeeklySession(closes: { d: string; c: number }[], direction: number) {
  let strongest: WeeklyMoveNews["strongestDay"] = null;
  for (let i = 1; i < closes.length; i++) {
    const previous = closes[i - 1], current = closes[i];
    if (prevTradingDay(current.d) !== previous.d) continue;
    const change = pairedWeeklyChange(previous.c, current.c);
    if (change !== null && change * direction > 0 && (!strongest || Math.abs(change) > Math.abs(strongest.change))) {
      strongest = { date: current.d, change };
    }
  }
  return strongest;
}
export type WeekendRecap = {
  window: WeekendWindow;
  priceCoverage: { matched: number; universe: number };
  archivedDates: string[];
  tradingDays: number;
  gainers: WeeklyMove[];
  losers: WeeklyMove[];
  catalysts: WeeklyCatalyst[];
  drivers: { title: string; summary: string; date: string }[];
};
export type WeekendNews = {
  checkedAt: string;
  articles: WeekendArticle[];
  candidates: { title: string; why: string; watch: string; affected: string[]; articles: WeekendArticle[] }[];
};

export function withinWeekendNews(time: string, window: WeekendWindow, now: number) {
  const epoch = Date.parse(time);
  if (!Number.isFinite(epoch) || epoch > now) return false;
  const ny = nyNow(new Date(epoch));
  return ny.date > window.end || (ny.date === window.end && ny.mins >= marketCloseMinutes(window.end));
}

export function pairedWeeklyChange(base: unknown, close: unknown) {
  if (typeof base !== "number" || !Number.isFinite(base) || base <= 0 ||
      typeof close !== "number" || !Number.isFinite(close) || close <= 0) return null;
  return (close / base - 1) * 100;
}

export function weekendCandidates(value: unknown, articles: WeekendArticle[]): WeekendNews["candidates"] {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) return [];
  const used = new Set<string>();
  const cards: WeekendNews["candidates"] = [];
  for (const item of value.items) {
    if (!item || !Array.isArray(item.sources)) continue;
    const text = (field: string, limit: number): string => typeof item[field] === "string" ? item[field].trim().slice(0, limit) : "";
    const title = text("title", 155), why = text("why", 680), watch = text("watch", 350);
    const refs = [...new Set<number>(item.sources.filter((id: unknown) => Number.isInteger(id)))]
      .flatMap(id => articles[id - 1] ? [articles[id - 1]] : []);
    if (!title || !why || !watch || !refs.length || refs.every(article => used.has(article.url))) continue;
    const affected: string[] = Array.isArray(item.affected)
      ? item.affected.filter((x: unknown) => typeof x === "string" && x.trim()).map((x: string) => x.trim().slice(0, 52)).slice(0, 4) : [];
    cards.push({ title, why, watch, affected, articles: refs.slice(0, 3) });
    refs.forEach(article => used.add(article.url));
    if (cards.length === 4) break;
  }
  return cards;
}

// Explain the relevance of concrete headlines when the analysis provider is unavailable.
export function articleCandidates(articles: WeekendArticle[]): WeekendNews["candidates"] {
  const rules = [
    { event: /\b(?:oil|iran|opec|strait of hormuz|red sea)\b.*\b(?:dialogue|ceasefire|sanctions|output|exports?|supply|strikes?|blockade)\b/i,
      affected: "Energy", why: "This development could change expectations for oil supply or shipping risk. That can affect oil producers, refiners and fuel-sensitive businesses.",
      watch: "Watch crude futures when they reopen and any official follow-up that changes supply or shipping expectations." },
    { event: /\b(?:mine|mining)\b.*\b(?:attack|halt|suspend|close|restart)|\b(?:attack|halt|suspend|restart)\w*\b.*\b(?:mine|mining)\b/i,
      affected: "Mining", why: "The report concerns an operating site. An interruption could affect production, operating costs or the timing of a planned expansion.",
      watch: "Look for the operator’s statement on operations, output and the timing of any restart." },
    { event: /\b(?:chip|semiconductor|gpu)\w*\b.*\b(?:export ban|export controls?|license|order cancellation)\b/i,
      affected: "Semiconductors", why: "Restrictions or a change in orders can affect which customers suppliers can sell to and when hardware shipments can be recognized as revenue.",
      watch: "Look for the exact affected products, customers and effective date in official statements." },
    { event: /\b(?:fda approves|fda rejects|fda clears|fda grants)\b/i,
      affected: "Biotech", why: "A regulatory decision changes the reported product’s path to market and can affect assumptions about launch timing and sales.",
      watch: "Check the official decision and the company’s update on the approved use or next regulatory step." },
  ];
  const cards: WeekendNews["candidates"] = [];
  for (const rule of rules) {
    const article = articles.find(item => rule.event.test(item.title));
    if (!article) continue;
    cards.push({ title: article.title, why: rule.why, watch: rule.watch, affected: [rule.affected], articles: [article] });
  }
  return cards;
}
