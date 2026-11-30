import type { EarningsRelease } from "./earningsRelease.ts";
import { consecutiveQuarters, type CompanyHistory, type QuarterRow } from "./lensMetrics.ts";
export interface StatementPeriod {
  fieldSources?: QuarterRow["fieldSources"];
  sourceUrl?: string; filed?: string | null; dilutedEPS?: number | null;
  id: string; end: string; kind: "ttm" | "quarter"; revenue: number | null; cost: number | null; gross: number | null;
  operating: number | null; net: number | null; tax: number | null; rnd: number | null; sga: number | null;
  ocf: number | null; capex: number | null; sbc: number | null; shares: number | null;
  /** Bank income statement lines (null for other companies). */
  restaurantCosts?: number | null;
  nii?: number | null; nonii?: number | null; nonIntExp?: number | null; provision?: number | null; pretax?: number | null;
}
const fields = { revenue:"revenue", cost:"costOfRevenue", gross:"grossProfit", restaurantCosts:"restaurantCosts", operating:"operatingIncome", net:"netIncome", tax:"tax", rnd:"rnd", sga:"sga", ocf:"ocf", capex:"capex", sbc:"sbc", nii:"netInterestIncome", nonii:"noninterestIncome", nonIntExp:"noninterestExpense", provision:"provision", pretax:"pretax" } as const;
export function statements(h: CompanyHistory): StatementPeriod[] {
  const build = (qs: QuarterRow[], kind: "ttm" | "quarter"): StatementPeriod => {
    const row: any = { id: kind + ":" + qs[0].end, end: qs[0].end, kind, shares: qs[0].shares };
    if (kind === "quarter") {
      row.dilutedEPS = qs[0].dilutedEPS ?? null;
      row.sourceUrl = qs[0].sourceUrl;
      row.filed = qs[0].filed;
      const sources = qs[0].fieldSources;
      if (sources && Object.keys(sources).length) row.fieldSources = Object.fromEntries(Object.entries(fields)
        .filter(([,field])=>sources[field]).map(([key,field])=>[key,sources[field]]));
    }
    for (const [key, field] of Object.entries(fields)) {
      const xs = qs.map(q => q.flow[field as keyof QuarterRow["flow"]]);
      row[key] = xs.every(x => typeof x === "number" && Number.isFinite(x)) ? (xs as number[]).reduce((a,b)=>a+b,0) : null;
    }
    // Accounting identity; retain unknown when neither side is reported.
    if (row.cost === null && row.revenue !== null && row.gross !== null) row.cost = row.revenue-row.gross;
    return row;
  };
  const out = h.quarters.map(q=>build([q],"quarter"));
  if (h.quarters.length >= 4) {
    const qs=h.quarters.slice(0,4);
    if(consecutiveQuarters(qs)) out.unshift(build(qs,"ttm"));
  }
  return out;
}

// An issuer often reports cash only year to date. Subtract completed quarters
// from the same fiscal year rather than plotting a cumulative total as Q2/Q3.
export function releaseQuarterCash(quarter: NonNullable<EarningsRelease["quarter"]>, history: CompanyHistory, filed: string) {
  const cumulative = quarter.cashYtd;
  if (!cumulative) return quarter;
  const required = cumulative.months / 3 - 1;
  const previous = history.quarters.filter(row=>row.end<quarter.end).sort((a,b)=>b.end.localeCompare(a.end)).slice(0,required);
  const previousYearEnd = history.annual.filter(row=>row.end<quarter.end).map(row=>row.end).sort().at(-1);
  const dates = [quarter.end,...previous.map(row=>row.end),previousYearEnd];
  if (previous.length !== required || !previousYearEnd || dates.slice(1).some((end,i)=>{
    const gap = (Date.parse(dates[i]!) - Date.parse(end!))/86400_000;
    return gap<75 || gap>105;
  })) return quarter;
  const result = {...quarter};
  const derived = [...(quarter.cashDerived ?? [])];
  for (const field of ["ocf","capex","sbc"] as const) {
    const cumulativeValue = cumulative[field];
    if (result[field] != null || cumulativeValue == null) continue;
    const values = previous.map(row=>row.flow[field]);
    if (previous.some(row=>!row.filed || row.filed>filed || (row.fieldSources?.[field] && (!row.fieldSources[field].filed || row.fieldSources[field].filed!>filed))) ||
      !values.every((value):value is number=>typeof value==="number" && Number.isFinite(value))) continue;
    const amount = cumulativeValue - values.reduce((sum,value)=>sum+value,0);
    if (field === "ocf" || amount >= 0) {result[field] = amount; derived.push(field);}
  }
  return derived.length ? {...result,cashDerived:derived} : result;
}
