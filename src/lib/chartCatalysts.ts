import { isTradingDay, marketCloseMinutes, nextTradingDay, nyNow } from "../../supabase/functions/_shared/usMarketDates";
import { filingIdentity, type FilingEvent } from "../../supabase/functions/_shared/smartParse";
import { hasReportedEarnings, type EarnRow, type NewsItem } from "@/lib/portfolio/engine";
import { indexOfDate } from "@/lib/proChart";

import { catalystMentions as mentions, analystCoverage, analystPriceTarget, categories, earnings, isResultsPreview, newsCatalyst, speculation } from "../../supabase/functions/_shared/chartNewsSignals";

const filingOnly = { label:"Issuer filing", color:"#aeb6cb" } as const;
const cashUpdate = { label:"Cash update", color:"#ebba66" } as const;
/** A results release in a filing's own words ("Third Quarter 2026 Results", "Q3 financial results", "first half results"). */
const resultsRelease = /\b(?:(?:first|second|third|fourth|q[1-4]|full[- ]year|fiscal(?: year)?|half[- ]year|first half|second half|interim|annual|quarter(?:ly)?)\b.{0,40}\b(?:results|earnings)|\b(?:results|earnings)\b.{0,30}\b(?:quarter|half[- ]year|first half|second half|full[- ]year|fiscal year|q[1-4])|(?:financial|operating) results|results of operations|quarterly earnings)\b/i;

export type ChartCatalyst = {
  date: string; kind: string; color: string; title: string; detail?: string; source: string; url?: string;
  timing?: "After the close" | "Before the open"; priority: number;
  related?: { title: string; source: string; url?: string; kind: string }[];
};

export function catalystRank(event: ChartCatalyst) {
  if (event.kind === filingOnly.label) return 0;
  if (event.kind === "Contract / partnership" || event.kind === "Deal" || event.kind === "Clinical / regulatory") return 3;
  if (event.kind === "Analyst" && catalystLabel(event) !== "Analyst coverage") return 2.5;
  return event.kind === "Earnings" ? 1 : 2;
}

/** Recheck saved news against current rules as well as newly fetched headlines. */
export function isChartCatalyst(event: ChartCatalyst) {
  if (!catalystRank(event)) return false;
  if (event.priority === 3) return newsCatalyst(event.title)?.label === event.kind;
  return !speculation.test(event.title);
}

const ratingChange = /\b(upgrad(?:es?|ed)|downgrad(?:es?|ed))\b\s*(.*?)\s*\bto\s+(strong buy|strong sell|market perform|sector perform|equal[- ]weight|overweight|underweight|outperform|underperform|neutral|buy|hold|sell)\b/i;

export function catalystLabel(event: ChartCatalyst) {
  if (event.kind !== "Analyst") return event.kind;
  if (/\bupgrad(?:es?|ed)\b/i.test(event.title)) return "Analyst upgrade";
  if (/\bdowngrad(?:es?|ed)\b/i.test(event.title)) return "Analyst downgrade";
  if (!analystCoverage.test(event.title) && analystPriceTarget.test(event.title)) return "Analyst price target";
  return "Analyst coverage";
}

const targetTerm = String.raw`\b(?:price target|target price|price objective)\b`;
const currency = "(?:US\\$|C\\$|CA\\$|A\\$|AU\\$|HK\\$|USD|CAD|AUD|EUR|GBP|GBp|HKD|JPY|CHF|[$€£¥])";
const targetAmount = String.raw`((?:` + currency + String.raw`\s*)?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:USD|CAD|AUD|EUR|GBP|GBp|HKD|JPY|CHF|pence|p)\b)?)(?!\d|\.\d|,\d|\s*%)`;
const fromThenTo = new RegExp(targetTerm + String.raw`\s+from\s+` + targetAmount + String.raw`\s+to\s+` + targetAmount,"i");
const targetAfter = new RegExp(targetTerm + String.raw`\s*(?:\b(?:raised|cut|lowered|boosted|increased|reduced|set|held|maintained)\s+)?(?:\b(?:of|to|at|is|remains)\b\s*)?[:=]?\s*` + targetAmount +
  String.raw`(?:\s*(?:,?\s+from|\(\s*from)\s+` + targetAmount + ")?","i");
const moneyBefore = "(" + currency + String.raw`\s*\d+(?:,\d{3})*(?:\.\d+)?` + ")";
const targetBefore = new RegExp(moneyBefore + String.raw`\s+(?:new\s+)?` + targetTerm,"i");

export function catalystPriceTarget(event: ChartCatalyst): { current: string; previous?: string } | null {
  if (event.kind !== "Analyst") return null;
  for (const text of [event.title,event.detail]) {
    if (!text) continue;
    const change = fromThenTo.exec(text);
    if (change) return {current:change[2],previous:change[1]};
    const target = targetAfter.exec(text);
    if (target) return {current:target[1],previous:target[2]};
    const leading = targetBefore.exec(text);
    if (leading) return {current:leading[1]};
  }
  return null;
}

function analystChangeKey(event: ChartCatalyst) {
  const match = ratingChange.exec(event.title);
  if (!match || !match[2].trim() || !match.index || match.index > 55) return null;
  const firm = event.title.slice(0, match.index).trim().toLowerCase();
  if (/[,:;]/.test(firm) || /\b(?:on|after|as)\b/.test(firm)) return null;
  return [firm, match[1].toLowerCase().slice(0, 2), match[3].toLowerCase()].join("|");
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
export { catalystMentions as mentions } from "../../supabase/functions/_shared/chartNewsSignals";
const STOP = new Set(["about", "after", "with", "from", "that", "this", "announces", "announce", "completes", "reports", "report", "shares", "stock", "company", "inc", "corp", "holdings", "signs", "signed", "wins", "awarded", "secures", "major"]);
const headlineWords = (event: ChartCatalyst) => {
  const suffix = " - " + event.source;
  const title = event.title.endsWith(suffix) ? event.title.slice(0, -suffix.length) : event.title;
  return title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
};

function headlineQuarter(title: string) {
  return title.match(/\bq([1-4])\b/i)?.[1] ??
    ({first:"1",second:"2",third:"3",fourth:"4"} as Record<string,string>)[title.match(/\b(first|second|third|fourth) quarter\b/i)?.[1].toLowerCase() ?? ""];
}

function releasePeriod(title: string) {
  const year = title.match(/\b20\d{2}\b/)?.[0];
  const quarter = headlineQuarter(title);
  return year && quarter ? `${year}:${quarter}:${/\bpreliminary\b/i.test(title)}` : undefined;
}

function isOldQuarterRecap(title: string, date: string, reports: EarnRow[]) {
  if (!/\b(?:results|earnings)\b/i.test(title)) return false;
  const quarter = Number(headlineQuarter(title));
  if (!quarter) return false;
  const year = Number(title.match(/\b20\d{2}\b/)?.[0]);
  const closest = reports.reduce((age, report) => {
    if (report.quarter !== quarter || (year && report.year !== year)) return age;
    const published = report.verified?.reportDate ?? report.date;
    const distance = (Date.parse(date) - Date.parse(published)) / 864e5;
    return distance >= 0 ? Math.min(age,distance) : distance > -7 ? 0 : age;
  },Infinity);
  // A dated calendar match anchors this quarter. With no year in the headline, older cycles cannot identify it.
  return closest > 35 && Number.isFinite(closest) && (year > 0 || closest < 210);
}

function sameAnnouncement(a: ChartCatalyst, b: ChartCatalyst) {
  const gap = Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 864e5;
  if (gap > 7) return false;
  if (a.url && a.priority === 2 && b.priority === 2 && filingIdentity(a.url) === filingIdentity(b.url)) return true;
  if (a.url && a.url === b.url && a.title === b.title) return true;
  if (a.kind !== b.kind) return false;
  if (gap <= 2 && a.kind === "Analyst") {
    const firmChange = analystChangeKey(a);
    if (firmChange && firmChange === analystChangeKey(b)) return true;
  }
  if (a.kind === earnings.label) {
    if (gap === 0) return true;
    const periods = (e: ChartCatalyst) => [e.title,e.detail ?? "",...(e.related ?? []).map(item => item.title)].map(releasePeriod).filter(Boolean);
    const first = periods(a), second = periods(b);
    if (first.some(period => second.includes(period))) return true;
  }
  const aw = headlineWords(a), bw = headlineWords(b);
  if (aw.join(" ") === bw.join(" ")) return true;
  if (a.kind === "Product" && gap <= 3 && /\bintegration\b/i.test(a.title) && /\bintegration\b/i.test(b.title)) {
    const terms = (words: string[]) => new Set(words.filter(word => /^\d/.test(word) ||
      (word.length >= 3 && !STOP.has(word) && !/^(?:and|the|launch\w*|integration)$/.test(word))));
    const first = terms(aw), second = terms(bw);
    const numbers = (words: Set<string>) => [...words].filter(word => /^\d/.test(word)).sort().join(" ");
    const shared = [...first].filter(word => second.has(word)).length;
    if (numbers(first) === numbers(second) && shared >= 5 &&
      shared >= Math.min(first.size,second.size) * 0.7 && shared >= Math.max(first.size,second.size) * 0.6) return true;
  }
  if (gap > 1 || (a.priority !== 3 && b.priority !== 3)) return false;
  // Check both directions. Shared boilerplate alone cannot match two different deals or price targets.
  const meaningful = (words: string[]) => [...new Set(words.filter(w => (w.length >= 3 || /^\d/.test(w)) && !STOP.has(w)))].sort().join(" ");
  const key = meaningful(aw);
  return key.split(" ").length >= 3 && key === meaningful(bw);
}

function sourceRank(event: ChartCatalyst) {
  if (event.priority === 1) return 4;
  if (event.priority !== 2) return 2;
  if (event.kind === earnings.label) return 5;
  if (event.kind === cashUpdate.label || event.kind === filingOnly.label) return 2;
  return 3;
}

function mergeAnnouncement(a: ChartCatalyst, b: ChartCatalyst): ChartCatalyst {
  const [main, extra] = sourceRank(a) >= sourceRank(b) ? [a, b] : [b, a];
  const related = [...(main.related ?? []), { title: extra.detail || extra.title, source: extra.source, url: extra.url, kind: extra.kind }, ...(extra.related ?? [])];
  const usableHeadline = main.kind === earnings.label && main.priority === 2 && extra.priority === 3 &&
    !newsCatalyst(main.title) && newsCatalyst(extra.title)?.label === earnings.label;
  const dated = main.kind === earnings.label && main.date > extra.date ? extra : main;
  return { ...main, date:dated.date, title:usableHeadline ? extra.title : main.title,
    timing:dated.timing ?? (main.date === extra.date ? extra.timing : undefined),
    related: related.filter((source, index) => (source.title !== main.title || source.url !== main.url) && related.findIndex(item =>
      item.title === source.title && item.url === source.url && item.kind === source.kind) === index) };
}

export function chartCatalysts(news: NewsItem[], filings: FilingEvent[], reports: EarnRow[], subject?: { symbol: string; company?: string | null }): ChartCatalyst[] {
  const about = mentions(subject);
  const reportedQuarters = reports.filter(hasReportedEarnings);
  const events: ChartCatalyst[] = [];
  // the same filing can arrive from more than one source (recent events and a history scan)
  const once = new Set<string>();
  const cashOnly = (text: string) => /\bcash (?:and cash equivalents|position|balance|reserves)\b/i.test(text) && !resultsRelease.test(text);
  const cashFilings = new Set(filings.filter(f => f.category === "earnings_and_performance" && cashOnly(f.text ?? "")).map(f => filingIdentity(f.url)).filter(Boolean));
  for (const filing of filings) {
    const id = `${filing.date}|${filing.url ?? ""}|${filing.category}|${filing.text ?? ""}`;
    if (once.has(id)) continue;
    once.add(id);
    const classification = [filing.category,filing.detail].filter(Boolean).join(" ").replace(/_/g," ");
    const detail = clean(filing.text ?? "");
    const reported = (/earnings and performance|results of operations|quarterly earnings/i.test(classification) ||
      (resultsRelease.test(detail) && !isResultsPreview(detail) && !/\b(?:meeting|vot(?:e|es|ing)|election|trial|study|topline)\b/i.test(detail))) &&
      !/nav per share/i.test(classification);
    const type = reported && (cashOnly(detail) || (!detail && cashFilings.has(filingIdentity(filing.url)))) ? cashUpdate
      : reported ? earnings : categories.find(c => c.match.test(classification))
      ?? (filing.form === "6-K" ? newsCatalyst(detail) : null) ?? (filing.form ? filingOnly : null);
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
    if (type.label === "Analyst") {
      const rating = ratingChange.exec(title);
      if (!rating) {
        const target = analystPriceTarget.exec(title);
        const subject = target?.[0].match(/^\S+\s+(.+?)\s+price target\b/i)?.[1]
          .replace(/['’]s$|\b(?:the|its|their|street|consensus)\b/gi,"").trim();
        const subjectHeadline = title.split(/[;!?]|\s+(?:as|after|following)\s+/i,1)[0];
        if (subject ? !about(subject) : !about(subjectHeadline)) continue;
      }
      if (rating?.[2].trim() && !about(rating[2])) continue;
      const to = title.search(/\b(?:after|as|on)\b/i);
      if (rating && !rating[2].trim() && to >= 0 && to < rating.index && !about(title.slice(0, to))) continue;
    }
    const when = nyNow(new Date(item.time * 1000));
    if ((type.label === "Earnings" || type.label === "Guidance") && isOldQuarterRecap(title,when.date,reportedQuarters)) continue;
    const timing = marketTiming(when.date,when.mins);
    const event: ChartCatalyst = { date:when.date, kind:type.label, color:type.color, title, detail:item.summary ? clean(item.summary) : undefined,
      source:item.source || "Company news", url:link(item.url), timing, priority:3 };
    const label = catalystLabel(event);
    if (label === "Analyst upgrade") event.color = "#60a5fa";
    if (label === "Analyst downgrade") event.color = "#f472b6";
    events.push(event);
  }
  for (const report of reportedQuarters) {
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
  const kept: ChartCatalyst[] = [];
  for (const event of events.sort((a,b) => a.date.localeCompare(b.date) || sourceRank(b) - sourceRank(a))) {
    const prior = kept.findIndex(candidate => sameAnnouncement(candidate, event));
    if (prior === -1) kept.push(event);
    else kept[prior] = mergeAnnouncement(kept[prior], event);
  }
  return kept.sort((a,b) => a.date.localeCompare(b.date));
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

/** Merge hits that would overlap on screen while keeping every candle and report accessible. */
export function groupCatalystPositions(anchors: { x: number; index: number; events: ChartCatalyst[] }[], spacing: number) {
  const groups: { x: number; indices: number[]; events: ChartCatalyst[] }[] = [];
  for (const anchor of [...anchors].sort((a,b) => a.x - b.x)) {
    const last = groups.at(-1);
    if (last && anchor.x - last.x < spacing) {
      last.indices.push(anchor.index);
      last.events.push(...anchor.events);
    } else groups.push({x:anchor.x,indices:[anchor.index],events:[...anchor.events]});
  }
  return groups;
}
