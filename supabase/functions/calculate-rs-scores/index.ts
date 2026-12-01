import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { buildResultFromOhlc, getHistoricalData, HistoricalResult, YahooPeriod } from "../_shared/yahooHistory.ts";
import { localHistory, monthsBefore, nyDate, toYBars } from "../_shared/localBars.ts";
import { nyNow } from "../_shared/usMarketDates.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const PERIODS: YahooPeriod[] = ["5d", "1mo", "3mo", "6mo"];
// Saved prices make a batch cheap, so one call handles 100 stocks (was 15 with 4 Yahoo downloads each).
const BATCH_PER_INVOCATION = 100;
const HISTORY_BATCH_SIZE = 5;

function toNumberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function derive1dReturn(history: HistoricalResult | undefined): number | null {
  const closes = (history?.ohlc ?? [])
    .map((bar) => bar.close)
    .filter((close): close is number => close !== null);

  if (closes.length < 2) return null;
  const prev = closes[closes.length - 2];
  const last = closes[closes.length - 1];
  if (!prev || prev <= 0) return null;
  return Math.round(((last - prev) / prev) * 10000) / 100;
}

/**
 * Compute "RS New High Before Price" within a window of bars.
 * Returns { hit, daysAgo } where:
 *   hit      = RS line made its window-high within the last 5 bars
 *              AND price's window-high happened strictly earlier than the RS high
 *              (i.e. RS is leading, price hasn't confirmed).
 *   daysAgo  = bars between today and the RS-high bar (0 = today).
 */
function computeRsNewHigh(
  stockBars: { ts: number; close: number | null }[],
  spyByDay: Map<string, number>,
  windowBars: number,
): { hit: boolean; daysAgo: number | null } {
  const aligned: { close: number; rs: number }[] = [];
  for (const b of stockBars) {
    if (b.close === null || b.close <= 0) continue;
    const sp = spyByDay.get(nyDate(b.ts));
    if (!sp || sp <= 0) continue;
    aligned.push({ close: b.close, rs: b.close / sp });
  }
  if (aligned.length < 10) return { hit: false, daysAgo: null };
  const slice = aligned.slice(-windowBars);
  const lastIdx = slice.length - 1;

  let rsMax = -Infinity, rsMaxIdx = 0;
  let pxMax = -Infinity, pxMaxIdx = 0;
  for (let i = 0; i < slice.length; i++) {
    if (slice[i].rs >= rsMax) { rsMax = slice[i].rs; rsMaxIdx = i; }
    if (slice[i].close >= pxMax) { pxMax = slice[i].close; pxMaxIdx = i; }
  }
  const daysAgo = lastIdx - rsMaxIdx;
  const hit = daysAgo <= 5 && pxMaxIdx < rsMaxIdx;
  return { hit, daysAgo };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const SB_URL = Deno.env.get("SUPABASE_URL")!;
    const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(SB_URL, SB_KEY);

    const body = await req.json().catch(() => ({}));
    const offset: number = body.offset ?? 0;
    // Optional: score only these symbols (e.g. stocks just added from a list). RS is a stock's own
    // return minus SPY's, so it doesn't depend on the rest of the universe.
    const only: string[] | null = Array.isArray(body.symbols)
      ? [...new Set((body.symbols as unknown[]).filter((x): x is string => typeof x === "string").map((x) => x.trim().toUpperCase()).filter(Boolean))].slice(0, BATCH_PER_INVOCATION)
      : null;

    // 1. Load qualified universe (paged, or just the requested symbols)
    const { data: universe, count } = only
      ? await supabase.from("qualified_rs_universe").select("symbol, current_price", { count: "exact" }).in("symbol", only.length ? only : ["__none__"])
      : await supabase
        .from("qualified_rs_universe")
        .select("symbol, current_price", { count: "exact" })
        .order("symbol")
        .range(offset, offset + BATCH_PER_INVOCATION - 1);

    if (!universe || universe.length === 0) {
      return new Response(
        JSON.stringify({ done: true, processed: offset, total: count ?? 0 }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const symbols = universe.map((u) => u.symbol);
    const historySymbols = [...symbols, "SPY"];

    // One 6-month daily series per stock; the 1-week, 1-month and 3-month returns are slices of it
    // (exactly how the Yahoo helper derives them). Saved prices first, Yahoo only for the rest.
    const historyBySymbol = new Map<string, Record<YahooPeriod, HistoricalResult>>();
    const setAll = (sym: string, six: HistoricalResult) => {
      const rec = {} as Record<YahooPeriod, HistoricalResult>;
      for (const p of PERIODS) rec[p] = p === "6mo" ? six : buildResultFromOhlc(sym, p, six.ohlc, six.source, six.fetchedAt);
      historyBySymbol.set(sym, rec);
    };
    // Yahoo's 6-month range starts on the first trading day on or after the same date 6 months ago.
    const start = monthsBefore(nyNow().date, 6);
    const local = await localHistory(supabase, historySymbols, start, { deadline: Date.now() + 60_000 });
    const now = new Date().toISOString();
    for (const [sym, bars] of local.bars) setAll(sym, buildResultFromOhlc(sym, "6mo", toYBars(bars), "eod", now));
    for (let i = 0; i < local.missing.length; i += HISTORY_BATCH_SIZE) {
      const slice = local.missing.slice(i, i + HISTORY_BATCH_SIZE);
      const results = await Promise.all(slice.map((sym) => getHistoricalData(supabase, sym, "6mo", { skipCache: true, skipEod: true })));
      slice.forEach((sym, k) => setAll(sym, results[k]));
    }

    const history5d = Object.fromEntries(historySymbols.map((sym) => [sym, historyBySymbol.get(sym)?.["5d"]])) as Record<string, HistoricalResult | undefined>;
    const history1m = Object.fromEntries(historySymbols.map((sym) => [sym, historyBySymbol.get(sym)?.["1mo"]])) as Record<string, HistoricalResult | undefined>;
    const history3m = Object.fromEntries(historySymbols.map((sym) => [sym, historyBySymbol.get(sym)?.["3mo"]])) as Record<string, HistoricalResult | undefined>;
    const history6m = Object.fromEntries(historySymbols.map((sym) => [sym, historyBySymbol.get(sym)?.["6mo"]])) as Record<string, HistoricalResult | undefined>;

    const spy1d = derive1dReturn(history5d.SPY) ?? 0;
    const spyReturns: Record<string, number | null> = {
      "5d": history5d.SPY?.returnPct ?? null,
      "1mo": history1m.SPY?.returnPct ?? null,
      "3mo": history3m.SPY?.returnPct ?? null,
      "6mo": history6m.SPY?.returnPct ?? null,
    };

    // SPY closes by New York date for RS-line construction (6mo == full series).
    const spyByDay = new Map<string, number>();
    for (const b of history6m.SPY?.ohlc ?? []) {
      if (b.close !== null && b.close > 0) spyByDay.set(nyDate(b.ts), b.close);
    }


    const updates: any[] = [];
    for (const u of universe) {
      const sym = u.symbol;
      const weeklyHistory = history5d[sym];
      const monthlyHistory = history1m[sym];
      const quarterlyHistory = history3m[sym];
      const semiAnnualHistory = history6m[sym];

      const r1d = derive1dReturn(weeklyHistory);
      const r1w = weeklyHistory?.returnPct ?? null;
      const r1m = monthlyHistory?.returnPct ?? null;
      const r3m = quarterlyHistory?.returnPct ?? null;
      const r6m = semiAnnualHistory?.returnPct ?? null;
      const latestPrice =
        toNumberOrNull(weeklyHistory?.endPrice) ??
        toNumberOrNull(monthlyHistory?.endPrice) ??
        toNumberOrNull(u.current_price);

      const rs1d = r1d !== null && spy1d !== null ? Math.round((r1d - spy1d) * 100) / 100 : null;
      const rs1w = r1w !== null && spyReturns["5d"] !== null ? Math.round((r1w - spyReturns["5d"]!) * 100) / 100 : null;
      const rs1m = r1m !== null && spyReturns["1mo"] !== null ? Math.round((r1m - spyReturns["1mo"]!) * 100) / 100 : null;
      const rs3m = r3m !== null && spyReturns["3mo"] !== null ? Math.round((r3m - spyReturns["3mo"]!) * 100) / 100 : null;
      const rs6m = r6m !== null && spyReturns["6mo"] !== null ? Math.round((r6m - spyReturns["6mo"]!) * 100) / 100 : null;

      // Dynamic weighted overall (1M/3M/6M only — 1D and 1W excluded from default Overall)
      const parts: { v: number; w: number }[] = [];
      if (rs1m !== null) parts.push({ v: rs1m, w: 0.5 });
      if (rs3m !== null) parts.push({ v: rs3m, w: 0.3 });
      if (rs6m !== null) parts.push({ v: rs6m, w: 0.2 });
      let rsOverall: number | null = null;
      if (parts.length > 0) {
        const tw = parts.reduce((s, p) => s + p.w, 0);
        rsOverall = Math.round(parts.reduce((s, p) => s + p.v * (p.w / tw), 0) * 100) / 100;
      }

      // RS New High Before Price — derived from existing 6mo OHLC, no extra storage.
      const stockBars6m = semiAnnualHistory?.ohlc ?? [];
      const nh20 = computeRsNewHigh(stockBars6m, spyByDay, 20);
      const nh6m = computeRsNewHigh(stockBars6m, spyByDay, 9999);

      updates.push({
        symbol: sym,
        current_price: latestPrice,
        return_1d: r1d, return_1w: r1w, return_1m: r1m, return_3m: r3m, return_6m: r6m,
        spy_return_1d: spy1d,
        spy_return_1w: spyReturns["5d"],
        spy_return_1m: spyReturns["1mo"], spy_return_3m: spyReturns["3mo"], spy_return_6m: spyReturns["6mo"],
        rs_1d: rs1d, rs_1w: rs1w, rs_1m: rs1m, rs_3m: rs3m, rs_6m: rs6m,
        rs_overall: rsOverall,
        rs_nh_20d: nh20.hit,
        rs_nh_20d_days_ago: nh20.daysAgo,
        rs_nh_6m: nh6m.hit,
        rs_nh_6m_days_ago: nh6m.daysAgo,
        rs_calculated_at: new Date().toISOString(),
      });
    }

    if (updates.length > 0) {
      const { error: upErr } = await supabase.from("qualified_rs_universe").upsert(updates, { onConflict: "symbol" });
      if (upErr) console.error("Upsert error:", upErr);
    }

    const nextOffset = offset + universe.length;
    const done = only ? true : nextOffset >= (count ?? 0);

    return new Response(
      JSON.stringify({
        done,
        processed: nextOffset,
        total: count ?? 0,
        next_offset: done ? null : nextOffset,
        batch_size: universe.length,
        from_saved_prices: local.bars.size,
        from_yahoo: local.missing.length,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("calculate-rs-scores error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
