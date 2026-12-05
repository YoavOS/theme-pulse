import { isTradingDay, marketCloseMinutes, nextTradingDay, nyNow } from "../../supabase/functions/_shared/usMarketDates";
import type { FilingEvent } from "../../supabase/functions/_shared/smartParse";
import { hasReportedEarnings, type EarnRow, type NewsItem } from "@/lib/portfolio/engine";
import { indexOfDate } from "@/lib/proChart";

import { categories, earnings, newsCatalyst, speculation } from "../../supabase/functions/_shared/chartNewsSignals";

const filingOnly = { label:"Issuer filing", color:"#aeb6cb" } as const;
/** A results release in a filing's own words ("Third Quarter 2026 Results", "Q3 financial results", "first half results"). */
const resultsRelease = /\b(?:(?:first|second|third|fourth|q[1-4]|full[- ]year|fiscal(?: year)?|half[- ]year|first half|second half|interim|annual|quarter(?:ly)?)\b.{0,40}\b(?:results|earnings)|\b(?:results|earnings)\b.{0,30}\b(?:quarter|half[- ]year|first half|second half|full[- ]year|fiscal year|q[1-4])|(?:financial|operating) results|results of operations|quarterly earnings)\b/i;

export type ChartCatalyst = {
  date: string; kind: string; color: string; title: string; detail?: string; source: string; url?: string;
  timing?: "After the close" | "Before the open"; priority: number;
};

export function catalystRank(event: ChartCatalyst) {
  if (event.kind === filingOnly.label) return 0;
  if (event.kind === "Contract / partnership" || event.kind === "Deal" || event.kind === "Clinical / regulatory") return 3;
  return event.kind === "Earnings" ? 1 : 2;
}

/** Recheck saved news against current rules as well as newly fetched headlines. */
export function isChartCatalyst(event: ChartCatalyst) {
  if (!catalystRank(event)) return false;
  if (event.priority === 3) return newsCatalyst(event.title)?.label === event.kind;
  return !speculation.test(event.title);
}

function clean(text: string) {
  return text.replace(/\s+/g," ").replace(/&#(\d+);/g,(match,value) => {
    const n = Number(value);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
  }).replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&apos;/g,"'").trim();
}
const link = (value: string | null) => value && /^https?:\/\//i.test(value) ? value : undefined;
function marketTiming(date: string, mins: number): ChartCatalyst["timing"] {
  if (!isTradingDay(date)) return undefined;
  return mins >= marketCloseMinutes(date) ? "After the close" : mins < 570 ? "Before the open" : undefined;
}

/** Words that name the company in a headline: the ticker, and the first distinctive word of its name. */
const SUFFIX = /^(?:inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|the|n\.?v|s\.?a|ag|se|class|[a-z])$/i;
export function mentions(subject: { symbol: string; company?: string | null } | undefined) {
  if (!subject) return () => true;
  const words = (subject.company ?? "").replace(/[^\p{L}\p{N}&' -]/gu, " ").split(/\s+/).filter((w) => w && !SUFFIX.test(w));
  const raw = (subject.company ?? "").replace(/[^\p{L}\p{N}&' -]/gu, " ").split(/\s+/).filter(Boolean);
  let name = words[0] && words[0].length >= 4 ? words[0] : words.slice(0, 2).join(" ");
  if (name.length < 3) name = raw.slice(0, 2).join(" "); // "Nu Holdings"
  const ticker = new RegExp(`(?:^|[^A-Za-z0-9])${subject.symbol.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}(?![A-Za-z0-9])`);
  const named = name.length >= 3 ? new RegExp(`\\b${name.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}`, "i") : null;
  return (headline: string) => ticker.test(headline) || !!named?.test(headline);
}
const STOP = new Set(["about","after","with","from","that","this","announces","announce","completes","reports","report","quarter","results","shares","stock","company","inc","corp","holdings"]);
const wordsOf = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)));

export function chartCatalysts(news: NewsItem[], filings: FilingEvent[], reports: EarnRow[], subject?: { symbol: string; company?: string | null }): ChartCatalyst[] {
  const about = mentions(subject);
  const events: ChartCatalyst[] = [];
  // the same filing can arrive from more than one source (recent events and a history scan)
  const once = new Set<string>();
  for (const filing of filings) {
    const id = `${filing.date}|${filing.url ?? ""}|${filing.category}|${filing.text ?? ""}`;
    if (once.has(id)) continue;
    once.add(id);
    const classification = [filing.category,filing.detail].filter(Boolean).join(" ").replace(/_/g," ");
    const detail = clean(filing.text ?? "");
    const type = categories.find(c => c.match.test(classification) || (filing.form === "6-K" && c.match.test(detail)))
      ?? ((/earnings and performance|results of operations|quarterly earnings/i.test(classification) || (resultsRelease.test(detail) && !/\b(?:meeting|vot(?:e|es|ing)|election|trial|study|topline)\b/i.test(detail))) &&
        !/nav per share/i.test(classification) ? earnings : filing.form ? filingOnly : null);
    if (!type || (type !== filingOnly && speculation.test(detail || classification))) continue;
    const heading = type === filingOnly ? `Form ${filing.form} filed with the SEC` : (filing.detail ?? filing.category).replace(/_/g," ");
    const accepted = filing.acceptedAt && Number.isFinite(Date.parse(filing.acceptedAt)) ? nyNow(new Date(filing.acceptedAt)) : null;
    const timing = accepted?.date === filing.date ? marketTiming(filing.date,accepted.mins) : undefined;
    events.push({ date:filing.date, kind:type.label, color:type.color, title:detail || heading.charAt(0).toUpperCase() + heading.slice(1),
      source:`SEC ${filing.form ?? "8-K"} filing`, url:link(filing.url), timing, priority:2 });
  }
  for (const item of news) {
    if (!item.time || item.time < 0 || !Number.isFinite(new Date(item.time * 1000).getTime())) continue;
    const title = clean(item.headline);
    if (!about(title)) continue; // another company's news that came with the feed
    const type = newsCatalyst(title);
    if (!type) continue;
    const when = nyNow(new Date(item.time * 1000));
    const timing = marketTiming(when.date,when.mins);
    events.push({ date:when.date, kind:type.label, color:type.color, title, detail:item.summary ? clean(item.summary) : undefined,
      source:item.source || "Company news", url:link(item.url), timing, priority:3 });
  }
  for (const report of reports.filter(hasReportedEarnings)) {
    const timing = /after|amc/i.test(report.hour ?? "") ? "After the close" : /before|bmo/i.test(report.hour ?? "") ? "Before the open" : undefined;
    const currency = new Intl.NumberFormat("en-US",{ notation:"compact", maximumFractionDigits:2 });
    const values = [
      report.epsActual == null ? null : `EPS ${report.epsActual.toFixed(2)}${report.epsEstimate == null ? "" : ` vs ${report.epsEstimate.toFixed(2)} est.`}`,
      report.revenueActual == null ? null : `Sales ${currency.format(report.revenueActual)}${report.revenueEstimate == null ? "" : ` vs ${currency.format(report.revenueEstimate)} est.`}`,
    ].filter(Boolean);
    const date = report.verified?.reportDate ?? report.date;
    const filing = events.find(event => event.date === date && event.kind === earnings.label && event.source.startsWith("SEC ") && event.url);
    if (filing && values.length) {
      filing.detail = filing.title;
      filing.title = values.join(" · ");
      filing.timing = timing ?? filing.timing;
    } else if (!filing) {
      events.push({ date, kind:earnings.label, color:earnings.color, title:values.join(" · ") || "Quarterly results released",
        source:"Earnings data", timing, priority:1 });
    }
  }
  const seen = new Set<string>();
  const kept: ChartCatalyst[] = [];
  for (const event of events.sort((a,b) => a.date.localeCompare(b.date) || b.priority - a.priority)) {
    const key = JSON.stringify([event.date,event.kind,event.title.toLowerCase()]);
    // one 8-K often carries several disclosures of the same kind: one note per filing
    const filingKey = event.priority === 2 && event.url ? JSON.stringify([event.date,event.kind,event.url]) : null;
    if (seen.has(key) || (filingKey && seen.has(filingKey))) continue;
    // follow-up articles in the days after: the earlier note already marks the event
    if (event.priority === 3) {
      const t = Date.parse(event.date), w = wordsOf(event.title);
      const echo = kept.some(prior => {
        const gap = (t - Date.parse(prior.date)) / 864e5;
        if (gap <= 0 || gap > 7) return false;
        const sameStory = (event.kind === "Earnings" || event.kind === "Guidance") ? (prior.kind === "Earnings" || prior.kind === "Guidance")
          : prior.kind === event.kind && [...wordsOf(prior.title)].filter(x => w.has(x)).length >= 2;
        return sameStory;
      });
      if (echo) continue;
    }
    seen.add(key); if (filingKey) seen.add(filingKey);
    kept.push(event);
  }
  return kept;
}

/** Keep the release on its announcement date. Closed-market dates use the next exchange session. */
export function catalystAnchors(events: ChartCatalyst[], dailyDates: string[], plottedDates: string[], intraday = false) {
  const buckets = new Map<number, ChartCatalyst[]>();
  const dates = new Set(dailyDates);
  const firstBar = new Map<string, number>();
  if (intraday) plottedDates.forEach((time,index) => {
    const date = time.slice(0,10);
    if (!firstBar.has(date)) firstBar.set(date,index);
  });
  for (const e of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || !Number.isFinite(Date.parse(e.date))) continue;
    const day = isTradingDay(e.date) ? e.date : nextTradingDay(e.date);
    if (!(intraday ? firstBar.has(day) : dates.has(day))) continue;
    const index = intraday ? firstBar.get(day)! : indexOfDate(plottedDates,day);
    if (index < 0) continue;
    const group = buckets.get(index) ?? [];
    group.push(e);
    buckets.set(index,group);
  }
  return [...buckets.entries()].map(([index,group]) => ({
    index, events: group.sort((a,b) => catalystRank(b) - catalystRank(a) || b.priority - a.priority),
  }));
}
