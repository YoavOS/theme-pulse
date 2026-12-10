import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  closeChange, PERFORMANCE_STAGES, stageForSession, stageGroup, stagePerformanceSession,
  type StagePerformance, type StagePerformanceStock,
} from "../_shared/stagePerformance.ts";
import { massiveBars } from "../_shared/massiveBars.ts";
import { nextTradingDay, nyNow } from "../_shared/usMarketDates.ts";
import { yMoves, yahooQuotes } from "../_shared/yahooQuote.ts";

type StageRow = { symbol: string; stage: number; as_of: string; history: string | null };
type Member = { symbol: string; company_name: string | null };
type Session = ReturnType<typeof stagePerformanceSession>;
type DailyBar = { symbol: string; d: string; c: number };

async function loadRows<T>(db: SupabaseClient, table: string, columns: string): Promise<T[]> {
  const rows: T[] = [];
  const size = 500;
  for (let start = 0; ; start += size) {
    const { data, error } = await db.from(table).select(columns).order("symbol").range(start, start + size - 1);
    if (error) throw new Error("Could not read " + table);
    rows.push(...(data as T[]));
    if (data.length < size) return rows;
  }
}

async function savedReturns(db: SupabaseClient, symbols: string[], { session, previous }: Session) {
  const changes = new Map<string, number>();
  if (!symbols.length) return changes;
  const { data } = await db.rpc("massive_session_subset", { session_dates: [session, previous], ticker_symbols: symbols });
  const current = data?.find((row: { session_date: string }) => row.session_date === session)?.bars;
  const prior = data?.find((row: { session_date: string }) => row.session_date === previous)?.bars;
  if (current && prior) {
    for (const symbol of symbols) {
      const change = closeChange(current[symbol]?.c, prior[symbol]?.c);
      if (change !== null) changes.set(symbol, change);
    }
  }
  const missing = symbols.filter(symbol => !changes.has(symbol));
  const chunkSize = 150;
  const batches = Array.from({ length: Math.ceil(missing.length / chunkSize) },
    (_, index) => missing.slice(index * chunkSize, (index + 1) * chunkSize));
  // The local fallback uses two prices from the same store and exact session dates.
  for (let i = 0; i < batches.length; i += 4) {
    await Promise.all(batches.slice(i, i + 4).map(async batch => {
      const { data } = await db.from("daily_bars").select("symbol,d,c").in("symbol", batch).in("d", [session, previous]);
      const current = new Map<string, number>();
      const prior = new Map<string, number>();
      for (const row of (data ?? []) as DailyBar[]) {
        (row.d === session ? current : prior).set(row.symbol, row.c);
      }
      for (const symbol of batch) {
        const change = closeChange(current.get(symbol), prior.get(symbol));
        if (change !== null) changes.set(symbol, change);
      }
    }));
  }
  return changes;
}

async function calculate(db: SupabaseClient, clock: Session): Promise<StagePerformance> {
  const [members, stages] = await Promise.all([
    loadRows<Member>(db, "qualified_rs_universe", "symbol,company_name"),
    loadRows<StageRow>(db, "stock_stages", "symbol,stage,as_of,history"),
  ]);
  const bySymbol = new Map(stages.map(row => [row.symbol, row]));
  const stocks = new Map(PERFORMANCE_STAGES.map(stage => [stage, [] as StagePerformanceStock[]]));
  const classified: StagePerformanceStock[] = [];
  let transitions = 0;
  let unclassified = 0;
  for (const member of members) {
    const stage = stageForSession(bySymbol.get(member.symbol), clock.stageWeek);
    if (stage === null) unclassified++;
    else if (stage === 0) transitions++;
    else {
      const stock = { symbol: member.symbol, name: member.company_name, change: null };
      stocks.get(stage)!.push(stock);
      classified.push(stock);
    }
  }

  const symbols = classified.map(stock => stock.symbol);
  const saved = clock.live ? new Map<string, number>() : await savedReturns(db, symbols, clock);
  const missing = symbols.filter(symbol => !saved.has(symbol));
  const quotes = await yahooQuotes(missing);
  for (const stock of classified) {
    const quote = quotes.get(stock.symbol);
    stock.change = saved.get(stock.symbol) ?? (quote ? yMoves(quote, clock.session).regular ?? null : null);
  }

  // A late or interrupted daily download can leave a completed session absent for the entire universe.
  // Recover an older session in bulk once it is eligible for the shared grouped price cache.
  const gaps = classified.filter(stock => stock.change === null);
  const key = Deno.env.get("MASSIVE_API_KEY")?.trim();
  if (key && gaps.length && clock.session < nyNow().date) {
    const required = new Map([[clock.session, 2], [clock.previous, 1]]);
    const recovered = await massiveBars(new Set(gaps.map(stock => stock.symbol)), clock.previous,
      nextTradingDay(clock.session), key, Date.now() + 8_000, db, required);
    for (const stock of gaps) {
      const bars = recovered.bars.get(stock.symbol);
      stock.change = closeChange(bars?.find(bar => bar.date === clock.session)?.close,
        bars?.find(bar => bar.date === clock.previous)?.close);
    }
  }

  return {
    session: clock.session,
    stageWeek: clock.stageWeek,
    live: clock.live,
    updatedAt: Date.now(),
    transitions,
    unclassified,
    groups: PERFORMANCE_STAGES.map(stage => stageGroup(stage, stocks.get(stage)!)),
  };
}

let cached: StagePerformance | null = null;
let pending: { key: string; request: Promise<StagePerformance> } | null = null;

export function loadStagePerformance(db: SupabaseClient): Promise<StagePerformance> {
  const clock = stagePerformanceSession();
  const key = clock.session + ":" + clock.live;
  if (cached?.session === clock.session && cached.live === clock.live &&
      Date.now() - cached.updatedAt < (clock.live ? 120_000 : 300_000)) return Promise.resolve(cached);
  if (pending?.key === key) return pending.request;
  const request = calculate(db, clock).then(data => {
    if (pending?.request === request) cached = data;
    return data;
  }).finally(() => {
    if (pending?.request === request) pending = null;
  });
  pending = { key, request };
  return request;
}
