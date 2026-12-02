import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface FiftyTwoWeekHigh {
  high52w: number | null;
  latestClose: number | null;
  lastHighDaysAgo: number | null;
  pctBelowHigh: number | null;
  /** days since the most recent bar at the 52-week low */
  lastLowDaysAgo?: number | null;
}

// localStorage cache, keyed per symbol so partial universes reuse hits.
// v3 keeps the bar timestamps, so "days ago" is recomputed whenever it is read
// (v2 froze it at fetch time: a high "today" still read "today" the next day).
// v4: v3 could hold empty rows that kept the panel blank; start clean.
const LS_KEY = "rs-52w-highs-v4";
const LS_TTL_MS = 4 * 60 * 60 * 1000;      // fresh rows
const LS_TTL_WEAK_MS = 20 * 60 * 1000;     // rows built from stale history, or with no data

interface StoredEntry extends FiftyTwoWeekHigh { at: number; highTs?: number | null; lowTs?: number | null; weak?: boolean }

const daysSince = (ts: number | null | undefined, fallback: number | null, at: number) =>
  typeof ts === "number" && ts > 0
    ? Math.max(0, Math.floor((Date.now() / 1000 - ts) / 86400))
    : fallback === null ? null : fallback + Math.floor((Date.now() - at) / 86400000);
const fromStore = (e: StoredEntry): FiftyTwoWeekHigh => ({
  high52w: e.high52w, latestClose: e.latestClose, pctBelowHigh: e.pctBelowHigh,
  lastHighDaysAgo: daysSince(e.highTs, e.lastHighDaysAgo, e.at),
  lastLowDaysAgo: daysSince(e.lowTs, e.lastLowDaysAgo ?? null, e.at),
});
type Store = Record<string, StoredEntry>;

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    localStorage.removeItem("rs-52w-highs-v2"); // old formats, can be large
    localStorage.removeItem("rs-52w-highs-v3");
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Store;
  } catch { return {}; }
}
function writeStore(s: Store) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch { /* quota — ignore */ }
}

interface DbRow { symbol: string; high52w: number | null; low52w: number | null; latest_close: number | null; last_high_d: string | null; last_low_d: string | null; fresh: boolean | null }

/** Unix seconds of 9:30 New York on a session date — the same reference the backend uses for "days ago". */
function sessionTs(d: string | null | undefined): number | null {
  if (!d) return null;
  const [y, m, day] = d.split("-").map(Number);
  const nyNoon = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(Date.UTC(y, m - 1, day, 12))));
  const offset = 12 - nyNoon; // 4 in summer, 5 in winter
  return Date.UTC(y, m - 1, day, 9 + offset, 30) / 1000;
}

/** Regular US session in progress (holidays not known). */
function nyMarketOpen(now = new Date()): boolean {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  if (p.weekday === "Sat" || p.weekday === "Sun") return false;
  const mins = +p.hour * 60 + +p.minute;
  return mins >= 570 && mins < 960;
}

/**
 * Fetches 52-week high info for a list of symbols with heavy caching.
 * - Reads localStorage first (4h per symbol; 20 min for rows built from stale history).
 * - Missing/expired symbols come from the PC's daily price table (`fifty_two_week_stats`); the
 *   `fifty-two-week-highs` backend function (Yahoo) is asked only for stocks not in that table or behind,
 *   and during the session for stocks near a high or low.
 */
export function useFiftyTwoWeekHighs(symbols: string[], enabled = true) {
  const [map, setMap] = useState<Map<string, FiftyTwoWeekHigh>>(new Map());
  const [loading, setLoading] = useState(false);
  const inflight = useRef<Set<string>>(new Set());
  // One shared map for every load: a load that starts while another is running adds to it instead of
  // replacing it (replacing left the panel showing only part of the list, or nothing).
  const merged = useRef<Map<string, FiftyTwoWeekHigh>>(new Map());
  const running = useRef(0);
  // Plain-words trace of the last load, shown in the panel when it has nothing to show.
  const [status, setStatus] = useState("not started");

  const symKey = symbols.join("|");

  const load = useCallback(async () => {
    if (!enabled || symbols.length === 0) { setStatus(`waiting (on: ${enabled}, stocks: ${symbols.length})`); return; }
    const store = readStore();
    const now = Date.now();
    const fresh = merged.current;
    const need: string[] = [];
    for (const s of symbols) {
      const hit = store[s];
      // An empty row is never trusted from storage: ask again.
      if (hit && hit.high52w != null && now - hit.at < (hit.weak ? LS_TTL_WEAK_MS : LS_TTL_MS)) {
        fresh.set(s, fromStore(hit));
      } else if (!inflight.current.has(s)) {
        need.push(s);
      }
    }
    setMap(new Map(fresh));
    const trace = [`${symbols.length} stocks`, `${fresh.size} from browser storage`, `${need.length} to load`];
    setStatus(trace.join(" · "));
    const valid = need.filter(s => /^[A-Z][A-Z0-9.-]{0,9}$/.test(String(s ?? "").toUpperCase().trim()));
    need.length = 0; need.push(...valid);
    if (need.length === 0) return;

    need.forEach(s => inflight.current.add(s));
    running.current++;
    setLoading(true);
    const store2 = readStore();
    const put = (sym: string, e: StoredEntry) => { fresh.set(sym, fromStore(e)); store2[sym] = e; };
    try {
      // 1) Final daily bars from the PC's own price table — one quick database call per 500 symbols.
      const fromDb = new Map<string, { hi: number | null; lo: number | null; close: number | null; fresh: boolean }>();
      for (let i = 0; i < need.length; i += 500) {
        const { data, error } = await supabase.rpc("fifty_two_week_stats" as never, { syms: need.slice(i, i + 500) } as never)
          .abortSignal(AbortSignal.timeout(45_000));
        if (error) { trace.push(`database: ${error.message}`); break; } // older database without the function: everything goes to the fallback below
        const at = Date.now();
        for (const r of (data ?? []) as DbRow[]) {
          const sym = String(r.symbol).toUpperCase();
          const hi = r.high52w ?? null, close = r.latest_close ?? null;
          put(sym, {
            high52w: hi, latestClose: close, lastHighDaysAgo: null, lastLowDaysAgo: null,
            pctBelowHigh: hi && close ? Math.round((close / hi - 1) * 10000) / 100 : null,
            highTs: sessionTs(r.last_high_d), lowTs: sessionTs(r.last_low_d), at, weak: !r.fresh,
          });
          fromDb.set(sym, { hi, lo: r.low52w ?? null, close, fresh: !!r.fresh });
        }
      }
      trace.push(`database rows: ${fromDb.size}`);
      setStatus(trace.join(" · "));
      setMap(new Map(fresh));

      // 2) The backend function (saved prices plus the latest day from Yahoo) only where it adds something:
      //    stocks missing from the price table, and stocks within 5% of a high or low while the market is
      //    open or before the nightly price update — the only ones the newest day can change.
      //    Small batches; a failed batch doesn't stop the rest.
      const open = nyMarketOpen();
      const viaYahoo = need.filter((s) => {
        const d = fromDb.get(s);
        if (!d) return true;
        if ((!open && d.fresh) || !d.close) return false;
        return (d.hi != null && d.close >= d.hi * 0.95) || (d.lo != null && d.close <= d.lo * 1.05);
      });
      let failed = 0;
      for (let i = 0; i < viaYahoo.length; i += 100) {
        const slice = viaYahoo.slice(i, i + 100);
        const { data, error } = await Promise.race([
          supabase.functions.invoke("fifty-two-week-highs", { body: { symbols: slice } }),
          new Promise<{ data: null; error: Error }>((r) => setTimeout(() => r({ data: null, error: new Error("timeout") }), 90_000)),
        ]).catch((e) => ({ data: null, error: e }));
        if (error) { failed += slice.length; continue; }
        const rows = (data as { rows?: Array<{ symbol: string; lastHighTs?: number | null; lastLowTs?: number | null; stale?: boolean; error?: string } & FiftyTwoWeekHigh> })?.rows ?? [];
        const at = Date.now();
        for (const r of rows) {
          if (r.high52w === null && fromDb.has(r.symbol)) continue; // keep the database row
          put(r.symbol, {
            high52w: r.high52w, latestClose: r.latestClose, lastHighDaysAgo: r.lastHighDaysAgo, pctBelowHigh: r.pctBelowHigh, lastLowDaysAgo: r.lastLowDaysAgo ?? null,
            highTs: r.lastHighTs ?? null, lowTs: r.lastLowTs ?? null, at,
            // Re-check soon when the server had to use an old history or had nothing.
            weak: !!r.stale || r.high52w === null,
          });
        }
        setMap(new Map(fresh));
      }
      trace.push(`backend asked: ${viaYahoo.length}, failed: ${failed}`);
      setStatus(trace.join(" · "));
      if (failed) console.warn(`[52w] ${failed} symbols could not be refreshed from Yahoo; using the last daily close for them`);
      writeStore(store2);
    } catch (e) {
      console.warn("[52w] load failed", e); // fail soft: keep what is shown
      trace.push(`error: ${e instanceof Error ? e.message : String(e)}`);
      setStatus(trace.join(" · "));
    } finally {
      need.forEach(s => inflight.current.delete(s));
      setMap(new Map(fresh));
      if (--running.current === 0) setLoading(false);
    }
  }, [symbols, symKey, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [symKey, enabled]);
  // Re-check every 15 minutes while shown (expired or empty rows are asked again; the rest come from storage).
  useEffect(() => {
    if (!enabled) return;
    const t = window.setInterval(() => { void load(); }, 15 * 60_000);
    return () => window.clearInterval(t);
  }, [load, enabled]);

  const stats = useMemo(() => {
    let known = 0, hitToday = 0, hit7d = 0, hit30d = 0, hit90d = 0, hit180d = 0;
    for (const [, v] of map) {
      if (v.lastHighDaysAgo === null) continue;
      known++;
      const d = v.lastHighDaysAgo;
      if (d <= 0) hitToday++;
      if (d <= 7) hit7d++;
      if (d <= 30) hit30d++;
      if (d <= 90) hit90d++;
      if (d <= 180) hit180d++;
    }
    return { known, hitToday, hit7d, hit30d, hit90d, hit180d };
  }, [map]);

  return { highsMap: map, loading, stats, reload: load, status };
}
