const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { getHistoricalData } from "../_shared/yahooHistory.ts";
import { localHistory, monthsBefore, toYBars } from "../_shared/localBars.ts";
import { nyNow } from "../_shared/usMarketDates.ts";
import { perfFromBars, type Perf, type PerfBar } from "../_shared/scanPerf.ts";

const FINNHUB_KEY = Deno.env.get("FINNHUB_API_KEY") || "";
const TICKERS_PER_CHUNK = 100; // tickers per edge function invocation (Yahoo-first → safe to parallelize)
const CONCURRENCY = 25;        // concurrent in-flight Yahoo requests
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 15000;

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchTickerData(
  sb: SupabaseClient,
  symbol: string,
  saved?: PerfBar[],
): Promise<Perf> {
  // 1. Saved daily prices (with today's bar while the market is open) — no download.
  const fromSaved = saved ? perfFromBars(saved) : null;
  if (fromSaved) return fromSaved;

  // 2. One Yahoo request: a year of daily bars (its last bar is the live price during the session).
  try {
    const hist = await getHistoricalData(sb, symbol, "1y", { skipCache: true, skipEod: true });
    const p = perfFromBars(hist.ohlc);
    if (p) return p;
  } catch (e) {
    console.log(`Historical fetch failed for ${symbol}: ${e}`);
  }

  // 3. Finnhub quote: price and 1-day change only.
  const result: Perf = { perf_1d: 0, perf_1w: 0, perf_1m: 0, perf_3m: 0, perf_ytd: 0, price: 0 };
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${FINNHUB_KEY}`);
      if (res.status === 429) {
        if (attempt < MAX_RETRIES) { await delay(RETRY_DELAY_MS); continue; }
        return { ...result, error: "rate_limited_quote" };
      }
      if (!res.ok) return { ...result, error: `http_${res.status}` };
      const data = await res.json();
      if (!data || (data.c === 0 && data.pc === 0)) return { ...result, error: "no_data" };
      result.perf_1d = Math.round((data.dp ?? ((data.c - data.pc) / data.pc) * 100) * 100) / 100;
      result.price = data.c;
      return result;
    } catch (e) {
      if (attempt >= MAX_RETRIES) return { ...result, error: String(e) };
      await delay(5000);
    }
  }
  return { ...result, error: "no_data" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const sb = createClient(supabaseUrl, supabaseKey);

    const url = new URL(req.url);
    const action = url.searchParams.get("action");

    // --- STATUS: Return scan progress ---
    if (action === "status") {
      const { count: totalCount } = await sb.from("ticker_performance").select("*", { count: "exact", head: true });
      const { count: doneCount } = await sb.from("ticker_performance").select("*", { count: "exact", head: true }).eq("status", "done");
      const { count: failedCount } = await sb.from("ticker_performance").select("*", { count: "exact", head: true }).eq("status", "failed");
      const { count: pendingCount } = await sb.from("ticker_performance").select("*", { count: "exact", head: true }).eq("status", "pending");

      // Get theme count from themes table
      const { data: themes } = await sb.from("themes").select("id");
      const themeCount = themes?.length || 0;

      return new Response(JSON.stringify({
        total: totalCount || 0,
        done: doneCount || 0,
        failed: failedCount || 0,
        pending: pendingCount || 0,
        themes: themeCount,
        scanning: (pendingCount || 0) > 0,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // --- RESET: Clear all scan data ---
    if (action === "reset") {
      await sb.from("ticker_performance").delete().neq("symbol", "");
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // --- RESULTS: Return all completed ticker data (for dashboard) ---
    if (action === "results") {
      // Paginate: the API returns at most 1,000 rows per request.
      const allPerf: Record<string, unknown>[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from("ticker_performance").select("*").eq("status", "done")
          .order("symbol").range(from, from + 999);
        if (error) throw error;
        if (!data?.length) break;
        allPerf.push(...data);
        if (data.length < 1000) break;
      }
      return new Response(JSON.stringify({ tickers: allPerf }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // --- START: Populate ticker_performance with all unique symbols, reset to pending ---
    if (action === "start") {
      const { data: dbTickers } = await sb.from("theme_tickers").select("ticker_symbol");
      if (!dbTickers) throw new Error("Failed to read tickers");

      // Also scan every stock in the qualified stock list, so the Dashboard's
      // Industry / Sub-Industry / Sector views get their own fresh numbers
      // (independent of RS Alpha's calculations). Only the symbol list is read.
      const universeSymbols: string[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from("qualified_rs_universe").select("symbol").order("symbol").range(from, from + 999);
        if (error || !data?.length) break;
        universeSymbols.push(...data.map((r: { symbol: string }) => r.symbol));
        if (data.length < 1000) break;
      }

      const uniqueSymbols = [...new Set([
        ...dbTickers.map(t => t.ticker_symbol),
        ...universeSymbols,
      ].map(s => String(s).toUpperCase().trim()).filter(Boolean))];
      
      // Always include SPY as benchmark
      if (!uniqueSymbols.includes("SPY")) uniqueSymbols.push("SPY");
      
      console.log(`START: populating ${uniqueSymbols.length} unique symbols (including SPY benchmark)`);

      // Clear existing
      await sb.from("ticker_performance").delete().neq("symbol", "");

      // Insert all as pending (batch insert)
      const rows = uniqueSymbols.map(s => ({ symbol: s, status: "pending", perf_1d: 0, perf_1w: 0, perf_1m: 0, perf_3m: 0, perf_ytd: 0, price: 0 }));
      // Insert in batches of 50
      for (let i = 0; i < rows.length; i += 50) {
        await sb.from("ticker_performance").insert(rows.slice(i, i + 50));
      }

      return new Response(JSON.stringify({ ok: true, total: uniqueSymbols.length }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // --- CHUNK: Process next batch of pending tickers ---
    if (action === "chunk") {
      const { data: pending } = await sb
        .from("ticker_performance")
        .select("symbol")
        .in("status", ["pending", "failed"])
        .order("symbol")
        .limit(TICKERS_PER_CHUNK);

      if (!pending || pending.length === 0) {
        return new Response(JSON.stringify({ done: true, processed: 0 }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      console.log(`CHUNK: processing ${pending.length} tickers: ${pending.map(p => p.symbol).join(", ")}`);

      let processed = 0;
      let failed = 0;
      const results: { symbol: string; status: string }[] = [];

      // Process tickers IN PARALLEL — Yahoo-first means we don't need the Finnhub 1/sec gate.
      // Fan out CONCURRENCY at a time.
      const pendingSymbols = pending.map(p => p.symbol);
      const inFlight: Promise<void>[] = [];
      let cursor = 0;

      // Saved daily prices for the whole chunk in one read (a year, for 3-month and year-to-date returns).
      const saved = await localHistory(sb, pendingSymbols, monthsBefore(nyNow().date, 13), { deadline: Date.now() + 40_000 }).catch(() => null);
      const runOne = async (symbol: string) => {
        const bars = saved?.bars.get(String(symbol).toUpperCase());
        const data = await fetchTickerData(sb, symbol, bars ? toYBars(bars) : undefined);
        const isFailed = !!data.error;
        await sb.from("ticker_performance").update({
          status: isFailed ? "failed" : "done",
          perf_1d: data.perf_1d,
          perf_1w: data.perf_1w,
          perf_1m: data.perf_1m,
          perf_3m: data.perf_3m,
          perf_ytd: data.perf_ytd,
          price: data.price,
          last_scanned: new Date().toISOString(),
        }).eq("symbol", symbol);
        if (isFailed) {
          failed++;
          results.push({ symbol, status: "failed" });
          console.log(`FAILED ${symbol}: ${data.error}`);
        } else {
          processed++;
          results.push({ symbol, status: "done" });
        }
      };

      const worker = async () => {
        while (cursor < pendingSymbols.length) {
          const idx = cursor++;
          await runOne(pendingSymbols[idx]);
        }
      };

      for (let i = 0; i < Math.min(CONCURRENCY, pendingSymbols.length); i++) {
        inFlight.push(worker());
      }
      await Promise.all(inFlight);

      // Check remaining
      const { count: remainingCount } = await sb.from("ticker_performance").select("*", { count: "exact", head: true }).in("status", ["pending"]);

      return new Response(JSON.stringify({
        done: (remainingCount || 0) === 0,
        processed,
        failed,
        remaining: remainingCount || 0,
        fromSavedPrices: saved?.bars.size ?? 0,
        results,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Full scan error:", error);
    return new Response(
      JSON.stringify({ error: String(error) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
