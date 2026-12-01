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
const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function withTrailingStatement(quarters: StatementPeriod[]): StatementPeriod[] {
  const recent = quarters.slice(0,4);
  if (recent.length < 4 || !consecutiveQuarters(recent)) return quarters;
  const first = recent[0];
  const trailing = { id:"ttm:" + first.end, end:first.end, kind:"ttm", shares:first.shares } as StatementPeriod;
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const values = recent.map(row=>row[key]);
    trailing[key] = values.every(amount) ? values.reduce((sum, value)=>sum+value,0) : null;
  }
  return [trailing,...quarters];
}

export function statements(h: CompanyHistory): StatementPeriod[] {
  const quarters = h.quarters.map(q => {
    const row = {
      id:"quarter:"+q.end, end:q.end, kind:"quarter", filed:q.filed, sourceUrl:q.sourceUrl,
      shares:q.shares, dilutedEPS:q.dilutedEPS ?? null,
    } as StatementPeriod;
    if (q.fieldSources) row.fieldSources = Object.fromEntries(Object.entries(fields)
      .filter(([,field])=>q.fieldSources?.[field]).map(([key,field])=>[key,q.fieldSources![field]]));
    for (const [key, field] of Object.entries(fields) as [keyof typeof fields, keyof QuarterRow["flow"]][]) {
      const value = q.flow[field];
      row[key] = amount(value) ? value : null;
    }
    if (row.cost === null && row.revenue !== null && row.gross !== null) row.cost = row.revenue-row.gross;
    return row;
  });
  return withTrailingStatement(quarters);
}

export function mergeStatementRelease(periods: StatementPeriod[], release: NonNullable<EarningsRelease["quarter"]>, source: { url:string; filed:string }): StatementPeriod[] {
  const quarters = periods.filter(row=>row.kind==="quarter");
  const index = quarters.findIndex(row=>row.end===release.end);
  if (index < 0 && release.end <= (quarters[0]?.end ?? "")) return periods;

  const reported = {
    revenue:release.revenue, net:release.netIncome, operating:release.operatingIncome,
    cost:release.cost, gross:release.gross, rnd:release.rnd, sga:release.sga, tax:release.tax,
    dilutedEPS:release.dilutedEPS, ocf:release.ocf, capex:release.capex, sbc:release.sbc,
  };
  const existing = quarters[index];
  // Releases may present a different revenue or profit basis. Keep filing data
  // whole and only supplement it when the comparable income totals agree.
  const comparable = (filing:number|null, value:number) => filing === null ||
    Math.abs(filing-value) <= Math.max(1000, Math.min(500_000, Math.abs(filing)*0.005));
  if (existing && (!comparable(existing.revenue,release.revenue) || !comparable(existing.net,release.netIncome))) return periods;

  const row: StatementPeriod = existing ? {...existing} : {
    ...Object.fromEntries(Object.keys(fields).map(key=>[key,null])),
    id:"quarter:"+release.end, end:release.end, kind:"quarter", filed:source.filed, sourceUrl:source.url, shares:null,
  } as StatementPeriod;
  const sources = {...row.fieldSources};
  let changed = false;
  for (const key of Object.keys(reported) as (keyof typeof reported)[]) {
    const value = reported[key];
    if (row[key] != null || !amount(value)) continue;
    row[key] = value;
    const isCashDerived = (key === "ocf" || key === "capex" || key === "sbc") && release.cashDerived?.includes(key);
    sources[key] = {...source,provider:isCashDerived ? "SEC release and earlier filings" : "SEC earnings release"};
    changed = true;
  }
  if (!changed) return periods;
  row.fieldSources = sources;
  if (row.cost === null && amount(row.revenue) && amount(row.gross)) row.cost = row.revenue-row.gross;
  if (row.gross === null && amount(row.revenue) && amount(row.cost)) row.gross = row.revenue-row.cost;
  if (index >= 0) quarters[index] = row;
  else quarters.unshift(row);
  return withTrailingStatement(quarters);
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
