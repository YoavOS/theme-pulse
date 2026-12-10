import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { nyNow } from "./usMarketDates.ts";
import { regularTwoHour, type Bars, type Price } from "./twoHourCandles.ts";
import { ms } from "./smartSources.ts";

const KIND = "chart-2h-v2";
const DAY = 86_400_000;
type Series = { bars: Bars; source: string };

async function massiveBars(symbol: string): Promise<Series | null> {
  const from = nyNow(new Date(Date.now() - 91 * DAY)).date;
  const to = nyNow().date;
  const root = "/v2/aggs/ticker/" + encodeURIComponent(symbol) + "/range/30/minute/";
  let path = root + from + "/" + to + "?sort=asc&adjusted=true&limit=50000";
  const prices: Price[] = [];
  for (let request = 0; request < 3; request++) {
    const page = await ms(path,false,1000);
    if (!Array.isArray(page?.results)) return null;
    prices.push(...page.results);
    if (!page.next_url) break;
    if (request === 2 || typeof page.next_url !== "string") return null;
    try {
      const next = new URL(page.next_url);
      const cursor = next.searchParams.get("cursor");
      const [start,end,extra] = next.pathname.slice(root.length).split("/");
      if (next.protocol !== "https:" || next.hostname !== "api.massive.com" || !next.pathname.startsWith(root)
        || !/^(?:\d{13}|\d{4}-\d{2}-\d{2})$/.test(start) || end !== to || extra !== undefined || !cursor) return null;
      path = next.pathname + "?" + new URLSearchParams({cursor});
    } catch { return null; }
  }
  const bars = regularTwoHour(prices);
  return bars.d.length ? {bars,source:"Massive"} : null;
}

async function yahooBars(symbol: string): Promise<Series | null> {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol.replace(/\./g,"-")) +
    "?range=3mo&interval=60m&includePrePost=false";
  try {
    const r = await fetch(url,{headers:{"User-Agent":"Mozilla/5.0",Accept:"application/json"},signal:AbortSignal.timeout(7000)});
    if (!r.ok) { await r.body?.cancel(); return null; }
    const series = (await r.json())?.chart?.result?.[0];
    const q = series?.indicators?.quote?.[0];
    if (!q || !Array.isArray(series?.timestamp)) return null;
    const prices: Price[] = series.timestamp.map((t: number,i: number) => ({
      t:t * 1000,o:q.open?.[i],h:q.high?.[i],l:q.low?.[i],c:q.close?.[i],v:q.volume?.[i],
    }));
    const bars = regularTwoHour(prices);
    return bars.d.length ? {bars,source:"Yahoo Finance"} : null;
  } catch { return null; }
}

const inFlight = new Map<string, Promise<Series | null>>();
export async function getChartTwoHour(db: SupabaseClient, symbol: string) {
  const {data:cached} = await db.from("portfolio_cache").select("data,fetched_at").eq("symbol",symbol).eq("kind",KIND).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.fetched_at) < 10 * 60_000) return cached.data as Series;
  let loading = inFlight.get(symbol);
  if (!loading) {
    loading = (async () => {
      const found = await massiveBars(symbol).catch(() => null) ?? await yahooBars(symbol);
      if (found && (!cached?.data?.bars?.d?.length || found.bars.d.at(-1)! >= cached.data.bars.d.at(-1))) {
        // Keep older provider bars if the fallback has a shorter lookback.
        if (cached?.data?.bars?.d?.length && found.source === "Yahoo Finance") {
          const older = cached.data.bars as Bars;
          const keep = older.d.findIndex(date => date >= found.bars.d[0]);
          const offset = keep < 0 ? older.d.length : keep;
          for (const key of Object.keys(found.bars) as (keyof Bars)[]) {
            if (key === "d") found.bars.d = [...older.d.slice(0,offset),...found.bars.d];
            else found.bars[key] = [...older[key].slice(0,offset),...found.bars[key]];
          }
        }
        await db.from("portfolio_cache").upsert({symbol,kind:KIND,data:found,fetched_at:new Date().toISOString()},{onConflict:"symbol,kind"});
        return found;
      }
      return (cached?.data ?? null) as Series | null;
    })().finally(() => inFlight.delete(symbol));
    inFlight.set(symbol,loading);
  }
  return loading;
}
