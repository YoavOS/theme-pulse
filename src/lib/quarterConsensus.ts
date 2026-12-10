import type { ForwardEstimate, GuidanceEstimate } from "../../supabase/functions/_shared/forwardEstimates";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { StatementPeriod } from "../../supabase/functions/_shared/financialStatements";
import { classifySurprise, type ConsensusAmounts, type ConsensusMetric } from "../../supabase/functions/_shared/earningsConsensus";
import { earningsSession } from "../../supabase/functions/_shared/earningsTiming";
import { nyNow } from "../../supabase/functions/_shared/usMarketDates";

export type QuarterReport = {
  date: string;
  fiscalEnd?: string;
  hour?: string | null;
  fiscalOnly?: boolean;
  periodEnd?: string | null;
  forecast?: ForwardEstimate;
  guidance?: GuidanceEstimate[];
  filingAnchor?: string;
  year?: number | null;
  quarter?: number | null;
  reportTime?: "BMO" | "AMC" | "DMH" | null;
  consensus?: ConsensusAmounts;
  verified?: { end?: string; reportDate?: string | null } | null;
};
const DAY = 86400_000;
const days = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / DAY;
const hasActual = (row: QuarterReport) => row.verified?.reportDate === row.date ||
  row.consensus?.eps.actual != null || row.consensus?.revenue.actual != null;
export const quarterReportTime = (report: QuarterReport) => report.reportTime ?? earningsSession(report.hour);

export function quarterConsensusOptions(symbol: string, activeReport?: string) {
  return queryOptions<QuarterReport[]>({
    queryKey: ["quarter-consensus", symbol],
    staleTime: 120_000, gcTime: 15 * 60_000, retry:false,
    refetchOnWindowFocus:false,
    refetchInterval: query => {
      const today = nyNow().date;
      const rows = query.state.data ?? [];
      const candidate = activeReport ? rows.find(row => row.date === activeReport) : rows.find(row => Math.abs(days(row.date, today)) <= 1);
      const date = activeReport ?? candidate?.date;
      if (!date || days(today, date) < 0 || days(today, date) > 1) return false;
      const amounts = candidate?.consensus;
      if (amounts && amounts.eps.actual != null && amounts.revenue.actual != null) return false;
      return 45_000;
    },
    queryFn: async ({signal}): Promise<QuarterReport[]> => {
      const current = activeReport && Math.abs(days(activeReport, nyNow().date)) <= 1;
      const [history, calendar] = await Promise.all([
        supabase.functions.invoke("portfolio-live", {
          body:{symbols:[symbol], parts:["earnings","quarterly-consensus"], force:true}, signal,
        }),
        current ? supabase.functions.invoke("earnings-calendar", {
          body:{date:activeReport, universe:[symbol]}, signal,
        }).catch(() => null) : null,
      ]);
      const reportRows = history.data?.earnings?.[symbol]?.rows;
      const fiscal = history.data?.quarterlyConsensus?.[symbol];
      const epsHistory: QuarterReport[] = Array.isArray(fiscal) ? fiscal.map(({year,quarter,estimate,actual,end}) => ({
        date:"fiscal-" + year + "-" + quarter, year, quarter, fiscalEnd:end, fiscalOnly:true,
        consensus:{source:"Finnhub quarterly EPS history",eps:{estimate,actual},revenue:{estimate:null,actual:null}},
      })) : [];
      const forward = history.data?.forwardEstimates?.[symbol];
      const forecasts: QuarterReport[] = Array.isArray(forward) ? (forward as ForwardEstimate[]).map(forecast => ({
        date:"forecast-" + forecast.source + "-" + forecast.end + "-" + forecast.observedOn, fiscalOnly:true, forecast,
      })) : [];
      const guidance = history.data?.issuerGuidance?.[symbol];
      if (Array.isArray(guidance) && guidance.length) forecasts.push({date:"issuer-guidance",fiscalOnly:true,guidance});
      const rows: QuarterReport[] | null = Array.isArray(reportRows) ? [...reportRows,...epsHistory,...forecasts] : null;
      const selected = calendar?.data?.rows?.find((row: QuarterReport) => row.date === activeReport);
      if (history.error || !Array.isArray(rows)) {
        if (selected) return [selected,...forecasts];
        if (forecasts.length) return forecasts;
        throw new Error("Consensus history unavailable");
      }
      if (!selected) return rows;
      const index = rows.findIndex((row: QuarterReport) => row.date === selected.date);
      if (index < 0) return [...rows,selected];
      return rows.map((row: QuarterReport,i:number) => i === index ? mergeSameReport(selected,row) : row);
    },
  });
}

function mergeSameReport(primary: QuarterReport, fallback?: QuarterReport): QuarterReport {
  if (!fallback) return primary;
  const weight = (value: {actual:number|null;estimate:number|null}) =>
    Number(value.estimate != null) + 2 * Number(value.actual != null);
  const pick = (metric: ConsensusMetric) => {
    const a = primary.consensus?.[metric], b = fallback.consensus?.[metric];
    return b && (!a || weight(b) > weight(a)) ? b : a ?? {actual:null,estimate:null};
  };
  // Each metric retains the estimate and result from a single provider.
  return {...fallback,...primary, verified:primary.verified ?? fallback.verified, fiscalOnly:primary.fiscalOnly, filingAnchor:primary.filingAnchor,
    consensus:{eps:pick("eps"),revenue:pick("revenue"),
      source:primary.consensus?.source === fallback.consensus?.source ? primary.consensus?.source ?? "Market consensus providers" : "Market consensus providers"}};
}
export type ChartQuarter = {
  id: string; end: string | null; period: StatementPeriod | null;
  report?: QuarterReport; forecasts?: ForwardEstimate[]; guidance?: GuidanceEstimate[];
};
export function chartQuarters(periods: StatementPeriod[], reports: QuarterReport[], active?: QuarterReport) {
  let quarters: ChartQuarter[] = periods.filter(p => p.kind === "quarter")
    .sort((a,b) => a.end.localeCompare(b.end)).map(period => ({id:period.id, end:period.end, period}));
  const scope = new Map(reports.map(report => [report.date, report]));
  if (active) scope.set(active.date, mergeSameReport(scope.get(active.date) ?? active,active));
  const claims = new Map<ChartQuarter, QuarterReport[]>();
  for (const report of scope.values()) {
    if (report.fiscalOnly || !hasActual(report)) continue;
    const exact = (report.verified?.reportDate === report.date && report.verified.end) || report.periodEnd;
    const matches = quarters.filter(q => exact ? q.end === exact :
      q.end && q.period?.filed && days(report.date,q.end) >= 0 && days(report.date,q.end) <= 110 &&
      days(q.period.filed,report.date) >= -2 && days(q.period.filed,report.date) <= 14);
    if (matches.length === 1) {
      const match = matches[0];
      claims.set(match,[...(claims.get(match) ?? []),report]);
    }
  }
  for (const [quarter, events] of claims) {
    const verified = events.filter(event => event.verified?.end === quarter.end && event.verified.reportDate === event.date);
    if (verified.length === 1) quarter.report = verified[0];
    else if (events.length === 1) quarter.report = events[0];
  }
  // Vendor "period" can be a calendar-quarter label for an off-calendar issuer.
  // Anchor fiscal year/quarter to a matched filed quarter, then require a unique
  // chronological slot to prevent carrying estimates into a different period.
  const sequence = (report?: QuarterReport) => report?.year != null && report.quarter != null
    ? report.year * 4 + report.quarter : null;
  const anchors = quarters.filter(q => q.end && sequence(q.report) != null);
  for (const report of reports.filter(row => row.fiscalOnly)) {
    const fiscalIndex = sequence(report);
    if (fiscalIndex == null || (!report.fiscalEnd && !anchors.length)) continue;
    const matches = quarters.filter(q => q.end && (report.fiscalEnd ? q.end === report.fiscalEnd : anchors.every(anchor => {
      const delta = fiscalIndex - sequence(anchor.report)!;
      return Math.abs(delta) <= 8 && Math.abs(days(q.end!,anchor.end!) - delta*91.3) <= (delta === 0 ? 0 : 17);
    })));
    if (matches.length !== 1) continue;
    const q = matches[0];
    if (q.report) q.report = mergeSameReport(q.report,report);
    else q.report = {...report, filingAnchor:q.period?.filed ?? undefined};
  }
  if (active) {
    const matched = quarters.find(q => q.report?.date === active.date);
    const cutoff = matched?.end ?? (active.verified?.reportDate === active.date ? active.verified.end : null);
    quarters = quarters.filter(q => q.end && (cutoff ? q.end <= cutoff
      : q.end <= active.date && (!q.period?.filed || q.period.filed <= active.date)));
  }
  const today = nyNow().date;
  const estimates = reports.flatMap(row => row.forecast ? [row.forecast] : [])
    .filter(estimate => estimate.observedOn <= today).sort((a,b) => b.observedOn.localeCompare(a.observedOn));
  const current = active ? scope.get(active.date) : [...scope.values()].filter(q => !hasActual(q) && days(q.date,today) >= -1 && days(q.date,today) <= 120)
    .sort((a,b) => a.date.localeCompare(b.date))[0];
  if (current && !quarters.some(q => q.report?.date === current.date)) {
    const verifiedEnd = (current.verified?.reportDate === current.date && current.verified.end) || current.periodEnd || null;
    const latest = quarters.at(-1)?.end;
    const hasForecast = current.consensus?.eps.estimate != null || current.consensus?.revenue.estimate != null ||
      estimates.some(estimate => (!latest || days(estimate.end,latest) >= 63 && days(estimate.end,latest) <= 122) &&
        days(current.date,estimate.end) >= 0 && days(current.date,estimate.end) <= 100);
    if ((active || hasForecast) && (!latest || (verifiedEnd && verifiedEnd > latest) || (!verifiedEnd && days(current.date, latest) >= 0))) {
      quarters.push({id:"report-" + current.date,end:verifiedEnd,period:null,report:current});
    }
  }
  if (!active && !current) {
    const lastEnd = quarters.at(-1)?.end;
    if (lastEnd) {
      const next = estimates.filter(estimate => days(estimate.end,lastEnd) >= 63 && days(estimate.end,lastEnd) <= 122 && days(today,estimate.end) <= 100);
      if (next.length && new Set(next.map(estimate => estimate.end)).size === 1)
        quarters.push({id:"forecast-" + next[0].end,end:next[0].end,period:null,forecasts:next});
    }
  }
  const guidance = reports.flatMap(row => row.guidance ?? []).sort((a,b) => b.observedOn.localeCompare(a.observedOn));
  for (const quarter of quarters) {
    const report = quarter.report;
    const cutoff = report && !report.fiscalOnly ? report.date : quarter.period?.filed;
    if (!cutoff) continue;
    const fiscalIndex = sequence(report);
    const inferred = quarter.end ? anchors.flatMap(anchor => {
      const span = days(quarter.end!,anchor.end!);
      const delta = Math.round(span / 91.3);
      return Math.abs(delta) <= 8 && Math.abs(span - delta * 91.3) <= 17 ? [sequence(anchor.report)! + delta] : [];
    }) : [];
    const identity = fiscalIndex ?? (inferred.length && new Set(inferred).size === 1 ? inferred[0] : null);
    if (identity != null && inferred.every(index => index === identity)) {
      const available = guidance.filter(row => row.year * 4 + row.quarter === identity &&
        row.observedOn <= today && row.observedOn < cutoff && days(cutoff,row.observedOn) <= 215);
      quarter.guidance = available.filter((row,index) => !available.slice(0,index).some(other =>
        other.field === row.field && other.observedOn === row.observedOn && other.low === row.low && other.high === row.high))
        .filter((row,_,all) => !all.some(other => other !== row && other.field === row.field && other.observedOn === row.observedOn));
    }
    const usable = estimates.filter(estimate => estimate.observedOn <= today && (estimate.observedOn < cutoff ||
      (!quarter.period && estimate.observedOn === cutoff && report && !hasActual(report))));
    if (quarter.end) {
      quarter.forecasts = usable.filter(estimate => estimate.end === quarter.end);
    } else if (report) {
      const latest = quarters.filter(q => q.period).at(-1)?.end;
      if (!latest) continue;
      const candidates = usable.filter(estimate => days(estimate.end,latest) >= 63 && days(estimate.end,latest) <= 122 &&
        days(report.date,estimate.end) >= 0 && days(report.date,estimate.end) <= 100);
      if (new Set(candidates.map(estimate => estimate.end)).size === 1) {
        quarter.forecasts = candidates;
        quarter.end = candidates[0].end;
      }
    }
  }
  return quarters;
}

export function listedQuarterEstimate(field: keyof StatementPeriod, quarter: ChartQuarter) {
  const metric = field === "dilutedEPS" ? "eps" : field === "revenue" || field === "net" ||
    field === "operating" || field === "ocf" || field === "sbc" ? field : null;
  if (metric) {
    for (const forecast of quarter.forecasts ?? []) {
      const estimate = forecast.values[metric];
      if (estimate != null) return {estimate,source:forecast.source,observedOn:forecast.observedOn, guidance:null};
    }
  }
  const guidance = quarter.guidance?.find(row => row.field === field);
  return guidance ? {estimate:guidance.estimate,source:"Equibles",observedOn:guidance.observedOn,guidance} : null;
}

export function quarterSurprise(field: keyof StatementPeriod, report?: QuarterReport) {
  const metric: ConsensusMetric | null = field === "revenue" ? "revenue" : field === "dilutedEPS" ? "eps" : null;
  const values = metric && report?.consensus?.[metric];
  if (!metric || !values || !report) return null;
  const state = classifySurprise(metric, values);
  const outcome = state ?? (values.actual != null ? {status:"reported" as const,difference:null,percent:null} : null);
  return outcome ? {...outcome, ...values, metric, report, source:values.source ?? report.consensus?.source} : null;
}

export function quarterBaseline(field: keyof StatementPeriod, quarter: ChartQuarter, periods: StatementPeriod[], today = nyNow().date) {
  const eventDate = quarter.report?.fiscalOnly ? null : quarter.report?.date;
  const releaseDate = eventDate ?? quarter.period?.filed;
  if (!releaseDate) return null;
  const cutoff = releaseDate < today ? releaseDate : today;
  const target = quarter.end ?? releaseDate;
  // Compare only earlier fiscal periods with a known filing before the target
  // was reported. Limit the window so missing history cannot yield a stale baseline.
  const values = periods.filter(period => period.kind === "quarter" && period.end < target &&
    days(target, period.end) <= 460 && period.filed && period.filed < cutoff &&
    (!period.fieldSources?.[field] || (period.fieldSources[field].filed ?? cutoff) < cutoff))
    .sort((a,b) => b.end.localeCompare(a.end))
    .flatMap(period => {
      const value = period[field];
      return typeof value === "number" && Number.isFinite(value) ? [value] : [];
    })
    .slice(0,4)
    .sort((a,b) => a-b);
  if (values.length < 2) return null;
  const middle = Math.floor(values.length / 2);
  const estimate = values.length % 2 ? values[middle] : (values[middle-1] + values[middle]) / 2;
  return {estimate, count:values.length};
}
