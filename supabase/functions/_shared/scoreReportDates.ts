import type { ReportedQuarter } from "./earningsFacts.ts";

export type ScoreReportDates = { last: string | null; next: string | null };

export function scoreReportDates(
  rows: {symbol:string;date:string;confirmed:boolean;epsActual:number|null;revenueActual:number|null}[],
  issuer: Map<string,ReportedQuarter>,
  today: string,
): Record<string,ScoreReportDates> {
  const result = new Map<string,ScoreReportDates>();
  const latest = (symbol:string,date:string) => {
    if (date>today) return;
    const item = result.get(symbol) ?? {last:null,next:null};
    if (!item.last || date>item.last) item.last = date;
    result.set(symbol,item);
  };
  for (const [id,release] of issuer) {
    const symbol = id.split(":")[0];
    if (release.reportDate) latest(symbol,release.reportDate);
  }
  for (const row of rows) {
    if (row.epsActual != null || row.revenueActual != null) latest(row.symbol,issuer.get(row.symbol+":"+row.date)?.reportDate ?? row.date);
  }
  for (const row of rows) {
    if (!row.confirmed || row.date<today || row.epsActual != null || row.revenueActual != null) continue;
    const item = result.get(row.symbol) ?? {last:null,next:null};
    if ((!item.last || row.date>item.last) && (!item.next || row.date<item.next)) item.next = row.date;
    result.set(row.symbol,item);
  }
  return Object.fromEntries(result);
}
