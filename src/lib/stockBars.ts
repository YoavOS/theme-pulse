import { supabase } from "@/integrations/supabase/client";
import { isTradingDay, marketCloseMinutes, nyNow, prevTradingDay } from "../../supabase/functions/_shared/usMarketDates";
import type { Bars } from "@/lib/portfolio/engine";

const db = supabase as any;
type BarRow = { d: string[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[] };
const cache = new Map<string, { bars: Bars | null; expires: number }>();
const reads = new Map<string, Promise<Bars | null>>();
const refreshAfter = new Map<string, number>();
const downloads = new Map<string, Promise<Bars | null>>();

async function read(symbol: string): Promise<Bars | null> {
  try {
    const { data, error } = await db.rpc("portfolio_bars", { syms: [symbol], n: 800 });
    if (error) return null;
    const row: BarRow | undefined = data?.[0];
    const bars = row?.c?.length ? { d: row.d, o: row.o.map(Number), h: row.h.map(Number), l: row.l.map(Number), c: row.c.map(Number), v: row.v.map(Number) } : null;
    cache.delete(symbol);
    cache.set(symbol, { bars, expires: Date.now() + (bars ? 5 * 60_000 : 30_000) });
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
    return bars;
  } catch {
    return null;
  }
}

function localBars(symbol: string) {
  const pending = reads.get(symbol);
  if (pending) return pending;
  const cached = cache.get(symbol);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.bars);
  const request = read(symbol).finally(() => reads.delete(symbol));
  reads.set(symbol, request);
  return request;
}

export async function getStockBars(symbol: string, allowDownload = false): Promise<Bars | null> {
  const local = await localBars(symbol);
  if (!allowDownload) return local;
  const ny = nyNow();
  const latestClosed = isTradingDay(ny.date) && ny.mins >= marketCloseMinutes(ny.date) + 30 ? ny.date : prevTradingDay(ny.date);
  const pending = downloads.get(symbol);
  if (pending) return pending;
  if ((local && local.c.length >= 30 && (local.d.at(-1) ?? "") >= latestClosed) ||
      (refreshAfter.get(symbol) ?? 0) > Date.now()) return local;
  refreshAfter.set(symbol, Date.now() + 120_000);
  if (refreshAfter.size > 64) refreshAfter.delete(refreshAfter.keys().next().value!);
  const request = (async () => {
    try {
      const { error } = await supabase.functions.invoke("daily-bars", { body: { symbols: [symbol] } });
      return error ? local : await read(symbol) ?? local;
    } catch {
      return local;
    }
  })().finally(() => downloads.delete(symbol));
  downloads.set(symbol, request);
  return request;
}
