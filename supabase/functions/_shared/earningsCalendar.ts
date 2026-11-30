import { earningsSession } from "./earningsTiming.ts";
import { mergeBenzingaPair } from "./benzingaEarnings.ts";
export function normalizeCalendar(raw: any[], date: string, endDate = date) {
 const rows = new Map<string,any>();
 const number=(x:unknown)=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))?Number(x):null;
 for(const r of raw) {
  const symbol=String(r?.symbol??'').trim().toUpperCase();
  const reportDate = String(r.date ?? (date === endDate ? date : "")).slice(0, 10);
  if(!/^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || reportDate < date || reportDate > endDate)continue;
  const hour=earningsSession(r.hour??r.time);
  const row={symbol,date:reportDate,company:r.companyName??r.name??null,marketCap:number(r.marketCap),
   reportTime:hour,confirmed:r.confirmed===true,periodEnd:r.periodEnd??null,epsSource:r.source??null,revenueSource:r.source??null,
   epsEstimate:number(r.epsEstimate??r.epsEstimated),epsActual:number(r.epsActual??r.eps),revenueEstimate:number(r.revenueEstimate??r.revenueEstimated),revenueActual:number(r.revenueActual??r.revenue),currentPrice:null,previousClose:null,quoteTime:null,gapPct:null};
  const key = reportDate + ":" + symbol;
  const existing=rows.get(key);
  if(existing && (r.source === "Benzinga" || r.source === "FMP" || r.source === "Tradytics")) {
    mergeReportPairs(existing,row);
    existing.confirmed ||= row.confirmed;
    existing.periodEnd ??= row.periodEnd;
    existing.marketCap ??= row.marketCap;
    existing.reportTime ??= row.reportTime;
    existing.company ??= row.company;
  }
  else if(existing) {for(const key of Object.keys(row)) if(existing[key]==null)existing[key]=(row as any)[key];}
  else rows.set(key,row);
 }
 return [...rows.values()];
}
export function filterCalendar<T extends {symbol:string;marketCap:number|null}>(rows:T[], universe:string[]|null,minMarketCap:number) {
 const allowed=universe===null?null:new Set(universe.map(x=>x.toUpperCase()));
 return rows.filter(r=>(!allowed||allowed.has(r.symbol))&&(r.marketCap===null||r.marketCap>=minMarketCap));
}

// Preserve the provider's actual and estimate as a pair, including adjusted EPS.
export function mergeReportPairs(existing: any, row: any) {
  for (const metric of ["eps","revenue"]) {
    const actual = metric + "Actual", estimate = metric + "Estimate", source = metric + "Source";
    const current: [number|null,number|null] = [existing[actual] ?? null,existing[estimate] ?? null];
    const incoming: [number|null,number|null] = [row[actual] ?? null,row[estimate] ?? null];
    const selected = mergeBenzingaPair(current,incoming);
    if (selected === incoming && incoming.some(value=>value != null)) {
      existing[actual] = incoming[0]; existing[estimate] = incoming[1];
      existing[source] = row[source] ?? row.source;
    }
  }
}
