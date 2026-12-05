import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { isTradingDay, marketCloseMinutes, nyNow } from "./usMarketDates.ts";
import { ms } from "./smartSources.ts";

const KIND = "chart-2h-v1";
const DAY = 86_400_000;
type Price = { t: number; o: number; h: number; l: number; c: number; v: number };
type Bars = { d: string[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[] };
type Series = { bars: Bars; source: string };

export function regularTwoHour(prices: Price[]): Bars {
  const out: Bars = { d:[],o:[],h:[],l:[],c:[],v:[] };
  let lastTime = -1;
  const sessions = new Map<string, boolean>();
  for (const price of [...prices].sort((a,b) => a.t - b.t)) {
    if (![price.t,price.o,price.h,price.l,price.c,price.v].every(Number.isFinite) || price.t === lastTime) continue;
    lastTime = price.t;
    const {date,mins} = nyNow(new Date(price.t));
    if (!sessions.has(date)) sessions.set(date,isTradingDay(date));
    if (!sessions.get(date) || mins < 570 || mins >= marketCloseMinutes(date)) continue;
    const open = price.t - ((mins - 570) % 120) * 60_000;
    const key = new Date(open).toISOString();
    const i = out.d.length - 1;
    if (out.d[i] === key) {
      out.h[i] = Math.max(out.h[i],price.h);
      out.l[i] = Math.min(out.l[i],price.l);
      out.c[i] = price.c;
      out.v[i] += price.v;
    } else {
      out.d.push(key); out.o.push(price.o); out.h.push(price.h); out.l.push(price.l); out.c.push(price.c); out.v.push(price.v);
    }
  }
  return out;
}

async function massiveBars(symbol: string): Promise<Series | null> {
  const from = nyNow(new Date(Date.now() - 91 * DAY)).date;
  const to = nyNow().date;
  const path = "/v2/aggs/ticker/" + encodeURIComponent(symbol) + "/range/30/minute/" + from + "/" + to;
  const first = await ms(path + "?sort=asc&adjusted=true&limit=50000",false,1000);
  if (!Array.isArray(first?.results)) return null;
  let prices: Price[] = first.results;
  if (typeof first.next_url === "string") {
    try {
      const next = new URL(first.next_url);
      const cursor = next.searchParams.get("cursor");
      if (next.protocol === "https:" && next.hostname === "api.massive.com" && next.pathname === path && cursor) {
        const second = await ms(path + "?" + new URLSearchParams({cursor}),false,1000);
        if (Array.isArray(second?.results)) prices = [...prices,...second.results];
        else return null;
      } else return null;
    } catch { return null; }
  }
  const bars = regularTwoHour(prices);
  return bars.d.length ? {bars,source:"Massive"} : null;
}

async function yahooBars(symbol: string): Promise<Series | null> {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol.replace(/\./g,"-")) +
    "?range=1mo&interval=30m&includePrePost=false";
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
