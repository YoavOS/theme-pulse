import { earningsSession } from "./earningsTiming.ts";
import type { QuarterRow } from "./lensMetrics.ts";
import { paceApi } from "./apiBudget.ts";

const key = () => Deno.env.get("TRADYTICS_API_KEY")?.trim();
export const hasTradytics = () => Boolean(key());
const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value ? value : null;
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;

export function parseTradyticsReport(row: Record<string, unknown>, history: boolean) {
  if (typeof row?.symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(row.symbol)) return null;
  const date = day(row.date);
  if (!date) return null;
  return {
    symbol:row.symbol,date,source:"Tradytics",name:typeof row.name === "string" ? row.name : null,
    hour:earningsSession(row.timing), periodEnd:day(history ? row.period_end : row.fiscal_period_end),
    quarter:history && typeof row.fiscal_period === "string" && /^Q[1-4]$/.test(row.fiscal_period) ? Number(row.fiscal_period[1]) : null,
    year:history ? number(row.fiscal_year) : null, confirmed:row.confirmed === true,
    marketCap:number(row.market_cap_usd),
    // The history feed also exposes diluted GAAP EPS. Keep the analyst-aligned pair.
    epsDiluted:history ? number(row.eps_diluted) : null,
    epsActual:number(history ? row.eps_adjusted : row.eps_actual), epsEstimate:number(row.eps_estimate),
    revenueActual:number(history ? row.revenue_usd : row.revenue_actual_usd), revenueEstimate:number(row.revenue_estimate_usd),
  };
}
type TradyticsReport = NonNullable<ReturnType<typeof parseTradyticsReport>>;
export function tradyticsYearAgo(rows: TradyticsReport[], reportDate: string, verifiedEnd?: string | null) {
  const reports = rows.filter(row=>row.date === reportDate && row.periodEnd && row.year && row.quarter &&
    (!verifiedEnd || verifiedEnd === row.periodEnd));
  if (reports.length !== 1) return null;
  const current = reports[0];
  const previous = rows.filter(row=>{
    if (!row.periodEnd || row.year !== current.year! - 1 || row.quarter !== current.quarter) return false;
    const days = (Date.parse(current.periodEnd!) - Date.parse(row.periodEnd)) / 86400_000;
    return days >= 350 && days <= 380;
  });
  return previous.length === 1 ? {current,prior:previous[0]} : null;
}
type ReportBatch = {rows:TradyticsReport[];partial:boolean};

let blockedUntil = 0;
export async function tradyticsData(endpoint: string, params: Record<string,string>, timeout = 3000) {
  const token = key();
  if (!token || Date.now() < blockedUntil) return null;
  // 5 requests a minute for the whole app (shared with every other backend function)
  if (!(await paceApi("tradytics", false, Math.min(timeout, 2500)))) return null;
  const url = new URL("https://tradytics.com/api/public/v1/" + endpoint);
  url.search = new URLSearchParams({...params,apiKey:token}).toString();
  const response = await fetch(url,{signal:AbortSignal.timeout(timeout),redirect:"error"}).catch(() => null);
  if (!response?.ok) {
    if (response?.status === 429) {
      const retrySeconds = Number(response.headers.get("Retry-After"));
      blockedUntil = Date.now() + (retrySeconds > 0 ? Math.min(retrySeconds,3600) : 60)*1000;
    }
    await response?.body?.cancel().catch(() => undefined);
    return null;
  }
  const payload = await response.json().catch(() => null);
  return Array.isArray(payload?.data) ? {data:payload.data as Record<string,unknown>[],
    cursor:typeof payload.next_cursor === "string" && payload.next_cursor ? payload.next_cursor : null} : null;
}

async function cachedBatch(sb: any, symbol: string, kind: string, ttl: number, load: () => Promise<ReportBatch | null>, onlyCached = false) {
  if (!hasTradytics()) return null;
  const {data:cached} = await sb.from("portfolio_cache").select("data,fetched_at").eq("kind",kind).eq("symbol",symbol).maybeSingle();
  const old = cached?.data as ReportBatch | undefined;
  const age = Date.now() - Date.parse(cached?.fetched_at);
  if (onlyCached || old && age < (old.partial ? Math.min(ttl,300_000) : ttl)) return old ?? null;
  const batch = await load();
  if (!batch) return old ? {...old,partial:true} : null;
  const rows = new Map((old?.rows ?? []).map(row=>[row.symbol+":"+row.date,row]));
  for (const row of batch.rows) rows.set(row.symbol+":"+row.date,row);
  const updated = {...batch,rows:batch.partial ? [...rows.values()] : batch.rows};
  await sb.from("portfolio_cache").upsert({symbol,kind,data:updated,fetched_at:new Date().toISOString()},{onConflict:"symbol,kind"});
  return updated;
}

export async function tradyticsCalendar(sb: any, from: string, to: string, today: string) {
  const symbol = "@TRADYTICS";
  const exactKind = "calendar:"+from+":"+to;
  const response = await cachedBatch(sb,symbol,exactKind,to >= today ? 120_000 : 12*3600_000,async () => {
    const rows: TradyticsReport[] = [];
    const cappedFrom = new Date(Date.parse(to)-91*86400_000).toISOString().slice(0,10);
    const first = from < cappedFrom ? cappedFrom : from;
    const deadline = Date.now() + 5200;
    let cursor: string | null = null;
    for (let i = 0; i < 4 && Date.now() < deadline; i++) {
      const result = await tradyticsData("calendar/earnings",{from:first,to,limit:"1000",...(cursor ? {cursor} : {})},Math.max(100,deadline-Date.now()));
      if (!result) return rows.length ? {rows,partial:true} : null;
      for (const row of result.data) {
        const report = parseTradyticsReport(row,false);
        if (report && report.date >= from && report.date <= to) rows.push(report);
      }
      if (!result.cursor) return {rows,partial:first!==from};
      if (cursor === result.cursor) break;
      cursor = result.cursor;
    }
    return {rows,partial:true};
  });
  if (!hasTradytics() || response && !response.partial) return response;
  const cached = await cachedTradyticsCalendar(sb,from,to,exactKind);
  const merged = new Map(cached.map(row=>[row.symbol+":"+row.date,row]));
  for (const row of response?.rows ?? []) merged.set(row.symbol+":"+row.date,row);
  return merged.size ? {rows:[...merged.values()],partial:true} : response;
}

export async function cachedTradyticsCalendar(sb: any, from: string, to: string, exclude = "") {
  if (!hasTradytics()) return [];
  const {data:windows} = await sb.from("portfolio_cache").select("kind").eq("symbol","@TRADYTICS").like("kind","calendar:%")
    .order("fetched_at",{ascending:false}).limit(24);
  const selected = ((windows ?? []) as {kind:string}[]).flatMap(({kind}): {kind:string;extra:number;covered:number}[] => {
    const [,start,end] = kind.split(":");
    if (kind === exclude || start > to || end < from) return [];
    const covered = Date.parse(end < to ? end : to) - Date.parse(start > from ? start : from) + 86400_000;
    const extra = Date.parse(end) - Date.parse(start) + 86400_000 - covered;
    return [{kind,extra,covered}];
  }).sort((a,b)=>a.extra-b.extra || b.covered-a.covered).slice(0,5).map(row=>row.kind);
  if (!selected.length) return [];
  const {data} = await sb.from("portfolio_cache").select("kind,data").eq("symbol","@TRADYTICS").in("kind",selected)
    .order("fetched_at",{ascending:false});
  const merged = new Map<string,TradyticsReport>();
  for (const slice of data ?? []) {
    for (const row of (slice.data?.rows ?? []) as TradyticsReport[]) {
      const id = row.symbol+":"+row.date;
      if (!merged.has(id) && row.date >= from && row.date <= to) merged.set(id,row);
    }
  }
  return [...merged.values()];
}

export function tradyticsHistory(sb: any, symbol: string, today: string, onlyCached = false) {
  return cachedBatch(sb,symbol,"tradytics-reports-v2",12*3600_000,async () => {
    const result = await tradyticsData("fundamentals/earnings",{symbol,limit:"20"});
    if (!result) return null;
    const rows = result.data.flatMap(row => {
      const report = parseTradyticsReport(row,true);
      return report?.symbol === symbol ? [report] : [];
    });
    // Keep recent reports short-lived if a pending report has reached its date.
    return {rows,partial:rows.some(row=>row.date===today && row.epsActual==null && row.revenueActual==null)};
  },onlyCached);
}

const cashFields = {ocf:"operating_cash_flow_usd",sbc:"stock_based_compensation_usd",
    investingCash:"investing_cash_flow_usd",financingCash:"financing_cash_flow_usd",dna:"depreciation_and_amortization_usd"} as const;
const incomeFields = {revenue:"revenue_usd", costOfRevenue:"cost_of_revenue_usd", grossProfit:"gross_profit_usd",
  netIncome:"net_income_usd", operatingIncome:"operating_income_usd", rnd:"research_and_development_usd",
  sga:"selling_general_and_administrative_usd"} as const;
export function mergeTradyticsStatements<T extends Pick<QuarterRow,"end"|"flow"|"fieldSources">>(periods: T[], rows: Record<string,unknown>[], symbol: string, cik: number, kind: "cash-flow" | "income-statement", annual = false) {
  const fields = kind === "cash-flow" ? cashFields : incomeFields;
  const eligible = rows.filter(row => row?.symbol === symbol && row.currency === "USD" && (annual ? row.fiscal_period === "FY" : /^Q[1-4]$/.test(String(row.fiscal_period))) &&
    day(row.period_end) && day(row.filed_date) && String(row.filed_date) >= String(row.period_end) && typeof row.accession === "string" && /^\d{10}-\d{2}-\d{6}$/.test(row.accession));
  return periods.map(quarter => {
    const matches = eligible.filter(row=>row.period_end===quarter.end);
    if (matches.length !== 1) return quarter;
    const row = matches[0];
    const url = "https://www.sec.gov/Archives/edgar/data/"+cik+"/"+String(row.accession).replace(/-/g,"")+"/"+row.accession+"-index.htm";
    if (!Object.values(fields).some(key=>number(row[key])!=null)) return quarter;
    const flow = {...quarter.flow};
    const fieldSources = {...quarter.fieldSources};
    for (const [field,key] of Object.entries(fields) as [keyof typeof cashFields | keyof typeof incomeFields,string][]) {
      const value = number(row[key]);
      if (flow[field] == null && value != null) {
        flow[field] = value;
        fieldSources[field] = {provider:"Tradytics",url,filed:day(row.filed_date)};
      }
    }
    return {...quarter,flow,fieldSources};
  });
}
