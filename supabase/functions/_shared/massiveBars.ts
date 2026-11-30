import { isTradingDay } from "./usMarketDates.ts";

type Bar = { date: string; open: number; close: number; volume: number | null };
type Aggregate = { T: string; o: number; c: number; v?: number };
const DAY = 86_400_000;
const REQUEST_WINDOW = 60_000;
const FRESH_SESSIONS_PER_SCAN = 2; // Keep grouped market payloads within the edge CPU limit.
const REQUEST_LIMIT = 5; // Stocks Basic quota. Cached sessions do not spend requests.
const requestTimes: number[] = [];
let retryAfter = 0;
const dates = new Map<string, { at: number; request: Promise<Aggregate[]> }>();

async function groupedDay(date: string, key: string) {
  const seen = dates.get(date);
  if (seen && Date.now() - seen.at < 6 * 60 * 60_000) return seen.request;
  const now = Date.now();
  while (requestTimes.length && now - requestTimes[0] >= REQUEST_WINDOW) requestTimes.shift();
  if (now < retryAfter || requestTimes.length >= REQUEST_LIMIT) return null;
  requestTimes.push(now);

  const request = (async () => {
    const response = await fetch("https://api.massive.com/v2/aggs/grouped/locale/us/market/stocks/" + date + "?adjusted=true&include_otc=false", {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" }, signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) {
      if (response.status === 429) retryAfter = Date.now() + REQUEST_WINDOW;
      await response.body?.cancel();
      throw new Error("Massive prices HTTP " + response.status);
    }
    const body = await response.json();
    if (body.resultsCount === 0) return [];
    if (!Array.isArray(body.results)) throw new Error("Massive did not return grouped prices");
    return body.results as Aggregate[];
  })();
  dates.set(date, { at: Date.now(), request });
  if (dates.size > 55) dates.delete(dates.keys().next().value!);
  try {
    return await request;
  } catch (error) {
    if (dates.get(date)?.request === request) dates.delete(date);
    throw error;
  }
}

export async function massiveBars(
  symbols: Set<string>, from: string, today: string, key: string | undefined, deadline: number,
  db: any, requiredDates: ReadonlyMap<string, number> = new Map(), supportingDates: string[] = [],
) {
  const start = Math.max(Date.parse(from), Date.parse(today) - 65 * DAY);
  const sessions: string[] = [];
  for (let t = start; t < Date.parse(today); t += DAY) {
    const date = new Date(t).toISOString().slice(0, 10);
    if (isTradingDay(date)) sessions.push(date);
  }
  const required = [...requiredDates].filter(([date]) => date < today && isTradingDay(date))
    .sort(([a, aWeight], [b, bWeight]) => bWeight - aWeight || b.localeCompare(a))
    .map(([date]) => date);
  const supporting = supportingDates.filter(date => date < today && isTradingDay(date));
  const wanted = [...new Set([...required, ...supporting, ...sessions.reverse()])];
  const saved = new Map<string, Aggregate[]>();
  let failures = 0;
  if (db && wanted.length) {
    const { data, error } = await db.rpc("massive_session_subset", { session_dates: wanted, ticker_symbols: [...symbols] });
    if (error) failures++;
    for (const row of data ?? []) saved.set(row.session_date, Object.values(row.bars));
  }
  const bars = new Map<string, Bar[]>();
  const requiredSet = new Set(required);
  const loadedDates = new Set<string>();
  let fresh = 0;
  let refused = false;
  for (const date of wanted) {
    try {
      const persisted = saved.get(date);
      const cached = dates.get(date);
      const inMemory = cached && Date.now() - cached.at < 6 * 60 * 60_000;
      const mayFetch = key && !refused && Date.now() < deadline && fresh < FRESH_SESSIONS_PER_SCAN &&
        (requiredSet.has(date) || required.every(day => loadedDates.has(day)));
      let aggregates = persisted ?? (inMemory ? await cached.request : null);
      if (aggregates === null && mayFetch) {
        fresh++;
        aggregates = await groupedDay(date, key);
      }
      if (aggregates === null) continue;
      if (db && !persisted && aggregates.length) {
        const byTicker = Object.fromEntries(aggregates.map(item => [item.T, item]));
        const { error } = await db.from("massive_daily_sessions").upsert({ session_date: date, bars: byTicker });
        if (error) failures++;
      }
      for (const item of aggregates) {
        const symbol = typeof item.T === "string" ? item.T.toUpperCase() : "";
        if (!symbols.has(symbol) || !Number.isFinite(item.o) || !Number.isFinite(item.c) || item.o <= 0 || item.c <= 0) continue;
        const row = { date, open: item.o, close: item.c, volume: Number.isFinite(item.v) && item.v! >= 0 ? item.v! : null };
        const series = bars.get(symbol) ?? [];
        series.push(row);
        bars.set(symbol, series);
      }
      loadedDates.add(date);
    } catch (error) {
      failures++;
      if (error instanceof Error && /HTTP (401|403)$/.test(error.message)) refused = true;
    }
  }
  for (const series of bars.values()) series.sort((a, b) => a.date.localeCompare(b.date));
  const missingRequired = required.filter(date => !loadedDates.has(date));
  const missingSupporting = supporting.filter(date => !loadedDates.has(date));
  const retryInMs = key && !refused && (missingRequired.length || missingSupporting.length)
    ? Math.max(1_000, retryAfter - Date.now(), requestTimes.length >= REQUEST_LIMIT ? requestTimes[0] + REQUEST_WINDOW - Date.now() : 0)
    : null;
  return { bars, loaded: loadedDates.size, loadedDates, failures, missingRequired, missingSupporting, retryInMs, unavailable:refused,
    partial: loadedDates.size < wanted.length || start > Date.parse(from) };
}

type Ohlc = { symbol:string; d:string; o:number; h:number; l:number; c:number; v:number | null };

/** Use completed shared sessions without making a new request to the price provider. */
export async function cachedMassiveOhlc(db: any, symbols: string[], today: string) {
  const dates: string[] = [];
  for (let i = 1; i <= 60; i++) {
    const date = new Date(Date.parse(today) - i * DAY).toISOString().slice(0, 10);
    if (isTradingDay(date)) dates.push(date);
  }
  const { data, error } = await db.rpc("massive_session_subset", {session_dates:dates, ticker_symbols:symbols});
  const result = new Map<string, Ohlc[]>();
  if (error) return result;
  for (const {session_date: d, bars} of data ?? []) {
    for (const [symbol, raw] of Object.entries(bars ?? {})) {
      const bar = raw as { o:number; h:number; l:number; c:number; v?:number };
      const {o, h, l, c} = bar;
      if (![o,h,l,c].every(value => Number.isFinite(value) && value > 0) || h < Math.max(o,c) || l > Math.min(o,c)) continue;
      const rows = result.get(symbol) ?? [];
      rows.push({ symbol, d, o, h, l, c, v:Number.isFinite(bar.v) && bar.v! >= 0 ? bar.v! : null });
      result.set(symbol, rows);
    }
  }
  for (const rows of result.values()) rows.sort((a,b) => a.d.localeCompare(b.d));
  return result;
}
