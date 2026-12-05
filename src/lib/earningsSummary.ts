import { bellOf, bellText, hasReportedEarnings, pastReports, type Bars, type EarnRow } from "@/lib/portfolio/engine";

/** A short summary of one earnings report, for hovering its "E" on the chart. */
export interface SummaryLine { label: string; value: string; tone?: "up" | "down" }
export interface EarningsSummary { title: string; when: string; lines: SummaryLine[] }

const money = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(0)}M` : `${s}$${a.toFixed(0)}`;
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
