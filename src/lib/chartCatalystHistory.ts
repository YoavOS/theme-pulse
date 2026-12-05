import { supabase } from "@/integrations/supabase/client";
import { chartCatalysts, isChartCatalyst, type ChartCatalyst } from "@/lib/chartCatalysts";
import type { NewsItem } from "@/lib/portfolio/engine";
import type { FilingEvent } from "../../supabase/functions/_shared/smartParse";

/** `news` and `filings` are the raw sources, so the chart can read them together with its own earnings rows
 *  (one report = one note: the earnings figures join their SEC release instead of showing twice). */
export type CatalystHistory = { from:string; to:string; checked:number; total:number; events:ChartCatalyst[]; filingsLimited?:boolean; stale?:boolean;
  news?:NewsItem[]; filings?:FilingEvent[] };
const KEY = "chart-catalyst-history-v2"; // v1 saves were read with the old rules
function history() {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string,CatalystHistory>; }
  catch { return {}; }
}
export function readCatalystHistory(symbol:string) {
  const saved = history()[symbol];
  return saved ? { ...saved, events:saved.events.filter(isChartCatalyst) } : null;
}
export async function scanCatalystHistory(symbol:string,company:string|null,days:number): Promise<CatalystHistory> {
  const [news,filings] = await Promise.all([
    supabase.functions.invoke("portfolio-live",{body:{action:"chart-news",symbol,company,days}}),
    supabase.functions.invoke("smart-money",{body:{action:"chart-filing-history",symbol,days}}),
  ]);
  if (news.error && (filings.error || !filings.data?.covered)) throw new Error("Historical sources are unavailable.");
  const items = Array.isArray(news.data?.items) ? news.data.items as NewsItem[] : [];
  const disclosed = Array.isArray(filings.data?.rows) ? filings.data.rows as FilingEvent[] : [];
  const subject = { symbol, company };
  const events = chartCatalysts(items,disclosed,[],subject).filter(isChartCatalyst);
  const addDay = (difference:number) => new Date(Date.now() + difference * 864e5).toISOString().slice(0,10);
  const result: CatalystHistory = {
    from:news.data?.from ?? addDay(1-days), to:news.data?.to ?? addDay(0), checked:news.data?.checked ?? 0, total:news.data?.total ?? Math.ceil(days/61),
    events, news:items.filter(item => chartCatalysts([item],[],[],subject).some(isChartCatalyst)), filings:disclosed.filter(filing => chartCatalysts([],[filing],[]).some(isChartCatalyst)), filingsLimited:!filings.data?.covered || !!filings.data?.limited, stale:!!(news.data?.stale || filings.data?.stale),
  };
  if (result.checked || result.events.length) {
    const previous = history();
    delete previous[symbol];
    try {
      localStorage.setItem(KEY,JSON.stringify(Object.fromEntries(
        [...Object.entries(previous).slice(-7),[symbol,result]],
      )));
    } catch { /* The active chart still receives the search results. */ }
  }
  return result;
}

export type BulkCatalystStatus = {
  status: "idle" | "running" | "complete" | "paused";
  percent?: number; pages?: number; matches?: number; articles?: number;
  through?: string; message?: string | null; hasIndex?: boolean;
};

export async function bulkCatalystStatus(start = false): Promise<BulkCatalystStatus> {
  const { data,error } = await supabase.functions.invoke("portfolio-live",{
    body:{ action:start ? "chart-bulk-news-start" : "chart-bulk-news-status" },
  });
  if (error || !data?.status || data.error) throw new Error(data?.error ?? "Could not reach the bulk news job.");
  return data;
}

export async function bulkCatalystNews(symbol: string): Promise<NewsItem[]> {
  const { data,error } = await supabase.functions.invoke("portfolio-live",{body:{action:"chart-bulk-news-symbol",symbol}});
  if (error || !Array.isArray(data?.items)) throw new Error("Bulk catalyst news is unavailable.");
  return data.items;
}
