import { bellOf, bellText, hasReportedEarnings, pastReports, type Bars, type EarnRow } from "@/lib/portfolio/engine";
import type { ReportedQuarter } from "../../supabase/functions/_shared/earningsFacts";
import type { ForwardEstimate } from "../../supabase/functions/_shared/forwardEstimates";

/** A short summary of one earnings report, for hovering its "E" on the chart. */
export interface SummaryLine { label: string; value: string; tone?: "up" | "down" }
export interface EarningsSummary { title: string; when: string; lines: SummaryLine[]; highlights?: string[]; source?: string }
export interface HistoricalEarningsReport { row: EarnRow & { epsSource?: string; revenueSource?: string }; verified: ReportedQuarter | null; highlights: string[]; forecasts?: ForwardEstimate[] }

const money = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(1)}M` : `${s}$${a.toFixed(0)}`;
};
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const toneOf = (v: number | null): SummaryLine["tone"] => (v == null || Math.abs(v) < 0.05 ? undefined : v > 0 ? "up" : "down");
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** One summary per reported earnings date: results vs what was expected, growth vs a year before, and how the stock reacted. */
export function earningsSummaries(rows: EarnRow[], bars: Bars | null, now = new Date()): Map<string, EarningsSummary> {
  const out = new Map<string, EarningsSummary>();
  const reported = rows.filter(hasReportedEarnings);
  for (const r of pastReports(reported, bars, now, 400)) {
    const lines: SummaryLine[] = [];
    if (r.epsActual != null) lines.push({ label: "Earnings per share", value: `${r.epsActual.toFixed(2)}${r.epsEstimate != null ? ` vs ${r.epsEstimate.toFixed(2)} expected` : ""}${r.epsSurprisePct != null ? ` (${pct(r.epsSurprisePct)})` : ""}`, tone: toneOf(r.epsSurprisePct) });
    if (r.revenueActual != null) lines.push({ label: "Revenue", value: `${money(r.revenueActual)}${r.revenueEstimate != null ? ` vs ${money(r.revenueEstimate)} expected` : ""}${r.revSurprisePct != null ? ` (${pct(r.revSurprisePct)})` : ""}`, tone: toneOf(r.revSurprisePct) });
    // the same quarter a year before
    const prior = r.quarter != null && r.year != null ? reported.find((x) => x.quarter === r.quarter && x.year === r.year! - 1) : undefined;
    const g = prior?.revenueActual && r.revenueActual != null && prior.revenueActual > 0 ? (r.revenueActual / prior.revenueActual - 1) * 100 : null;
    if (g != null) lines.push({ label: "Revenue growth", value: `${pct(g)} vs a year before`, tone: toneOf(g) });
    if (r.gapPct != null || r.dayPct != null) lines.push({ label: "Stock reaction", value: [r.gapPct != null ? `opened ${pct(r.gapPct)}` : null, r.dayPct != null ? `closed the day ${pct(r.dayPct)}` : null].filter(Boolean).join(", "), tone: toneOf(r.dayPct ?? r.gapPct) });
    out.set(r.date, {
      title: r.quarter != null && r.year != null ? `Q${r.quarter} ${r.year} results` : "Earnings report",
      when: `${DAY.format(new Date(`${r.date}T00:00:00Z`))} · ${bellText(bellOf(r.hour))}`,
      lines,
    });
  }
  return out;
}

export function historicalEarningsSummary(date: string, hour: string | null, bars: Bars, report?: HistoricalEarningsReport) {
  if (report?.row.date !== date) report = undefined;
  const row: EarnRow = { date,quarter:null,year:null,epsActual:null,epsEstimate:null,revenueActual:null,revenueEstimate:null,
    ...report?.row, hour:report?.row.hour ?? hour, verified:{reportDate:date} };
  const summary = earningsSummaries([row],bars).get(date);
  if (!summary || !report) return summary;
  const filing = report.verified?.reportDate === date ? report.verified : null;
  const sales = filing?.revenueComparison;
  const basis = sales?.basis === "adjusted" ? "Adjusted revenue" : "Reported revenue";
  const actual = sales?.current ?? filing?.revenue, prior = sales?.prior ?? filing?.priorRevenue;
  if (row.revenueActual == null && sales && sales.currency !== "USD")
    summary.lines.unshift({label:basis,value:new Intl.NumberFormat("en-US",{ style:"currency",currency:sales.currency,notation:"compact",maximumFractionDigits:2 }).format(sales.current)});
  if (actual != null && prior != null && prior > 0) {
    const change = (actual / prior - 1) * 100;
    summary.lines.push({label:`${basis} growth`,value:`${pct(change)} vs a year before`,tone:toneOf(change)});
  }
  const eps = filing?.epsPairs?.find(e => !e.source && e.basis === "reported diluted");
  if (row.epsActual == null && eps) summary.lines.unshift({label:`Diluted EPS per ${eps.unit}`,value:`${eps.current.toFixed(2)} ${eps.currency}`});
  const epsLine = summary.lines.find(line => line.label === "Earnings per share");
  if (epsLine && report.row.epsSource === "SEC filing") epsLine.label = "Reported diluted EPS";
  if (epsLine && filing?.dilutedEPS != null && row.epsActual != null && Math.abs(row.epsActual - filing.dilutedEPS) > 0.005) {
    epsLine.label = "Consensus-basis EPS";
    summary.lines.unshift({label:"Reported diluted EPS",value:filing.dilutedEPS.toFixed(2)});
  }
  for (const metric of ["eps","revenue"] as const) {
    if ((metric === "eps" ? row.epsEstimate : row.revenueEstimate) != null) continue;
    const snapshot = report.forecasts?.find(entry => entry.observedOn < date && entry.values[metric] != null);
    const estimate = snapshot?.values[metric];
    if (snapshot && estimate != null) summary.lines.push({label:metric === "eps" ? "Analyst EPS estimate" : "Analyst revenue estimate",
      value:`${metric === "eps" ? estimate.toFixed(3) : money(estimate)} · ${snapshot.source}`});
  }
  if (filing?.end && row.quarter == null) summary.title = `Quarter ended ${DAY.format(new Date(filing.end + "T00:00:00Z"))}`;
  const sources = new Set([report.row.epsSource, report.row.revenueSource].filter(source => source && source !== "SEC filing"));
  if (filing) sources.add("SEC-filed earnings release");
  return {...summary,highlights:report.highlights,source:[...sources].join(" · ") || undefined};
}
