import { supabase } from "@/integrations/supabase/client";
import { chartCatalysts, isChartCatalyst, mentions, type ChartCatalyst } from "@/lib/chartCatalysts";
import type { NewsItem } from "@/lib/portfolio/engine";
import type { FilingEvent } from "../../supabase/functions/_shared/smartParse";
import { appearanceHint, appearanceKind, extractIssuerAppearances, mergeAppearances, type IssuerAppearance } from "../../supabase/functions/_shared/issuerAppearances";
import { nyNow } from "../../supabase/functions/_shared/usMarketDates";

/** `news` and `filings` are the raw sources, so the chart can read them together with its own earnings rows
 *  (one report = one note: the earnings figures join their SEC release instead of showing twice). */
export type CatalystHistory = { from:string; to:string; checked:number; total:number; events:ChartCatalyst[]; filingsLimited?:boolean; stale?:boolean;
  days?:number; scannerVersion?:number; attemptedAt?:number; undescribed?:number; incomplete?:{from:string;to:string;reason:string}[];
  news?:NewsItem[]; filings?:FilingEvent[]; appearances?:IssuerAppearance[] };
const KEY = "chart-catalyst-history-v2";
export const CHART_CATALYST_SCANNER_VERSION = 8;
function history() {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string,CatalystHistory>; }
  catch { return {}; }
}
export function readCatalystHistory(symbol:string) {
  const saved = history()[symbol];
  return saved?.news && saved.filings ? { ...saved, stale:saved.stale || saved.appearances == null || saved.scannerVersion !== CHART_CATALYST_SCANNER_VERSION, events:saved.events.filter(isChartCatalyst) } : null;
}
export async function scanRecentCatalystNews(symbol: string, company: string | null) {
  const { data,error } = await supabase.functions.invoke("portfolio-live",{body:{action:"chart-news",symbol,company,days:5}});
  if (error || !Array.isArray(data?.items)) throw error ?? new Error("Recent news search unavailable.");
  return { items:data.items as NewsItem[], partial:data.checked < data.total };
}

export async function scanCatalystHistory(symbol:string,company:string|null,days:number): Promise<CatalystHistory> {
  const [news,filings] = await Promise.all([
    supabase.functions.invoke("portfolio-live",{body:{action:"chart-news",symbol,company,days}}),
    supabase.functions.invoke("smart-money",{body:{action:"chart-filing-history",symbol,days}}),
  ]);
  const previous = readCatalystHistory(symbol);
  const to = nyNow().date;
  const from = new Date(Date.parse(to) + (1 - days) * 864e5).toISOString().slice(0,10);
  const inRange = (date: string) => date >= from && date <= to;
  const freshNews = Array.isArray(news.data?.items) && !news.error ? news.data.items as NewsItem[] : [];
  const savedNews = news.error || news.data?.stale || news.data?.checked < news.data?.total
    ? previous?.news?.filter(item => item.time && inRange(nyNow(new Date(item.time * 1000)).date)) ?? [] : [];
  const items = [...new Map([...savedNews,...freshNews].map(item => [JSON.stringify([item.url,item.headline,item.time]),item])).values()];
  const freshRows = Array.isArray(filings.data?.rows) && !filings.error ? filings.data.rows as FilingEvent[] : [];
  const candidates = (filings.data?.limited || filings.error || !filings.data?.covered
    ? [...freshRows,...(previous?.filings ?? [])] : freshRows).filter(item => inRange(item.date));
  const disclosed = [...new Map(candidates.map(item => [JSON.stringify([item.date,item.url,item.category,item.text]),item])).values()];
  if (news.error && (filings.error || !filings.data?.covered) && !items.length && !disclosed.length)
    throw new Error("Historical sources are unavailable.");
  const subject = { symbol, company };
  const events = chartCatalysts(items,disclosed,[],subject).filter(isChartCatalyst);
  const appearances = mergeAppearances(
    previous?.appearances ?? [],
    disclosed.flatMap(filing => filing.appearances ?? []),
    Array.isArray(filings.data?.appearances) ? filings.data.appearances : [],
  ).filter(event => event.date >= from);
  const result: CatalystHistory = {
    from,to,days,scannerVersion:CHART_CATALYST_SCANNER_VERSION,attemptedAt:Date.now(), checked:news.data?.checked ?? 0, total:news.data?.total ?? Math.ceil(days/61),
    incomplete:news.data?.incomplete, undescribed:filings.data?.undescribed,
    events, appearances, news:items.filter(item => appearanceHint.test(item.headline) || chartCatalysts([item],[],[],subject).some(isChartCatalyst)), filings:disclosed.filter(filing => chartCatalysts([],[filing],[]).some(isChartCatalyst)),
    filingsLimited:!filings.data?.covered || !!filings.data?.limited, stale:!!(news.error || filings.error || news.data?.stale || filings.data?.stale),
  };
  const saved = history();
  delete saved[symbol];
  try {
    localStorage.setItem(KEY,JSON.stringify(Object.fromEntries([...Object.entries(saved).slice(-7),[symbol,result]])));
  } catch { /* The active chart still receives the search results. */ }
  return result;
}

export function chartIssuerAppearances(items: NewsItem[], saved: IssuerAppearance[], symbol: string, company?: string | null) {
  const about = mentions({symbol,company});
  return mergeAppearances(saved,items.flatMap(item => {
    if (!item.time || !item.url || !about(item.headline)) return [];
    return extractIssuerAppearances(item.headline + ". " + (item.summary ?? ""),
      {source:item.source ?? "Company news",url:item.url},nyNow(new Date(item.time * 1000)).date);
  }));
}

export function appearanceCatalyst(event: IssuerAppearance): ChartCatalyst {
  return {
    date:event.date, kind:appearanceKind, color:"#61d2c8", title:event.title, source:event.source,
    url:event.url, priority:2, detail:(event.recorded ? "Issuer event and webcast. " : "Announced appearance. ") + event.quote,
    related:event.webcastUrl ? [{title:"Open webcast",source:event.source,url:event.webcastUrl,kind:appearanceKind}] : undefined,
  };
}

export type BulkCatalystStatus = {
  status: "idle" | "running" | "complete" | "paused";
  percent?: number; pages?: number; matches?: number; articles?: number;
  through?: string; message?: string | null; hasIndex?: boolean;
  /** the saved index covers the whole six months with today's headline rules */
  fullWindow?: boolean; indexFrom?: string | null;
};

/** status: read; start: start or resume; tick: do the next step now (the open app drives the job too); pause: stop for now */
export async function bulkCatalystStatus(start: boolean | "tick" | "pause" = false): Promise<BulkCatalystStatus> {
  const action = start === "tick" ? "chart-bulk-news-tick" : start === "pause" ? "chart-bulk-news-pause" : start ? "chart-bulk-news-start" : "chart-bulk-news-status";
  const { data,error } = await supabase.functions.invoke("portfolio-live",{ body:{ action } });
  if (error || !data?.status || data.error) throw new Error(data?.error ?? "Could not reach the bulk news job.");
  return data;
}

export type StockBackfill = { status: "idle" | "running" | "complete"; percent?: number; pages?: number; articles?: number; matches?: number; message?: string | null; error?: string };
/** One stock's six months of Massive news into the same index (step = fetch the next pages). */
export async function stockNewsBackfill(symbol: string, step: boolean): Promise<StockBackfill> {
  const { data,error } = await supabase.functions.invoke("portfolio-live",{ body:{ action:step ? "chart-bulk-news-stock" : "chart-bulk-news-stock-status", symbol } });
  if (error || !data?.status) throw new Error(data?.error ?? "Could not reach the news backfill.");
  return data;
}

export async function bulkCatalystNews(symbol: string): Promise<NewsItem[]> {
  const { data,error } = await supabase.functions.invoke("portfolio-live",{body:{action:"chart-bulk-news-symbol",symbol}});
  if (error || !Array.isArray(data?.items)) throw new Error("Bulk catalyst news is unavailable.");
  return data.items;
}
