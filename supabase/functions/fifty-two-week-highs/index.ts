// 52-Week High detector.
// Reads cached 1y OHLC from `yahoo_history_cache` (period='1y') to compute the
// most recent date a symbol printed a new 52-week high. For symbols missing a
// fresh cache row, falls back to Yahoo (throttled, concurrency 10) and upserts
// the canonical 1y row for future calls.
//
// Cache strategy: a cached row counts as fresh only if it was saved after the
// most recent regular-session close (or, while the market is open, within the
// last 2 hours) — "new high today / this week" needs the latest bars. Older rows
// (up to 7 days) are refetched first; if the deadline hits, they are still used,
// marked `stale`, so a stock is never dropped just because Yahoo was slow.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { localHistory, monthsBefore, toYBars } from "../_shared/localBars.ts";
import { nyNow } from "../_shared/usMarketDates.ts";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — oldest row still usable as a stale fallback
const INTRADAY_FRESH_MS = 2 * 60 * 60 * 1000;     // while the market is open

/** Oldest `fetched_at` that still contains the latest bars (holidays not known). */
function freshCutoffMs(now = new Date()): number {
  // New York wall-clock parts, then plain UTC arithmetic (no local-timezone/DST surprises).
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); // ET wall clock, as if UTC
  const offset = now.getTime() - wall;                                        // ET → UTC shift (4h or 5h)
  const dow = new Date(wall).getUTCDay();
  const mins = +p.hour * 60 + +p.minute;
  if (dow !== 0 && dow !== 6 && mins >= 570 && mins < 960) return now.getTime() - INTRADAY_FRESH_MS;
  let close = Date.UTC(+p.year, +p.month - 1, +p.day, 16, 5); // a few minutes after the close
  if (wall < close) close -= 86400000;
  while ([0, 6].includes(new Date(close).getUTCDay())) close -= 86400000;
  return close + offset;
}
const CONCURRENCY = 10;
const MAX_SYMBOLS = 1500;
const DEADLINE_MS = 125_000;

interface OHLCBar {
  ts: number;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

interface Row {
  symbol: string;
  high52w: number | null;
  latestClose: number | null;
  lastHighDaysAgo: number | null; // days since the most recent bar equal to the 52W high
  pctBelowHigh: number | null;    // (latestClose / high52w - 1) * 100
  source: "cache" | "yahoo" | "none";
  error?: string;
  // ── Extended setup metrics (all derived from the same cached 1y OHLC) ──
  low52w?: number | null;
  pctAboveLow?: number | null;
  sma50?: number | null;
  sma150?: number | null;
  sma200?: number | null;
  avgVol10?: number | null;
  avgVol30?: number | null;
  dollarVol10?: number | null;   // latestClose * avgVol10
  volSurgePct?: number | null;   // (avgVol10 / avgVol30 - 1) * 100
  coilWeekly?: number | null;    // last 7 weekly ranges avg / previous 30 weekly ranges avg
  coilMonthly?: number | null;   // last 3 monthly ranges avg / previous 9 monthly ranges avg
  lastLowDaysAgo?: number | null; // days since the most recent bar at the 52W low
  rangePos?: number | null;       // 0..100 position of latest close inside the 52W range
  lastHighTs?: number | null;     // unix seconds of that bar — lets the app compute "days ago" later
  lastLowTs?: number | null;
  asOfTs?: number | null;         // unix seconds of the latest bar used
  stale?: boolean;                // computed from an older cached history (refresh ran out of time)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function sanitize(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    const s = String(raw ?? "").toUpperCase().trim();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= MAX_SYMBOLS) break;
  }
  return out;
}

function round2(v: number | null): number | null {
  return v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100;
}

function smaOf(closes: number[], n: number): number | null {
  if (closes.length < n) return null;
  const slice = closes.slice(-n);
  return slice.reduce((a, b) => a + b, 0) / n;
}

/** Group daily bars into period buckets and return avg range% for the last N vs the previous M buckets. */
function coilRatio(bars: OHLCBar[], keyOf: (ts: number) => string, recent: number, baseline: number): number | null {
  const buckets = new Map<string, { high: number; low: number; close: number }>();
  for (const b of bars) {
    if (b.high === null || b.low === null || b.close === null) continue;
    const k = keyOf(b.ts);
    const cur = buckets.get(k);
    if (!cur) buckets.set(k, { high: b.high, low: b.low, close: b.close });
    else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  const ordered = Array.from(buckets.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(e => e[1]);
  if (ordered.length < recent + baseline) return null;
  const ranges = ordered.map(o => (o.close > 0 ? ((o.high - o.low) / o.close) * 100 : 0));
  const recentAvg = ranges.slice(-recent).reduce((a, b) => a + b, 0) / recent;
  const baseAvg = ranges.slice(-(recent + baseline), -recent).reduce((a, b) => a + b, 0) / baseline;
  if (!(baseAvg > 0)) return null;
  return Math.round((recentAvg / baseAvg) * 1000) / 1000;
}

function weekKey(ts: number): string {
  return String(Math.floor(ts / 604800)).padStart(8, "0");
}
function monthKey(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export interface CoilConfig {
  weeklyRecent: number;
  weeklyBase: number;
  monthlyRecent: number;
  monthlyBase: number;
}

const DEFAULT_COIL: CoilConfig = { weeklyRecent: 7, weeklyBase: 30, monthlyRecent: 3, monthlyBase: 9 };

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseCoilConfig(body: Record<string, unknown> | null | undefined): CoilConfig {
  const c = (body?.coil ?? {}) as Record<string, unknown>;
  return {
    weeklyRecent: clampInt(c.weeklyRecent, 2, 26, DEFAULT_COIL.weeklyRecent),
    weeklyBase: clampInt(c.weeklyBase, 4, 40, DEFAULT_COIL.weeklyBase),
    monthlyRecent: clampInt(c.monthlyRecent, 1, 6, DEFAULT_COIL.monthlyRecent),
    monthlyBase: clampInt(c.monthlyBase, 2, 10, DEFAULT_COIL.monthlyBase),
  };
}

function computeFromOhlc(symbol: string, ohlc: OHLCBar[], source: Row["source"], coil: CoilConfig = DEFAULT_COIL): Row {
  // Consider the last ~365 days worth of bars.
  const cutoff = Math.floor(Date.now() / 1000) - 366 * 86400;
  const bars = ohlc.filter(b => b.ts >= cutoff && b.high !== null && b.high > 0);
  if (bars.length < 20) {
    return { symbol, high52w: null, latestClose: null, lastHighDaysAgo: null, pctBelowHigh: null, source, error: "insufficient_history" };
  }
  let high = 0;
  let low = Number.POSITIVE_INFINITY;
  for (const b of bars) {
    if ((b.high as number) > high) high = b.high as number;
    if (b.low !== null && b.low > 0 && b.low < low) low = b.low;
  }
  // Find last bar within 0.05% of the 52W high (accounts for split-adjust rounding).
  const threshold = high * 0.9995;
  let lastHighTs = 0;
  for (const b of bars) {
    if ((b.high as number) >= threshold && b.ts > lastHighTs) lastHighTs = b.ts;
  }
  const lastClose = [...bars].reverse().find(b => b.close !== null)?.close ?? null;
  const lowThreshold = Number.isFinite(low) ? low * 1.0005 : Number.POSITIVE_INFINITY;
  let lastLowTs = 0;
  for (const b of bars) {
    if (b.low !== null && b.low > 0 && b.low <= lowThreshold && b.ts > lastLowTs) lastLowTs = b.ts;
  }
  const lowDaysAgo = lastLowTs > 0 ? Math.max(0, Math.floor((Date.now() / 1000 - lastLowTs) / 86400)) : null;
  const daysAgo = lastHighTs > 0 ? Math.max(0, Math.floor((Date.now() / 1000 - lastHighTs) / 86400)) : null;
  const pctBelow = lastClose && high > 0 ? Math.round(((lastClose / high - 1) * 10000)) / 100 : null;

  const closes = bars.map(b => b.close).filter((v): v is number => v !== null && v > 0);
  const vols = bars.map(b => b.volume).filter((v): v is number => v !== null && v >= 0);
  const avgVol10 = vols.length >= 10 ? vols.slice(-10).reduce((a, b) => a + b, 0) / 10 : null;
  const avgVol30 = vols.length >= 30 ? vols.slice(-30).reduce((a, b) => a + b, 0) / 30 : null;
  const lowFinite = Number.isFinite(low) ? low : null;

  return {
    symbol,
    high52w: round2(high),
    latestClose: round2(lastClose),
    lastHighDaysAgo: daysAgo,
    pctBelowHigh: pctBelow,
    source,
    low52w: round2(lowFinite),
    pctAboveLow: lastClose && lowFinite && lowFinite > 0 ? round2((lastClose / lowFinite - 1) * 100) : null,
    sma50: round2(smaOf(closes, 50)),
    sma150: round2(smaOf(closes, 150)),
    sma200: round2(smaOf(closes, 200)),
    avgVol10: avgVol10 !== null ? Math.round(avgVol10) : null,
    avgVol30: avgVol30 !== null ? Math.round(avgVol30) : null,
    dollarVol10: avgVol10 !== null && lastClose ? Math.round(avgVol10 * lastClose) : null,
    volSurgePct: avgVol10 !== null && avgVol30 !== null && avgVol30 > 0 ? round2((avgVol10 / avgVol30 - 1) * 100) : null,
    coilWeekly: coilRatio(bars, weekKey, coil.weeklyRecent, coil.weeklyBase),
    coilMonthly: coilRatio(bars, monthKey, coil.monthlyRecent, coil.monthlyBase),
    lastLowDaysAgo: lowDaysAgo,
    lastHighTs: lastHighTs || null,
    lastLowTs: lastLowTs || null,
    asOfTs: bars[bars.length - 1]?.ts ?? null,
    rangePos: lastClose && lowFinite !== null && high > lowFinite
      ? round2(((lastClose - lowFinite) / (high - lowFinite)) * 100)
      : null,
  };
}


async function fetchYahoo1y(symbol: string): Promise<OHLCBar[] | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d&includePrePost=false`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, "Accept": "application/json" } });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    const r = j?.chart?.result?.[0];
    if (!r) return null;
    const ts: number[] = r.timestamp ?? [];
    const q = r.indicators?.quote?.[0] ?? {};
    const opens: (number | null)[] = q.open ?? [];
    const highs: (number | null)[] = q.high ?? [];
    const lows: (number | null)[] = q.low ?? [];
    const closes: (number | null)[] = q.close ?? [];
    const vols: (number | null)[] = q.volume ?? [];
    const out: OHLCBar[] = ts.map((t, i) => ({
      ts: t,
      open: Number.isFinite(opens[i] as number) ? (opens[i] as number) : null,
      high: Number.isFinite(highs[i] as number) ? (highs[i] as number) : null,
      low: Number.isFinite(lows[i] as number) ? (lows[i] as number) : null,
      close: Number.isFinite(closes[i] as number) ? (closes[i] as number) : null,
      volume: Number.isFinite(vols[i] as number) ? (vols[i] as number) : null,
    })).filter(b => b.close !== null);
    return out.length ? out : null;
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const startedAt = Date.now();
  try {
    const body = await req.json().catch(() => ({}));
    const symbols = sanitize(body?.symbols);
    const coil = parseCoilConfig(body as Record<string, unknown>);
    // No valid symbols (e.g. all filtered by sanitize) → empty result, not an error.
    if (symbols.length === 0) return json({ total: 0, coil, cacheHits: 0, fetched: 0, computed: 0, partial: false, rows: [] });

    const SB_URL = Deno.env.get("SUPABASE_URL");
    const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!SB_URL || !SB_KEY) return json({ error: "Backend not configured", rows: [] }, 500);
    const sb = createClient(SB_URL, SB_KEY);

    const rows = new Map<string, Row>();

    // Step 0: the saved daily prices (complete through the latest session) — no download at all.
    const saved = await localHistory(sb, symbols, monthsBefore(nyNow().date, 12), { deadline: startedAt + 40_000 }).catch(() => null);
    for (const [s, bars] of saved?.bars ?? []) rows.set(s, computeFromOhlc(s, toYBars(bars), "cache", coil));

    // Step 1: read cached 1y rows in chunks; split into fresh and stale (refetch first).
    const cacheHits = new Map<string, OHLCBar[]>();
    const staleHits = new Map<string, OHLCBar[]>();
    const freshCutoff = freshCutoffMs();
    for (let i = 0; i < symbols.length; i += 500) {
      const slice = symbols.slice(i, i + 500);
      const { data } = await sb
        .from("yahoo_history_cache")
        .select("symbol, ohlc, fetched_at")
        .eq("period", "1y")
        .gte("fetched_at", new Date(Date.now() - CACHE_MAX_AGE_MS).toISOString())
        .in("symbol", slice);
      for (const r of data ?? []) {
        if (!Array.isArray(r.ohlc)) continue;
        const sym = String(r.symbol).toUpperCase();
        if (new Date(r.fetched_at).getTime() >= freshCutoff) cacheHits.set(sym, r.ohlc as OHLCBar[]);
        else staleHits.set(sym, r.ohlc as OHLCBar[]);
      }
    }
    for (const s of symbols) {
      const c = cacheHits.get(s);
      if (c?.length && !rows.has(s)) rows.set(s, computeFromOhlc(s, c, "cache", coil));
    }

    // Step 2: fetch from Yahoo (throttled, deadline-aware) — symbols with no history first,
    // then the stale ones.
    const missing = [...symbols.filter(s => !rows.has(s) && !staleHits.has(s)), ...symbols.filter(s => !rows.has(s) && staleHits.has(s))];
    let idx = 0;
    let fetched = 0;
    const worker = async () => {
      while (idx < missing.length && Date.now() - startedAt < DEADLINE_MS) {
        const s = missing[idx++];
        const ohlc = await fetchYahoo1y(s);
        if (!ohlc) {
          const old = staleHits.get(s);
          rows.set(s, old ? { ...computeFromOhlc(s, old, "cache", coil), stale: true } : { symbol: s, high52w: null, latestClose: null, lastHighDaysAgo: null, pctBelowHigh: null, source: "none", error: "no_history" });
          continue;
        }
        fetched++;
        rows.set(s, computeFromOhlc(s, ohlc, "yahoo", coil));
        const closes = ohlc.map(b => b.close).filter((v): v is number => v !== null);
        const start = closes[0] ?? null;
        const end = closes[closes.length - 1] ?? null;
        const retPct = start && end ? Math.round(((end - start) / start) * 10000) / 100 : null;
        await sb.from("yahoo_history_cache").upsert({
          symbol: s,
          period: "1y",
          return_pct: retPct,
          start_price: start,
          end_price: end,
          ohlc,
          data_points: ohlc.length,
          fetched_at: new Date().toISOString(),
        }, { onConflict: "symbol,period" });
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, missing.length)) }, worker));

    // Deadline hit: fall back to the stale histories rather than dropping those stocks.
    for (const [s, old] of staleHits) if (!rows.has(s)) rows.set(s, { ...computeFromOhlc(s, old, "cache", coil), stale: true });

    const resultRows = symbols.map(s => rows.get(s) ?? {
      symbol: s, high52w: null, latestClose: null, lastHighDaysAgo: null, pctBelowHigh: null, source: "none" as const, error: "not_processed",
    });

    return json({
      total: symbols.length,
      coil,
      cacheHits: cacheHits.size,
      savedPrices: saved?.bars.size ?? 0,
      stale: resultRows.filter(r => (r as Row).stale).length,
      fetched,
      computed: resultRows.filter(r => r.high52w !== null).length,
      partial: resultRows.some(r => r.error === "not_processed"),
      rows: resultRows,
    });
  } catch (e) {
    console.error("fifty-two-week-highs error:", e);
    return json({ error: e instanceof Error ? e.message : String(e), rows: [] }, 500);
  }
});
