import { cachedTradyticsCalendar } from "../_shared/tradytics.ts";
import { mergeReportPairs } from "../_shared/earningsCalendar.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { localHistory, monthsBefore, toYBars, weeklyFromDaily } from "../_shared/localBars.ts";
import { nyNow } from "../_shared/usMarketDates.ts";
import { classifyStage, completedWeeks, lastWeekOpen, mergeWeeks, weekKey, type Stage, type WeeklyBar } from "../_shared/stageEngine.ts";
import { detectBase, finalizeBase, type BaseFeatures, type DailyBar } from "../_shared/baseEngine.ts";
import { logSignals, type BaseLogInfo } from "../_shared/signalLog.ts";
import { dailySnapshot } from "../_shared/dailySnapshot.ts";
import { fetchEarnGrowth, type EarnGrowth } from "../_shared/earningsGrowth.ts";
import { resolveSubIndustry } from "../_shared/gicsTaxonomy.ts";
import { fetchEarningsCalendar, measureEarnings, scoreFuel, type DBar, type EarnEvent, type EarnInfo } from "../_shared/earningsFuel.ts";

/** ---------------------------------------------------------------
 * stage-scan — Weinstein Stage Analysis + Base Scanner for the whole stock list.
 *
 * Driven by the app (Full Scan, or the "Scan Stages" button):
 *   { action: "symbols" }                       → stock list (RS universe + theme tickers)
 *   { action: "chunk", symbols: [...] }         → stages + base candidates for ≤80 symbols
 *   { action: "finalize", startedAt, prune }    → RS percentiles, earnings, final base scores;
 *                                                 drop rows not refreshed (only when prune);
 *                                                 signal log snapshot + 4/8/13-week outcomes
 *   { action: "status" }                        → row counts + last week classified
 *   { action: "chart", symbol }                 → last 2 years of weekly bars + 30w MA (app charts)
 *   { action: "market_symbols" }                → the market list for breadth (refreshed weekly): every US-listed
 *                                                 US company ≥ $300M market cap (Nasdaq's free stock screener,
 *                                                 ~3,000 stocks) plus the S&P 1500 (Wikipedia, GICS labels)
 *   { action: "market_chunk", symbols, startedAt } → light stage rows (weekly bars only) into market_stages
 *   { action: "market_finalize", startedAt }    → drop market rows that left the index
 *
 * Stages are decided on completed weeks only. While a week is still open (Mon–Fri), each row
 * also gets features.live: the same engine run with the unfinished week as if it closed now,
 * so the app can show "this week so far" without ever changing the official weekly result.
 *
 * One Yahoo call per stock (5 years of weekly bars — long warm-up for the stage state machine). Benchmark = SPY.
 * Daily bars (breakout timing + the screens' daily snapshot, features.dly) are read from the Full Scan's
 * cache (yahoo_history_cache, period 6mo); stocks missing from it get one extra daily call.
 * Storage: one row per stock in stock_stages, one per base candidate in
 * stock_bases (latest scan only).
 * --------------------------------------------------------------*/

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_CHUNK = 80;
const CONCURRENCY = 12;
const BENCH = "SPY";
const FINNHUB_KEY = Deno.env.get("FINNHUB_API_KEY") ?? "";

async function fetchWeekly(symbol: string): Promise<WeeklyBar[] | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5y&interval=1wk&includePrePost=false`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (res.status === 429) { await res.body?.cancel(); await new Promise((r) => setTimeout(r, 1500)); continue; }
      if (!res.ok) { await res.body?.cancel(); return null; }
      const j = await res.json();
      const r = j?.chart?.result?.[0];
      const ts: number[] = r?.timestamp ?? [];
      const q = r?.indicators?.quote?.[0] ?? {};
      const out: WeeklyBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i], h = q.high?.[i], l = q.low?.[i], o = q.open?.[i];
        if (c == null || h == null || l == null) continue;
        out.push({ t: ts[i], o: o ?? c, h, l, c, v: q.volume?.[i] ?? 0 });
      }
      return out;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return null;
}

async function fetchDaily(symbol: string, range = "6mo"): Promise<DailyBar[] | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includePrePost=false`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (res.status === 429) { await res.body?.cancel(); await new Promise((r) => setTimeout(r, 1500)); continue; }
      if (!res.ok) { await res.body?.cancel(); return null; }
      const j = await res.json();
      const r = j?.chart?.result?.[0];
      const ts: number[] = r?.timestamp ?? [];
      const q = r?.indicators?.quote?.[0] ?? {};
      const out: DailyBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        if (q.close?.[i] == null) continue;
        out.push({ ts: ts[i], open: q.open?.[i] ?? null, high: q.high?.[i] ?? null, low: q.low?.[i] ?? null, close: q.close[i], volume: q.volume?.[i] ?? null });
      }
      return out;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return null;
}

// Benchmark cached per warm instance (10 min).
type Bench = { at: number; raw: WeeklyBar[]; bars: WeeklyBar[]; stage: Stage | null; substage: string | null; liveBars: WeeklyBar[]; liveStage: Stage | null };
let benchCache: Bench | null = null;
/** Weekly (5 years, built from the saved daily prices) and the last 6 months of daily bars, per stock.
 *  Stocks without complete saved prices are left out; the scan downloads those from Yahoo as before. */
async function savedPrices(db: SupabaseClient, symbols: string[]) {
  const today = nyNow().date, dailyFrom = monthsBefore(today, 6);
  const h = await localHistory(db, symbols, monthsBefore(today, 60), { deadline: Date.now() + 40_000 });
  const weekly = new Map<string, WeeklyBar[]>(), daily = new Map<string, DailyBar[]>();
  for (const [s, bars] of h.bars) {
    weekly.set(s, weeklyFromDaily(bars));
    daily.set(s, toYBars(bars.filter((b) => b.d >= dailyFrom)) as DailyBar[]);
  }
  return { weekly, daily };
}

async function getBench(db?: SupabaseClient): Promise<Bench> {
  if (benchCache && Date.now() - benchCache.at < 10 * 60_000) return benchCache;
  const saved = db ? (await savedPrices(db, [BENCH]).catch(() => null))?.weekly.get(BENCH) : undefined;
  const raw = saved?.length ? saved : await fetchWeekly(BENCH);
  const bars = raw ? completedWeeks(raw) : [];
  const r = bars.length ? classifyStage(bars, null, null) : null;
  // The unfinished week (Mon–Fri), for the "this week so far" view.
  const all = raw ? mergeWeeks(raw) : [];
  const open = lastWeekOpen(all);
  const rl = open ? classifyStage(all, null, null) : null;
  const out: Bench = {
    at: Date.now(), raw: raw ?? [], bars, stage: r?.stage ?? null, substage: r?.substage ?? null,
    liveBars: open ? all : [], liveStage: rl?.stage ?? null,
  };
  if (bars.length) benchCache = out; // never cache a failed benchmark fetch
  return out;
}

/** New York calendar date of a unix time (seconds). */
function nyDay(t: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t * 1000));
}

/**
 * Daily bars up to the last COMPLETED session. During market hours Yahoo's last daily bar is the
 * unfinished day (live price, partial volume) — breakouts, volume and dry-up readings must not
 * use it. A bar dated today (New York) is dropped until 16:15 ET.
 */
function completedDays(d: DailyBar[] | null | undefined): DailyBar[] | null {
  if (!d?.length) return d ?? null;
  const last = d[d.length - 1];
  const now = Date.now() / 1000;
  const today = nyDay(now);
  if (nyDay(last.ts) !== today) return d;
  const hm = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(now * 1000));
  const [hh, mm] = hm.split(":").map(Number);
  return (hh % 24) * 60 + mm >= 16 * 60 + 15 ? d : d.slice(0, -1);
}

/**
 * A breakout stays a breakout: for 5 weeks after the breakout day the base is carried forward
 * (pivot unchanged) instead of being rebuilt over the breakout week with a higher pivot — which
 * made already-moving stocks reappear as fresh "Ready" setups. Failure is sticky: one close more
 * than 3% under the pivot since the breakout marks it failed for the rest of the window.
 */
const CARRY_DAYS = 35;
function carryBreakout(prev: BaseFeatures | null | undefined, fresh: BaseFeatures | null, daily: DailyBar[] | null): BaseFeatures | null {
  const t = prev?.trigger;
  const days = (daily ?? []).filter((d): d is DailyBar & { close: number } => typeof d.close === "number" && d.close > 0);
  if (!prev || !t || t.status === "none" || !t.date || !days.length) return fresh;
  const last = days[days.length - 1];
  const ageDays = (last.ts - Date.parse(t.date + "T20:00:00Z") / 1000) / 86400;
  if (ageDays < 0 || ageDays > CARRY_DAYS) return fresh;
  // The same breakout seen again by the engine (same pivot) — keep the engine's fresh reading.
  if (fresh && fresh.trigger.status !== "none" && Math.abs(fresh.pivot / prev.pivot - 1) < 0.005) return fresh;
  const piv = prev.pivot;
  const since = days.filter((d) => d.ts >= Date.parse(t.date + "T00:00:00Z") / 1000);
  const minClose = since.length ? Math.min(...since.map((d) => d.close)) : last.close;
  const latest = last.close;
  let status: BaseFeatures["trigger"]["status"] = t.status === "failed" || minClose < piv * 0.97 ? "failed" : latest > piv * 1.05 ? "extended" : "triggered";
  if (status !== "failed" && latest < piv * 0.97) status = "failed";
  return {
    ...prev,
    latestClose: latest,
    latestDate: new Date(last.ts * 1000).toISOString().slice(0, 10),
    distToPivotPct: Math.round((piv / latest - 1) * 1000) / 10,
    trigger: { ...t, status, extensionPct: Math.round((latest / piv - 1) * 1000) / 10, retest: status !== "failed" && latest < piv },
    carried: true,
  } as BaseFeatures;
}

/**
 * "This week so far": the engine on all bars including the unfinished week, as if it closed
 * now. Null when the market week is complete (weekends) — then the official result is current.
 */
function liveResult(sym: string, raw: WeeklyBar[] | null, bench: Bench) {
  if (!raw?.length) return null;
  const all = sym === BENCH ? bench.liveBars : mergeWeeks(raw);
  if (!all.length || !lastWeekOpen(all)) return null;
  const r = sym === BENCH ? classifyStage(all, null, null) : classifyStage(all, bench.liveBars.length ? bench.liveBars : bench.bars, bench.liveStage ?? bench.stage);
  if (!r) return null;
  const lastT = Math.max(...raw.map((b) => b.t));
  return {
    stage: r.stage, substage: r.substage, confidence: r.confidence, quality: r.quality,
    event: r.event, event_kind: r.eventKind, event_weeks_ago: r.eventWeeksAgo, weeks_in_stage: r.weeksInStage,
    flag: (r.features as { flags?: string }).flags?.slice(-1) ?? null,
    close: (r.features as { close?: number }).close ?? null,
    day: nyDay(lastT),
  };
}

async function fetchAll<T>(db: SupabaseClient, table: string, cols: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).range(from, from + 999);
    if (error) throw error;
    if (!data?.length) break;
    out.push(...(data as T[]));
    if (data.length < 1000) break;
  }
  return out;
}

const isMissingTable = (e: unknown) => {
  const m = String((e as { message?: string })?.message ?? e).toLowerCase();
  return m.includes("does not exist") || m.includes("schema cache") || m.includes("42p01");
};

// ── Market universe (S&P 1500) ───────────────────────────────────────────────
const SP_PAGES: [string, string][] = [["500", "List_of_S&P_500_companies"], ["400", "List_of_S&P_400_companies"], ["600", "List_of_S&P_600_companies"]];
const strip = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#160;|&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

/** Constituents from Wikipedia's index pages (table#constituents: Symbol, Security, GICS Sector, GICS Sub-Industry). */
async function fetchIndex(idx: string, page: string) {
  const r = await fetch(`https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=text&page=${encodeURIComponent(page)}`, { headers: { "User-Agent": "ThemePulse/1.0 (personal stock app)" } });
  if (!r.ok) throw new Error(`wikipedia ${idx}: ${r.status}`);
  const j = await r.json();
  const html: string = j?.parse?.text?.["*"] ?? "";
  const start = html.indexOf('id="constituents"');
  if (start < 0) throw new Error(`wikipedia ${idx}: table not found`);
  const table = html.slice(start, html.indexOf("</table>", start));
  const rows = table.split(/<tr[\s>]/).slice(1);
  const head = (rows[0].match(/<th[\s\S]*?<\/th>/g) ?? []).map(strip);
  const col = (name: string) => head.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const iSym = col("Symbol"), iName = col("Security"), iSec = col("GICS Sector"), iSub = col("GICS Sub-Industry");
  if (iSym < 0 || iSub < 0) throw new Error(`wikipedia ${idx}: unexpected columns ${head.join("|")}`);
  const out: { symbol: string; name: string | null; gics_sector: string | null; gics_sub: string | null; idx: string }[] = [];
  for (const row of rows.slice(1)) {
    const cells = (row.match(/<t[dh][\s\S]*?<\/t[dh]>/g) ?? []).map(strip);
    const sym = (cells[iSym] ?? "").toUpperCase().replace(/\./g, "-");
    if (!/^[A-Z][A-Z0-9-]{0,9}$/.test(sym)) continue;
    out.push({ symbol: sym, name: cells[iName] ?? null, gics_sector: iSec >= 0 ? cells[iSec] ?? null : null, gics_sub: cells[iSub] ?? null, idx });
  }
  return out;
}

const NASDAQ_SECTOR: Record<string, string> = {
  Technology: "Information Technology", Finance: "Financials", "Basic Materials": "Materials",
  Telecommunications: "Communication Services", "Health Care": "Health Care", Industrials: "Industrials",
  "Consumer Discretionary": "Consumer Discretionary", "Consumer Staples": "Consumer Staples",
  Energy: "Energy", Utilities: "Utilities", "Real Estate": "Real Estate",
};

/**
 * The broad market: Nasdaq's free stock screener (NYSE + Nasdaq + AMEX, ~7,000 listings) filtered
 * to US companies' common stock with a market cap of at least $300M (~3,000 stocks).
 */
async function fetchNasdaqMarket() {
  const r = await fetch("https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25000&download=true", {
    headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" },
    signal: AbortSignal.timeout(25_000),
  });
  if (!r.ok) throw new Error(`nasdaq screener ${r.status}`);
  const j = await r.json();
  // deno-lint-ignore no-explicit-any
  const rows: any[] = j?.data?.rows ?? [];
  const out: { symbol: string; name: string | null; gics_sector: string | null; gics_sub: string | null; idx: string }[] = [];
  for (const x of rows) {
    const sym = String(x.symbol ?? "").trim().toUpperCase();
    if (!/^[A-Z]{1,5}$/.test(sym)) continue;                         // drops preferreds (^), classes (/), units
    if (String(x.country ?? "") !== "United States") continue;
    const cap = Number(String(x.marketCap ?? "").replace(/[^0-9.]/g, ""));
    if (!(cap >= 300e6)) continue;
    const name = String(x.name ?? "");
    if (/warrant|\bright|\bunits?\b|preferred|depositary|notes due|debenture|\betf\b|\bfund\b|trust units/i.test(name)) continue;
    const ind = String(x.industry ?? "").trim();
    const sector = NASDAQ_SECTOR[String(x.sector ?? "")] ?? null;
    const sub = resolveSubIndustry(ind).sub ?? resolveSubIndustry(ind.split(":").pop() ?? "").sub;
    out.push({ symbol: sym, name: name.replace(/\s+(Common Stock|Class [A-Z] Common Stock|Ordinary Shares)\s*$/i, "").trim() || null, gics_sector: sector, gics_sub: sub ?? sector, idx: "us" });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  const db = createClient(SUPABASE_URL, SERVICE_KEY);

  try {
    const body = await req.json().catch(() => ({})) as { action?: string; symbols?: string[]; symbol?: string; startedAt?: string; prune?: boolean };
    const action = body.action ?? "status";

    if (action === "symbols") {
      const universe = await fetchAll<{ symbol: string }>(db, "qualified_rs_universe", "symbol");
      const themed = await fetchAll<{ ticker_symbol: string }>(db, "theme_tickers", "ticker_symbol");
      const set = new Set<string>([BENCH]);
      // only well-formed tickers (a mis-pasted row of run-together symbols would be one huge "ticker")
      const add = (x: string | null) => { const s = (x ?? "").toUpperCase().trim(); if (/^[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(s)) set.add(s); };
      for (const r of universe) add(r.symbol);
      for (const r of themed) add(r.ticker_symbol);
      // serverTime: the scan's start mark for "finalize" (server clock, so a wrong
      // computer clock can never make fresh rows look stale).
      return json({ ok: true, symbols: [...set].sort(), serverTime: new Date().toISOString() });
    }

    if (action === "chunk") {
      const symbols = [...new Set((body.symbols ?? []).map((s) => String(s).toUpperCase().trim()).filter(Boolean))].slice(0, MAX_CHUNK);
      const bench = await getBench(db);
      const saved = await savedPrices(db, symbols.filter((s) => s !== BENCH)).catch(() => ({ weekly: new Map<string, WeeklyBar[]>(), daily: new Map<string, DailyBar[]>() }));
      const rows: Record<string, unknown>[] = [];
      const baseRows: Record<string, unknown>[] = [];
      const failed: string[] = [];

      // Recent daily bars from the Full Scan cache (fresh within 4 days), for breakout timing.
      const dailyBy = new Map<string, DailyBar[]>();
      {
        const since = new Date(Date.now() - 4 * 86400_000).toISOString();
        const { data } = await db.from("yahoo_history_cache").select("symbol, ohlc")
          .eq("period", "6mo").gte("fetched_at", since).in("symbol", symbols);
        for (const r of (data ?? []) as { symbol: string; ohlc: DailyBar[] | null }[]) {
          if (Array.isArray(r.ohlc)) dailyBy.set(String(r.symbol).toUpperCase(), r.ohlc);
        }
      }
      // Earnings growth snapshot (features.ern): reuse one fetched in the last 7 days.
      const ernBy = new Map<string, EarnGrowth>();
      {
        const { data } = await db.from("stock_stages").select("symbol, ern:features->ern").in("symbol", symbols);
        for (const r of (data ?? []) as { symbol: string; ern: EarnGrowth | null }[]) {
          if (r.ern?.at && Date.now() - Date.parse(r.ern.at) < 7 * 86400_000) ernBy.set(r.symbol, r.ern);
        }
      }
      // Previous base rows (to carry breakouts forward instead of re-arming them).
      const prevBaseBy = new Map<string, BaseFeatures>();
      {
        const { data } = await db.from("stock_bases").select("symbol, features").in("symbol", symbols);
        for (const r of (data ?? []) as { symbol: string; features: BaseFeatures | null }[]) if (r.features) prevBaseBy.set(r.symbol, r.features);
      }
      const breakoutRows: Record<string, unknown>[] = [];
      // One week cutoff for every stock in the scan: the benchmark's last completed week. A stock
      // that already has a newer completed week than a (cached) benchmark refreshes it once.
      let benchRefreshed = false;
      const lastWeekOf = (b: WeeklyBar[]) => (b.length ? weekKey(b[b.length - 1].t) : 0);
      let cursor = 0;
      const worker = async () => {
        while (cursor < symbols.length) {
          const sym = symbols[cursor++];
          const raw = sym === BENCH ? bench.bars : saved.weekly.get(sym) ?? await fetchWeekly(sym);
          let bars = raw ? (sym === BENCH ? raw : completedWeeks(raw)) : null;
          if (bars && sym !== BENCH && lastWeekOf(bars) > lastWeekOf(bench.bars) && !benchRefreshed) {
            benchRefreshed = true;
            benchCache = null;
            const nb = await getBench(db);
            if (nb.bars.length) Object.assign(bench, nb);
          }
          if (bars && sym !== BENCH && bench.bars.length) {
            const cut = lastWeekOf(bench.bars);
            bars = bars.filter((b) => weekKey(b.t) <= cut);
          }
          const r = bars ? classifyStage(bars, sym === BENCH ? null : bench.bars, bench.stage) : null;
          if (!r) { failed.push(sym); continue; }
          // Daily bars: saved prices, then the Full Scan cache, otherwise one daily call (never fatal).
          if (saved.daily.has(sym)) dailyBy.set(sym, saved.daily.get(sym)!);
          if (sym !== BENCH && !dailyBy.has(sym)) {
            try { const d = await fetchDaily(sym); if (d?.length) dailyBy.set(sym, d); } catch { /* ignore */ }
          }
          // Completed sessions only (no live intraday bar).
          const daily = completedDays(dailyBy.get(sym));
          let dly = null;
          try { dly = sym === BENCH ? null : dailySnapshot(daily ?? undefined); } catch { /* ignore */ }
          let ern: EarnGrowth | null = ernBy.get(sym) ?? null;
          if (!ern && sym !== BENCH) ern = await fetchEarnGrowth(sym);
          const live = liveResult(sym, sym === BENCH ? bench.raw : raw, bench);
          rows.push({
            symbol: sym, stage: r.stage, substage: r.substage, confidence: r.confidence, quality: r.quality,
            event: r.event, event_kind: r.eventKind, event_weeks_ago: r.eventWeeksAgo, weeks_in_stage: r.weeksInStage,
            last_directional: r.lastDirectional, history: r.history, features: { ...r.features, dly, ern, live }, reasons: r.reasons,
            as_of: r.asOf, updated_at: new Date().toISOString(),
          });
          if (sym === BENCH || !bars) continue;
          // Base candidate (never let a base-engine problem break the stage scan)
          try {
            const fresh = detectBase({
              weekly: bars, bench: bench.bars, daily: daily ?? null,
              stage: { stage: r.stage, weeksInStage: r.weeksInStage }, marketStage: bench.stage,
            });
            const b = carryBreakout(prevBaseBy.get(sym), fresh, daily ?? null);
            if (b && b.trigger.status !== "none" && b.trigger.date) {
              breakoutRows.push({
                symbol: sym, breakout_date: b.trigger.date, pivot: b.pivot, label: b.labels?.[0] ?? null,
                rvol: b.trigger.rvol, status: b.trigger.status, last_close: b.latestClose, last_date: b.latestDate,
                ext_pct: b.trigger.extensionPct, updated_at: new Date().toISOString(),
              });
            }
            if (b) {
              baseRows.push({
                symbol: sym, features: b, pivot: b.pivot, support: b.support, dist_to_pivot: b.distToPivotPct,
                stop_risk: b.stopRiskPct, as_of: r.asOf, updated_at: new Date().toISOString(),
                score: null, band: null, state: null, primary_label: null, labels: null, tier: null,
                rs_pct: null, breakdown: null, warnings: null, earnings_date: null,
              });
            }
          } catch (e) {
            console.warn(`base engine failed for ${sym}`, e);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, worker));
      if (rows.length) {
        const { error } = await db.from("stock_stages").upsert(rows, { onConflict: "symbol" });
        if (error) throw error;
      }
      // Breakout log (failure rate, honest "just broke out"): one row per symbol + breakout day.
      // Failure is sticky — never overwrite a recorded failure with a later recovery.
      if (breakoutRows.length) {
        const { data: prior } = await db.from("base_breakouts").select("symbol, breakout_date, status, max_ext_pct, failed_date")
          .in("symbol", breakoutRows.map((r) => r.symbol as string));
        const byKey = new Map(((prior ?? []) as { symbol: string; breakout_date: string; status: string; max_ext_pct: number | null; failed_date: string | null }[])
          .map((p) => [`${p.symbol}|${p.breakout_date}`, p]));
        for (const r of breakoutRows) {
          const p = byKey.get(`${r.symbol}|${r.breakout_date}`);
          const ext = typeof r.ext_pct === "number" ? r.ext_pct : null;
          r.max_ext_pct = Math.max(p?.max_ext_pct ?? -Infinity, ext ?? -Infinity);
          if (!Number.isFinite(r.max_ext_pct as number)) r.max_ext_pct = null;
          if (p?.status === "failed") { r.status = "failed"; r.failed_date = p.failed_date; }
          else r.failed_date = r.status === "failed" ? r.last_date : null;
        }
        const { error } = await db.from("base_breakouts").upsert(breakoutRows, { onConflict: "symbol,breakout_date" });
        if (error && !isMissingTable(error)) console.warn("base_breakouts upsert failed", error.message);
      }
      let basesStored = 0;
      if (baseRows.length) {
        const { error } = await db.from("stock_bases").upsert(baseRows, { onConflict: "symbol" });
        if (error) console.warn("stock_bases upsert failed", error.message); else basesStored = baseRows.length;
      }
      // Stocks scanned now without a qualifying base lose any older base row right away
      // (so a partial scan never leaves a stale setup behind).
      const withBase = new Set(baseRows.map((r) => r.symbol as string));
      const noBase = rows.map((r) => r.symbol as string).filter((s) => !withBase.has(s));
      if (noBase.length) {
        const { error } = await db.from("stock_bases").delete().in("symbol", noBase);
        if (error && !isMissingTable(error)) console.warn("stock_bases cleanup failed", error.message);
      }
      return json({ ok: true, processed: rows.length, bases: basesStored, failed, fromSavedPrices: saved.weekly.size, market: { stage: bench.stage, substage: bench.substage } });
    }

    if (action === "market_symbols") {
      // Refresh the S&P 1500 list at most weekly; keep the old list if Wikipedia is unreachable.
      const { data: newest } = await db.from("market_universe").select("updated_at").order("updated_at", { ascending: false }).limit(1);
      const age = newest?.[0]?.updated_at ? Date.now() - Date.parse(newest[0].updated_at) : Infinity;
      if (age > 7 * 86400_000) {
        try {
          // S&P 1500 first (best labels), then the rest of the US market from Nasdaq's screener.
          const lists = await Promise.all(SP_PAGES.map(([i, p]) => fetchIndex(i, p).catch((e) => { console.warn(e); return []; })));
          const wide = await fetchNasdaqMarket().catch((e) => { console.warn("nasdaq screener failed", e); return []; });
          // The app's own permanent labels win over both (same groups as the rest of the app).
          const own = new Map((await fetchAll<{ symbol: string; sub_industry: string | null; status: string }>(db, "ticker_classification", "symbol, sub_industry, status"))
            .filter((r) => r.status === "done" && r.sub_industry).map((r) => [r.symbol.toUpperCase(), r.sub_industry as string]));
          const all = new Map<string, Record<string, unknown>>();
          const now = new Date().toISOString();
          for (const r of [...lists.flat(), ...wide]) {
            if (all.has(r.symbol)) continue;
            all.set(r.symbol, { ...r, gics_sub: own.get(r.symbol) ?? r.gics_sub, updated_at: now });
          }
          if (all.size > 1200) {
            const rows = [...all.values()];
            for (let k = 0; k < rows.length; k += 500) {
              const { error } = await db.from("market_universe").upsert(rows.slice(k, k + 500), { onConflict: "symbol" });
              if (error) throw error;
            }
            await db.from("market_universe").delete().not("symbol", "in", `(${[...all.keys()].map((x) => `"${x}"`).join(",")})`);
          }
        } catch (e) {
          console.warn("market universe refresh failed", e);
        }
      }
      const uni = await fetchAll<{ symbol: string }>(db, "market_universe", "symbol");
      return json({ ok: true, symbols: uni.map((u) => u.symbol).sort(), serverTime: new Date().toISOString() });
    }

    if (action === "market_chunk") {
      // Light rows for market breadth: weekly bars only (no bases, earnings or daily data).
      // Stocks the list scan just classified are copied instead of fetched again.
      const symbols = [...new Set((body.symbols ?? []).map((x) => String(x).toUpperCase().trim()).filter(Boolean))].slice(0, MAX_CHUNK);
      const since = body.startedAt ?? new Date(Date.now() - 3 * 3600_000).toISOString();
      const bench = await getBench();
      const { data: done } = await db.from("stock_stages")
        .select("symbol, stage, substage, confidence, quality, event, event_kind, event_weeks_ago, weeks_in_stage, history, features, as_of")
        .in("symbol", symbols).gte("updated_at", since);
      const doneBy = new Map(((done ?? []) as Record<string, unknown>[]).map((r) => [r.symbol as string, r]));
      const { data: curRows } = await db.from("market_stages").select("symbol, as_of, updated_at, live_day:features->live->>day").in("symbol", symbols);
      const curBy = new Map(((curRows ?? []) as { symbol: string; as_of: string; updated_at: string; live_day: string | null }[]).map((r) => [r.symbol, r]));
      const benchAsOf = bench.bars.length ? new Date((weekKey(bench.bars[bench.bars.length - 1].t) + 4 * 86400) * 1000).toISOString().slice(0, 10) : null;
      const benchLiveDay = bench.liveBars.length ? nyDay(Math.max(...bench.raw.map((b) => b.t))) : null;
      const rows: Record<string, unknown>[] = [];
      const failed: string[] = [];
      let cursor = 0, copied = 0, skipped = 0;
      const lite = (f: Record<string, unknown> | null | undefined) => {
        if (!f) return null;
        // Keep the weekly closes (wc): group leadership needs them in the whole-market view.
        const { dly: _d, ern: _e, ...rest } = f as Record<string, unknown>;
        return rest;
      };
      const worker = async () => {
        while (cursor < symbols.length) {
          const sym = symbols[cursor++];
          const prev = doneBy.get(sym);
          if (prev) {
            copied++;
            rows.push({ ...prev, features: lite(prev.features as Record<string, unknown>), updated_at: new Date().toISOString() });
            continue;
          }
          // Already current? (weekend re-scans, or a second scan the same evening) — no download.
          const cur = curBy.get(sym);
          if (cur && cur.as_of === benchAsOf && (
            !benchLiveDay ? Date.now() - Date.parse(cur.updated_at) < 7 * 86400_000
              : cur.live_day === benchLiveDay && Date.now() - Date.parse(cur.updated_at) < 45 * 60_000
          )) { skipped++; continue; }
          const raw = await fetchWeekly(sym);
          const bars = raw ? completedWeeks(raw) : null;
          const r = bars ? classifyStage(bars, bench.bars, bench.stage) : null;
          if (!r) { failed.push(sym); continue; }
          rows.push({
            symbol: sym, stage: r.stage, substage: r.substage, confidence: r.confidence, quality: r.quality,
            event: r.event, event_kind: r.eventKind, event_weeks_ago: r.eventWeeksAgo, weeks_in_stage: r.weeksInStage,
            history: r.history, features: { ...lite(r.features as unknown as Record<string, unknown>), live: liveResult(sym, raw, bench) },
            as_of: r.asOf, updated_at: new Date().toISOString(),
          });
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, worker));
      if (rows.length) {
        const { error } = await db.from("market_stages").upsert(rows, { onConflict: "symbol" });
        if (error) throw error;
      }
      return json({ ok: true, processed: rows.length + skipped, fetched: rows.length - copied, copied, skipped, failed });
    }

    if (action === "market_finalize") {
      if (!body.startedAt) return json({ ok: false, error: "startedAt required" }, 400);
      const uni = new Set((await fetchAll<{ symbol: string }>(db, "market_universe", "symbol")).map((u) => u.symbol));
      const stale = (await fetchAll<{ symbol: string; updated_at: string }>(db, "market_stages", "symbol, updated_at"))
        .filter((r) => !uni.has(r.symbol) || r.updated_at < body.startedAt!).map((r) => r.symbol);
      // Only drop stocks that left the index (a failed fetch keeps last week's row).
      const gone = stale.filter((x) => !uni.has(x));
      for (let k = 0; k < gone.length; k += 200) await db.from("market_stages").delete().in("symbol", gone.slice(k, k + 200));
      return json({ ok: true, removed: gone.length });
    }

    if (action === "chart") {
      // Weekly bars for one stock (the app's stage / base charts) — last 2 years + 30-week MA.
      const sym = String(body.symbol ?? "").toUpperCase().trim();
      if (!/^[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(sym)) return json({ ok: false, error: "bad symbol" }, 400);
      const raw = await fetchWeekly(sym);
      const bars = raw ? completedWeeks(raw) : [];
      if (!bars.length) return json({ ok: false, error: "no data" });
      const n = bars.length, k0 = Math.max(0, n - 104);
      const sig = (x: number) => Number(x.toPrecision(5));
      const ma = bars.slice(k0).map((_, k) => {
        const j = k0 + k;
        if (j < 29) return null;
        let t = 0;
        for (let q = j - 29; q <= j; q++) t += bars[q].c;
        return sig(t / 30);
      });
      const sl = bars.slice(k0);
      return json({ ok: true, symbol: sym, t: sl.map((b) => b.t), o: sl.map((b) => sig(b.o)), h: sl.map((b) => sig(b.h)), l: sl.map((b) => sig(b.l)), c: sl.map((b) => sig(b.c)), ma });
    }

    if (action === "finalize") {
      const startedAt = body.startedAt;
      if (!startedAt) return json({ ok: false, error: "startedAt required" }, 400);
      if (Date.parse(startedAt) > Date.now()) return json({ ok: false, error: "startedAt is in the future" }, 400);
      const prune = body.prune !== false;

      // 1. Stages: prune rows not refreshed by this scan (only after a clearly successful scan).
      const { count: fresh } = await db.from("stock_stages").select("symbol", { count: "exact", head: true }).gte("updated_at", startedAt);
      const { count: stale } = await db.from("stock_stages").select("symbol", { count: "exact", head: true }).lt("updated_at", startedAt);
      let removed = 0;
      if (prune && (fresh ?? 0) > 0 && (fresh ?? 0) >= (stale ?? 0)) {
        const { error } = await db.from("stock_stages").delete().lt("updated_at", startedAt);
        if (error) throw error;
        removed = stale ?? 0;
      }

      // 2. Bases: cross-sectional 26-week RS percentile over the whole stock list.
      const bases = { finalized: 0, dropped: 0, pruned: 0, error: null as string | null };
      let rsPctOf: (x: number | null | undefined) => number | null = () => null;
      const baseBy = new Map<string, BaseLogInfo>();
      try {
        const stageRows = await fetchAll<{ symbol: string; r26: number | null }>(db, "stock_stages", "symbol, r26:features->r26Pct");
        const vals = stageRows.map((r) => Number(r.r26)).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
        const pctOf = (x: number | null | undefined) => {
          if (x === null || x === undefined || !Number.isFinite(Number(x)) || !vals.length) return null;
          // share of the list with a lower-or-equal 26-week return (binary search)
          let lo = 0, hi = vals.length;
          while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] <= Number(x)) lo = m + 1; else hi = m; }
          return Math.max(1, Math.min(99, Math.round((lo / vals.length) * 100)));
        };
        rsPctOf = pctOf;

        // Earnings: the next report date (warnings) and how the latest report landed (earnings fuel)
        const earnings = new Map<string, string>();
        const lastReport = new Map<string, EarnEvent>();
        {
          try {
            const bound = (n:number) => new Date(Date.now()+n*86400_000).toISOString().slice(0,10);
            const today = bound(0);
            const [primary,supplement] = await Promise.all([
              FINNHUB_KEY ? fetchEarningsCalendar(FINNHUB_KEY,-75,31) : [],
              cachedTradyticsCalendar(db,bound(-75),bound(31)).catch(()=>[]),
            ]);
            const events = new Map<string,EarnEvent>(primary.map(row=>[row.symbol+":"+row.date,row] as const));
            for (const row of supplement) {
              const id = row.symbol+":"+row.date;
              const old = events.get(id);
              if (old) {old.hour ??= row.hour;mergeReportPairs(old,row);}
              else events.set(id,row);
            }
            for (const e of events.values()) {
              if (e.date >= today) {
                const prev = earnings.get(e.symbol);
                if (!prev || e.date < prev) earnings.set(e.symbol, e.date);
              } else {
                const prev = lastReport.get(e.symbol);
                if (!prev || e.date > prev.date) lastReport.set(e.symbol, e);
              }
            }
          } catch (e) { console.warn("earnings calendar failed", e); }
        }

        const baseRows = await fetchAll<{ symbol: string; features: BaseFeatures; as_of: string }>(db, "stock_bases", "symbol, features, as_of");
        // Earnings fuel for base candidates that reported in the last ~75 days (daily bars from the
        // Full Scan cache; a few missing ones fetched from Yahoo).
        const fuelBy = new Map<string, EarnInfo>();
        try {
          const want = baseRows.map((r) => r.symbol).filter((x) => lastReport.has(x));
          if (want.length) {
            const dailyOf = new Map<string, DBar[]>();
            for (let k = 0; k < want.length + 1; k += 100) {
              const syms = [...want.slice(k, k + 100), ...(k === 0 ? [BENCH] : [])];
              const { data } = await db.from("yahoo_history_cache").select("symbol, period, ohlc").in("symbol", syms).in("period", ["6mo", "1y"]);
              for (const r of (data ?? []) as { symbol: string; period: string; ohlc: DBar[] | null }[]) {
                if (!Array.isArray(r.ohlc) || !r.ohlc.length) continue;
                const cur = dailyOf.get(r.symbol);
                const lastTs = (a: DBar[]) => a[a.length - 1]?.ts ?? 0;
                if (!cur || lastTs(r.ohlc) > lastTs(cur)) dailyOf.set(r.symbol, r.ohlc);
              }
            }
            const staleCut = Date.now() / 1000 - 6 * 86400;
            const isStale = (a?: DBar[]) => !a || !a.length || a[a.length - 1].ts < staleCut;
            if (isStale(dailyOf.get(BENCH))) { const b = await fetchDaily(BENCH); if (b) dailyOf.set(BENCH, b); }
            let fetched = 0;
            for (const sym of want) {
              if (!isStale(dailyOf.get(sym)) || fetched >= 40) continue;
              const b = await fetchDaily(sym); fetched++;
              if (b) dailyOf.set(sym, b);
            }
            const spyD = dailyOf.get(BENCH) ?? [];
            for (const sym of want) {
              const d = dailyOf.get(sym);
              if (!d || isStale(d)) continue;
              const info = measureEarnings(lastReport.get(sym)!, d, spyD);
              if (info) fuelBy.set(sym, info);
            }
            scoreFuel([...fuelBy.values()]);
          }
        } catch (e) { console.warn("earnings fuel failed", e); }

        const updates: Record<string, unknown>[] = [];
        const drop: string[] = [];
        const todayMs = Date.parse(new Date().toISOString().slice(0, 10));
        const r26By = new Map(stageRows.map((r) => [r.symbol, r.r26 === null ? null : Number(r.r26)]));
        for (const row of baseRows) {
          const f = row.features;
          if (!f || !Array.isArray(f.labels)) { drop.push(row.symbol); continue; }
          const rsPct = pctOf(r26By.get(row.symbol) ?? f.r26Pct);
          const ed = earnings.get(row.symbol) ?? null;
          const inDays = ed ? Math.round((Date.parse(ed) - todayMs) / 86400_000) : null;
          f.earn = fuelBy.get(row.symbol) ?? null;
          const fin = finalizeBase(f, rsPct, inDays);
          if (!fin) { drop.push(row.symbol); continue; }
          baseBy.set(row.symbol, {
            score: fin.score, state: fin.state, label: fin.primaryLabel, labels: fin.labels,
            tight: !!f.daily?.contracting, pivot: f.pivot, rvol: f.trigger?.rvol ?? null,
            earnFuel: f.earn?.fuel ?? null, earnLabel: f.earn?.label ?? null, volScore: f.trigger?.vol?.score ?? null,
            signalDate: f.latestDate ?? null, signalClose: f.latestClose ?? null,
          });
          updates.push({
            symbol: row.symbol, features: f, as_of: row.as_of,
            score: fin.score, band: fin.band, state: fin.state, primary_label: fin.primaryLabel, labels: fin.labels,
            tier: fin.tier, rs_pct: rsPct, breakdown: fin.breakdown, warnings: fin.warnings, earnings_date: ed,
            pivot: f.pivot, support: f.support, dist_to_pivot: f.distToPivotPct, stop_risk: f.stopRiskPct,
          });
        }
        for (let k = 0; k < updates.length; k += 500) {
          const { error } = await db.from("stock_bases").upsert(updates.slice(k, k + 500), { onConflict: "symbol" });
          if (error) throw error;
        }
        for (let k = 0; k < drop.length; k += 200) {
          const { error } = await db.from("stock_bases").delete().in("symbol", drop.slice(k, k + 200));
          if (error) throw error;
        }
        bases.finalized = updates.length;
        bases.dropped = drop.length;
        if (prune) {
          const { count: staleBases } = await db.from("stock_bases").select("symbol", { count: "exact", head: true }).lt("updated_at", startedAt);
          if (staleBases) {
            const { error } = await db.from("stock_bases").delete().lt("updated_at", startedAt);
            if (error) throw error;
            bases.pruned = staleBases;
          }
        }
      } catch (e) {
        bases.error = e instanceof Error ? e.message : String(e);
        console.warn("base finalize failed", e);
      }

      // 3. Signal log: this week's snapshot + outcomes of earlier weeks (the app's own track record)
      let signals: Record<string, unknown> = {};
      try {
        const rowsForLog = await fetchAll<Parameters<typeof logSignals>[1][number]>(db, "stock_stages", "symbol, stage, substage, confidence, event_kind, as_of, features");
        signals = await logSignals(db, rowsForLog, rsPctOf, baseBy, fetchWeekly);
      } catch (e) {
        signals = { error: isMissingTable(e) ? "signal_log table not created yet" : e instanceof Error ? e.message : String(e) };
        console.warn("signal log failed", e);
      }

      return json({ ok: true, fresh: fresh ?? 0, removed, bases, signals });
    }

    // status
    const { count } = await db.from("stock_stages").select("symbol", { count: "exact", head: true });
    const { count: baseCount } = await db.from("stock_bases").select("symbol", { count: "exact", head: true });
    const { data: last } = await db.from("stock_stages").select("as_of, updated_at").order("updated_at", { ascending: false }).limit(1);
    return json({ ok: true, count: count ?? 0, bases: baseCount ?? 0, asOf: last?.[0]?.as_of ?? null, updatedAt: last?.[0]?.updated_at ?? null });
  } catch (e) {
    if (isMissingTable(e)) return json({ ok: false, setupNeeded: true, error: "Stage table not created yet (migration not applied)." });
    console.error("stage-scan error", e);
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
