import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { statsFromBars, type SessionBar } from "../_shared/universeStats.ts";
import { recentSessions } from "../_shared/fillLogic.ts";
import { paceApi } from "../_shared/apiBudget.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ============================================================
// Speed strategy
// ------------------------------------------------------------
// Finnhub free tier = 60 calls/min. Previously we made 3 Finnhub
// calls per stock (quote+profile+metric) → ~20 stocks/min cap.
//
// New approach uses only ONE Finnhub call per stock (profile2),
// and gets price / avg-volume / ADR from Yahoo (no published cap).
// We also fetch Yahoo in parallel batches to maximize throughput.
//
// Target: ~55 stocks/min sustained, well under the 60/min limit.
// ============================================================

const BATCH_SIZE = 50;             // claim size per inner loop
const YAHOO_PARALLEL = 10;         // parallel Yahoo fetches
const FINNHUB_DELAY_MS = 1200;     // ~50 req/min — safe target under 60/min cap
const ADR_LOOKBACK_DAYS = 14;      // ~10 trading days of data
const TICK_DEADLINE_MS = 115_000;  // edge functions allow ~150s; leave headroom

const DEFAULT_FILTERS = {
  MIN_MARKET_CAP_M: 300,
  MIN_PRICE: 5,
  MIN_DOLLAR_VOLUME: 10_000_000,
  MIN_ADR_PCT: 3,
  EXCLUDE_OTC: true,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface YahooStats {
  price: number | null;
  avgVolume10d: number | null;
  adrPct: number | null;
  source: string;
}

async function fetchYahooStats(symbol: string): Promise<YahooStats> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2mo&interval=1d&includePrePost=false`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
    });
    if (!res.ok) return { price: null, avgVolume10d: null, adrPct: null, source: "yahoo_fail" };
    const data = await res.json();
    const result = data?.chart?.result?.[0];
    const quote = result?.indicators?.quote?.[0];
    const meta = result?.meta;
    if (!quote || !meta) return { price: null, avgVolume10d: null, adrPct: null, source: "yahoo_fail" };

    const price = meta.regularMarketPrice ?? null;
    const highs: number[] = quote.high || [];
    const lows: number[] = quote.low || [];
    const closes: number[] = quote.close || [];
    const vols: number[] = quote.volume || [];

    // ADR over last 14 valid bars
    const dailyAdr: number[] = [];
    for (let i = highs.length - 1; i >= 0 && dailyAdr.length < ADR_LOOKBACK_DAYS; i--) {
      const h = highs[i], l = lows[i], c = closes[i];
      if (h != null && l != null && c != null && c > 0) {
        dailyAdr.push(((h - l) / c) * 100);
      }
    }
    const adrPct = dailyAdr.length >= 5
      ? Math.round((dailyAdr.reduce((s, v) => s + v, 0) / dailyAdr.length) * 100) / 100
      : null;

    // 10-day avg volume from last 10 valid bars
    const recentVols: number[] = [];
    for (let i = vols.length - 1; i >= 0 && recentVols.length < 10; i--) {
      if (vols[i] != null && vols[i] > 0) recentVols.push(vols[i]);
    }
    const avgVolume10d = recentVols.length >= 5
      ? Math.round(recentVols.reduce((s, v) => s + v, 0) / recentVols.length)
      : null;

    return { price, avgVolume10d, adrPct, source: "yahoo" };
  } catch (e) {
    console.error(`Yahoo error ${symbol}:`, e);
    return { price: null, avgVolume10d: null, adrPct: null, source: "yahoo_error" };
  }
}

/**
 * Stage 1 without downloads: the last 14 whole-market days saved from Massive (the Fill missing data
 * button keeps them current). Only when every one of those days is saved; stocks Massive does not
 * list (or lists under another spelling) go to Yahoo as before.
 */
async function massiveStats(supabase: any, symbols: string[]): Promise<Record<string, YahooStats>> {
  const days = recentSessions(new Date(), 30).slice(0, 14);
  const alt = (s: string) => s.replace(/-/g, ".");
  const { data, error } = await supabase.rpc("massive_session_subset", { session_dates: days, ticker_symbols: [...new Set(symbols.flatMap((s) => [s, alt(s)]))] });
  if (error || (data ?? []).length < days.length) return {};
  const ordered = [...(data as { session_date: string; bars: Record<string, SessionBar> }[])].sort((a, b) => String(a.session_date).localeCompare(String(b.session_date)));
  const out: Record<string, YahooStats> = {};
  for (const s of symbols) {
    const bars = ordered.flatMap((d) => { const b = d.bars?.[s] ?? d.bars?.[alt(s)]; return b ? [b] : []; });
    if (bars.length < days.length - 1) continue; // gaps (halts, new listings): let Yahoo decide
    const st = statsFromBars(bars);
    if (st) out[s] = { ...st, source: "massive" };
  }
  return out;
}

async function fetchYahooBatch(symbols: string[]): Promise<Record<string, YahooStats>> {
  const out: Record<string, YahooStats> = {};
  for (let i = 0; i < symbols.length; i += YAHOO_PARALLEL) {
    const slice = symbols.slice(i, i + YAHOO_PARALLEL);
    const results = await Promise.all(slice.map((s) => fetchYahooStats(s)));
    slice.forEach((s, idx) => { out[s] = results[idx]; });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const FINNHUB_KEY = Deno.env.get("FINNHUB_API_KEY");
  const SB_URL = Deno.env.get("SUPABASE_URL")!;
  const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(SB_URL, SB_KEY);

  async function finalize(extra: Record<string, unknown> = {}) {
    await supabase.rpc("recompute_rs_scan_progress");
    const { data: prog } = await supabase
      .from("rs_scan_progress").select("status, processed, qualified, total_queued, failed")
      .eq("id", 1).maybeSingle();

    let swapped: number | null = null;
    if (prog?.status === "complete") {
      try {
        const { data: c, error } = await supabase.rpc("swap_qualified_rs_universe");
        if (error) {
          if (!String(error.message || "").includes("refusing to swap")) {
            console.error("swap_qualified_rs_universe error:", error);
          }
        } else {
          swapped = Number(c ?? 0);
          console.log(`Swap complete: published ${swapped} symbols to live universe`);
          // Wipe staging so we never keep a "previous universe" snapshot.
          try { await supabase.rpc("truncate_qualified_rs_staging"); } catch (e) { console.error("truncate staging error:", e); }
          // Re-apply the permanent industry classification to the fresh universe
          // (the swap brings back raw Finnhub labels). Harmless if the table is missing.
          try { await supabase.rpc("sync_universe_classification"); } catch (e) { console.warn("sync classification skipped:", e); }
          (async () => {
            try {
              let offset = 0;
              for (let i = 0; i < 500; i++) {
                const { data: rsData, error: rsErr } = await supabase.functions.invoke(
                  "calculate-rs-scores",
                  { body: { offset } },
                );
                if (rsErr) { console.error("calculate-rs-scores invoke error:", rsErr); break; }
                if (rsData?.done || rsData?.next_offset == null) {
                  console.log(`RS recalc complete: ${rsData?.processed}/${rsData?.total}`);
                  break;
                }
                offset = rsData.next_offset;
              }
            } catch (e) { console.error("RS recalc loop error:", e); }
          })();
        }
      } catch (e) { console.error("swap rpc threw:", e); }
      try { await supabase.rpc("set_universe_cron_active", { p_active: false }); } catch (_) {}
    }

    return new Response(
      JSON.stringify({ ok: true, progress: prog, swapped, ...extra }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    if (!FINNHUB_KEY) throw new Error("FINNHUB_API_KEY not set");

    const { data: gotLock } = await supabase.rpc("try_universe_scan_lock");
    if (!gotLock) {
      return new Response(
        JSON.stringify({ ok: true, message: "another tick is running" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    try {
      // Recover dead workers
      const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString();
      await supabase.from("stock_scan_queue")
        .update({ status: "pending" })
        .eq("status", "processing")
        .lt("enqueued_at", fiveMinAgo);

      const { data: prog } = await supabase
        .from("rs_scan_progress").select("status, filters").eq("id", 1).maybeSingle();
      if (prog?.status === "paused") {
        return await finalize({ message: "scan paused" });
      }
      const userFilters = (prog as any)?.filters || {};
      const FILTERS = {
        MIN_MARKET_CAP_M: userFilters.minMarketCapM ?? DEFAULT_FILTERS.MIN_MARKET_CAP_M,
        MIN_PRICE: userFilters.minPrice ?? DEFAULT_FILTERS.MIN_PRICE,
        MIN_DOLLAR_VOLUME: userFilters.minDollarVolume ?? DEFAULT_FILTERS.MIN_DOLLAR_VOLUME,
        MIN_ADR_PCT: userFilters.minAdrPct ?? DEFAULT_FILTERS.MIN_ADR_PCT,
        EXCLUDE_OTC: userFilters.excludeOtc ?? DEFAULT_FILTERS.EXCLUDE_OTC,
      };

      const tickStart = Date.now();
      // The current live list (name, industry, market cap) — reused for stocks that stay comfortably in it.
      const liveBy = new Map<string, { company_name: string | null; sector: string | null; market_cap: number | null; qualified_at: string | null }>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("qualified_rs_universe").select("symbol, company_name, sector, market_cap, qualified_at").range(from, from + 999);
        if (error || !data?.length) break;
        for (const r of data as any[]) liveBy.set(String(r.symbol).toUpperCase(), r);
        if (data.length < 1000) break;
      }
      let reused = 0;
      let totalProcessed = 0;
      let totalQualified = 0;
      let rateLimited = false;

      while (Date.now() - tickStart < TICK_DEADLINE_MS) {
        const { data: claimed, error: claimErr } = await supabase.rpc("claim_scan_batch", { p_limit: BATCH_SIZE });
        if (claimErr) throw claimErr;
        const claimedSymbols: string[] = (claimed ?? []).map((r: any) => r.symbol);
        if (claimedSymbols.length === 0) break;

        // ---- Stage 1: saved whole-market days first, Yahoo in parallel for the rest ----
        const yahooMap = await massiveStats(supabase, claimedSymbols).catch(() => ({} as Record<string, YahooStats>));
        const needYahoo = claimedSymbols.filter((s) => !yahooMap[s]);
        if (needYahoo.length) Object.assign(yahooMap, await fetchYahooBatch(needYahoo));

        // Pre-filter on Yahoo data so we only spend Finnhub calls on candidates
        const skipUpdates: string[] = [];
        const candidates: string[] = [];
        for (const sym of claimedSymbols) {
          const y = yahooMap[sym];
          if (!y || y.price == null || y.price < FILTERS.MIN_PRICE) { skipUpdates.push(sym); continue; }
          if (y.adrPct == null || y.adrPct < FILTERS.MIN_ADR_PCT) { skipUpdates.push(sym); continue; }
          if (y.avgVolume10d == null) { skipUpdates.push(sym); continue; }
          const dollarVol = y.avgVolume10d * y.price;
          if (dollarVol < FILTERS.MIN_DOLLAR_VOLUME) { skipUpdates.push(sym); continue; }
          candidates.push(sym);
        }

        if (skipUpdates.length) {
          await supabase.from("stock_scan_queue")
            .update({ status: "skipped", processed_at: new Date().toISOString() })
            .in("symbol", skipUpdates);
          totalProcessed += skipUpdates.length;
        }

        // ---- Stage 2: Finnhub profile2 for candidates only (1 call/stock) ----
        for (const sym of candidates) {
          if (Date.now() - tickStart >= TICK_DEADLINE_MS) {
            const remaining = candidates.slice(candidates.indexOf(sym));
            await supabase.from("stock_scan_queue")
              .update({ status: "pending" })
              .eq("status", "processing")
              .in("symbol", remaining);
            return await finalize({ batch: totalProcessed, qualified: totalQualified, reusedProfiles: reused, message: "deadline" });
          }
          const y = yahooMap[sym];
          try {
            // Already in the live list with a market cap well above the minimum (checked in the last
            // 30 days): reuse its name, industry and market cap instead of asking Finnhub again.
            const known = liveBy.get(sym);
            const reuse = known && known.market_cap != null && Number(known.market_cap) >= Math.max(1, FILTERS.MIN_MARKET_CAP_M) * 1.5
              && known.qualified_at && Date.now() - Date.parse(known.qualified_at) < 30 * 86400_000;
            let prof: any;
            if (reuse) {
              prof = { name: known!.company_name, finnhubIndustry: known!.sector, marketCapitalization: Number(known!.market_cap), exchange: "" };
              reused++;
            } else {
              await paceApi("finnhub", false, 20_000); // shared allowance with the rest of the app
              const profRes = await fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${sym}&token=${FINNHUB_KEY}`);
              if (profRes.status === 429) { rateLimited = true; break; }
              prof = await profRes.json();
            }

            const exch = String(prof?.exchange ?? "").toUpperCase();
            const isOtc =
              /OTC|PINK|GREY|GRAY|OOTC|OTCBB|OTCMKTS|OTCPK/.test(exch) ||
              (/^[A-Z]{5}$/.test(sym) && sym.endsWith("F"));
            const mcM = prof?.marketCapitalization;

            if (isOtc && FILTERS.EXCLUDE_OTC) {
              await supabase.from("stock_scan_queue")
                .update({ status: "skipped", last_error: `otc:${exch}`, processed_at: new Date().toISOString() })
                .eq("symbol", sym);
              totalProcessed++; continue;
            }
            if (FILTERS.MIN_MARKET_CAP_M > 0 && (!mcM || mcM < FILTERS.MIN_MARKET_CAP_M)) {
              await supabase.from("stock_scan_queue")
                .update({ status: "skipped", processed_at: new Date().toISOString() })
                .eq("symbol", sym);
              totalProcessed++; continue;
            }

            const dollarVolume = (y.avgVolume10d as number) * (y.price as number);
            await supabase.from("qualified_rs_universe_staging").upsert({
              symbol: sym,
              company_name: prof?.name || sym,
              sector: prof?.finnhubIndustry || null,
              market_cap: mcM,
              current_price: y.price,
              avg_dollar_volume: dollarVolume,
              adr_percent: y.adrPct,
              adr_source: y.source,
              qualified_at: new Date().toISOString(),
            }, { onConflict: "symbol" });

            await supabase.from("stock_scan_queue")
              .update({ status: "done", processed_at: new Date().toISOString() })
              .eq("symbol", sym);
            totalProcessed++;
            totalQualified++;
          } catch (e) {
            console.error(`Error processing ${sym}:`, e);
            await supabase.from("stock_scan_queue")
              .update({ status: "failed", last_error: String(e), processed_at: new Date().toISOString() })
              .eq("symbol", sym);
            totalProcessed++;
          }
        }

        // Any leftover "processing" rows from this claim → release
        await supabase.from("stock_scan_queue")
          .update({ status: "pending" })
          .eq("status", "processing")
          .in("symbol", claimedSymbols);

        if (rateLimited) {
          console.log("Rate limited — pausing 60s");
          await sleep(60_000);
          rateLimited = false;
        }
      }

      return await finalize({ batch: totalProcessed, qualified: totalQualified, reusedProfiles: reused });
    } finally {
      try { await supabase.rpc("release_universe_scan_lock"); } catch (_) {}
    }
  } catch (err) {
    console.error("process-universe-queue error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
