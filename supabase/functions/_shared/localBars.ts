import { isTradingDay, nyNow, prevTradingDay } from "./usMarketDates.ts";

/**
 * Scans read the daily prices the app already keeps (daily_bars: ~5 years for every RS stock,
 * updated every night by daily-bars) instead of downloading the same history from Yahoo again.
 *
 * A stock is served from here only when its saved prices are complete up to the latest session
 * (every trading day of the recent months present). Up to four missing recent days — today while the
 * market is open, or days the nightly update has not saved yet — are added from one small Yahoo
 * request (5 days of daily bars), exactly as Yahoo's own history would include them.
 * Everything else (stocks not saved, gaps, failed requests) returns as `missing`, and the scan uses
 * its usual Yahoo path for those.
 *
 * Bars use Yahoo's timestamp convention (09:30 New York time of the day), so local and Yahoo bars
 * can be mixed and compared.
 */
export type DayBar = { d: string; o: number; h: number; l: number; c: number; v: number | null };
/** Yahoo-shaped bar (the scans' existing format). */
export type YBar = { ts: number; open: number | null; high: number | null; low: number | null; close: number | null; volume: number | null };

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);

const nyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
/** New York calendar date of a unix timestamp (seconds). */
export function nyDate(ts: number) {
  const p = Object.fromEntries(nyFmt.formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** 09:30 New York time of a date, in unix seconds (Yahoo's timestamp for a daily bar). */
export function nyOpenTs(d: string) {
  const edt = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), 13, 30) / 1000;
  const hour = Number(Object.fromEntries(nyFmt.formatToParts(new Date(edt * 1000)).map((x) => [x.type, x.value])).hour);
  return hour === 9 ? edt : edt + 3600;
}
export const toYBars = (bars: DayBar[]): YBar[] => bars.map((b) => ({ ts: nyOpenTs(b.d), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));

/**
 * The session a fresh history must end on: today once the market has opened (its bar is live or
 * final), otherwise the previous trading day.
 */
export function targetSession(now = new Date()) {
  const n = nyNow(now);
  return isTradingDay(n.date) && n.mins >= 570 ? n.date : prevTradingDay(n.date);
}

/** Same calendar date `months` earlier (Yahoo's range start: the first trading day on or after it). */
export function monthsBefore(iso: string, months: number) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 - months, d = +iso.slice(8, 10);
  const t = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/** Every trading day between `from` and `to` is present (checked from 2026 on, where holidays are known). */
export function complete(bars: DayBar[], from: string, to: string) {
  const have = new Set(bars.map((b) => b.d));
  for (let d = from < "2026-01-02" ? "2026-01-02" : from; d <= to; d = addDays(d, 1)) if (isTradingDay(d) && !have.has(d)) return false;
  return true;
}

async function readRows(db: any, symbols: string[], since: string): Promise<Map<string, DayBar[]>> {
  const out = new Map<string, DayBar[]>();
  for (let i = 0; i < symbols.length; i += 60) {
    const { data, error } = await db.rpc("daily_bars_since", { p_symbols: symbols.slice(i, i + 60), p_since: since });
    if (error) return out; // not installed yet → every stock takes the usual path
    for (const r of (data ?? []) as { symbol: string; bars: [string, number, number, number, number, number | null][] }[]) {
      const bars: DayBar[] = [];
      for (const [d, o, h, l, c, v] of r.bars ?? []) {
        if (![o, h, l, c].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)) continue;
        bars.push({ d, o, h, l, c, v: typeof v === "number" && Number.isFinite(v) ? v : null });
      }
      out.set(String(r.symbol).toUpperCase(), bars);
    }
  }
  return out;
}

/** Yahoo's last 5 daily bars, keyed by New York date (repeats of the live day merged). */
export async function yahooRecentBars(symbol: string): Promise<Map<string, DayBar> | null> {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d&includePrePost=false`,
      { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const res = (await r.json().catch(() => null))?.chart?.result?.[0];
    const ts: number[] = res?.timestamp ?? [];
    const q = res?.indicators?.quote?.[0] ?? {};
    const out = new Map<string, DayBar>();
    for (let i = 0; i < ts.length; i++) {
      const day = nyDate(ts[i]);
      const [o, h, l, c] = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i]];
      if (![o, h, l, c].every((x) => typeof x === "number" && x > 0)) continue;
      const bar = out.get(day);
      // Yahoo can repeat the live day; merge the repeats into one bar.
      out.set(day, bar ? { d: day, o: bar.o, h: Math.max(bar.h, h), l: Math.min(bar.l, l), c, v: Math.max(bar.v ?? 0, q.volume?.[i] ?? 0) }
        : { d: day, o, h, l, c, v: typeof q.volume?.[i] === "number" ? q.volume[i] : null });
    }
    return out;
  } catch { return null; }
}

/** Trading days after `last` up to and including `target`. */
export function daysAfter(last: string, target: string) {
  const out: string[] = [];
  for (let d = addDays(last, 1); d <= target; d = addDays(d, 1)) if (isTradingDay(d)) out.push(d);
  return out;
}

/**
 * Saved daily history for `symbols` since `since` (inclusive), up to the target session.
 * Returns the stocks it could serve and the ones the scan must fetch itself.
 */
export async function localHistory(db: any, symbols: string[], since: string, opts: { concurrency?: number; deadline?: number; now?: Date } = {}) {
  const target = targetSession(opts.now);
  const rows = await readRows(db, [...new Set(symbols.map((s) => s.toUpperCase()))], since);
  const bars = new Map<string, DayBar[]>();
  const topUp: string[] = [];
  const missing: string[] = [];
  const checkFrom = addDays(target, -150);
  for (const s of symbols.map((x) => x.toUpperCase())) {
    const b = (rows.get(s) ?? []).filter((x) => x.d <= target);
    const last = b.at(-1)?.d;
    if (!last || daysAfter(last, target).length > 4 || !complete(b, b[0].d > checkFrom ? b[0].d : checkFrom, last)) { missing.push(s); continue; }
    bars.set(s, b);
    if (last < target) topUp.push(s);
  }
  let i = 0, topped = 0;
  const worker = async () => {
    while (i < topUp.length) {
      const s = topUp[i++];
      const own = bars.get(s)!;
      const want = daysAfter(own.at(-1)!.d, target);
      const recent = opts.deadline && Date.now() > opts.deadline ? null : await yahooRecentBars(s);
      const add = want.map((d) => recent?.get(d));
      if (add.every(Boolean)) { own.push(...(add as DayBar[])); topped++; } else { bars.delete(s); missing.push(s); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 12, topUp.length) }, worker));
  return { bars, missing, target, topped };
}

/** Weekly bars (Monday-keyed, volume summed) built from daily bars, in the stage engine's format. */
export function weeklyFromDaily(bars: DayBar[]) {
  const weeks: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  let key = "";
  for (const b of bars) {
    const dt = new Date(b.d + "T12:00:00Z");
    const monday = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
    if (monday !== key) { key = monday; weeks.push({ t: nyOpenTs(b.d), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 }); continue; }
    const w = weeks[weeks.length - 1];
    w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; w.v += b.v ?? 0;
  }
  return weeks;
}
